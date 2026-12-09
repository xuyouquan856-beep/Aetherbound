import { useCallback, useEffect, useRef, useState } from "react";
import type { ReaderApi, ReadingLocationV1 } from "../../../../shared/contracts.js";
import type { ReadingRecord, SaveReadingRecord } from "../../../../shared/reading-records.js";
import type { ReaderMark, ReaderSearchResult, ReaderSelection } from "../../renditions/reading-tools.js";
import { groupAnnotations, recordAnchorKey } from "./reading-record-groups.js";

export type ReaderPanel = "toc" | "images" | "bookmarks" | "notes" | "search" | null;
type Options = {
  api: ReaderApi;
  book: { id: string; title: string; author: string | null };
  sourceRevision: string;
  navigate(location: ReadingLocationV1): void;
  hasLocation?(location: ReadingLocationV1): boolean;
  clearSelection(): void;
  setMarks(marks: ReaderMark[]): void;
  search(query: string, isCurrent: () => boolean): Promise<ReaderSearchResult[]>;
  active: boolean;
};

export function editableRecord(record: ReadingRecord): SaveReadingRecord {
  const { id, kind, bookId, bookTitle, author, text, excerpt, sourceUrl, note, color, location, endLocation, enabled, pinned } = record;
  return { id, kind, bookId, bookTitle, author, text, excerpt, sourceUrl, note, color, location, endLocation, enabled, pinned };
}

export function useReaderWorkspace(options: Options) {
  const ref = useRef(options); ref.current = options;
  const leaveGuard=useRef<((proceed:()=>void)=>void)|null>(null);
  const registerLeaveGuard=useCallback((guard:(proceed:()=>void)=>void)=>{leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null;};},[]);
  const requestLeave=useCallback((proceed:()=>void)=>{if(leaveGuard.current)leaveGuard.current(proceed);else proceed();},[]);
  const [panel, setPanelRaw] = useState<ReaderPanel>(null);
  const [appearanceOpen, setAppearanceOpenRaw] = useState(false);
  const [compact,setCompact]=useState(()=>typeof window.matchMedia==="function"&&window.matchMedia("(max-width: 720px)").matches);
  const [lastWorkspace,setLastWorkspace]=useState<"navigation"|"appearance">("navigation");
  useEffect(()=>{if(typeof window.matchMedia!=="function")return;const media=window.matchMedia("(max-width: 720px)");const change=()=>setCompact(media.matches);media.addEventListener("change",change);return()=>media.removeEventListener("change",change);},[]);
  const setPanel=useCallback((value:ReaderPanel|((current:ReaderPanel)=>ReaderPanel))=>{setPanelRaw(value);setLastWorkspace("navigation");},[]);
  const setAppearanceOpen=useCallback((value:boolean|((current:boolean)=>boolean))=>{setAppearanceOpenRaw(value);setLastWorkspace("appearance");},[]);
  const navigationVisible=panel!==null&&(!compact||!appearanceOpen||lastWorkspace==="navigation");
  const appearanceVisible=appearanceOpen&&(!compact||panel===null||lastWorkspace==="appearance");
  const [focusedRecord, setFocusedRecord] = useState<{ id: string; sequence: number } | null>(null);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [selection, setSelection] = useState<ReaderSelection | null>(null);
  const [records, setRecords] = useState<ReadingRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ReaderSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [history, setHistory] = useState<ReadingLocationV1[]>([]);
  const returnLocation = history.at(-1);
  const currentLocation = useRef<ReadingLocationV1 | null>(null);
  const getLocation = useCallback(() => currentLocation.current, []);
  const rememberLocation = useCallback(() => {
    const location = currentLocation.current;
    if (location?.format === "txt") setHistory(previous => {
      const last = previous.at(-1);
      if (last?.format === "txt" && last.primary.chapterId === location.primary.chapterId
        && last.primary.characterOffset === location.primary.characterOffset) return previous;
      return [...previous.slice(-49), location];
    });
  }, []);
  const [recovery, setRecovery] = useState<{ label: string; run(): void } | null>(null);
  const reportError = useCallback((message: string | null, action?: { label: string; run(): void }) => {
    setError(message);
    setRecovery(action ?? null);
  }, []);
  const mutation = useRef(false);
  const searchVersion = useRef(0);
  const alive = useRef(true);
  const readVersion = useRef(0);

  const refresh = useCallback(async () => {
    const { api, book } = ref.current;
    if (!api.records) return;
    const version = ++readVersion.current;
    const next = await api.records.list({ bookId: book.id });
    if (alive.current && version === readVersion.current && ref.current.book.id === book.id) setRecords(next);
  }, []);
  useEffect(() => {
    alive.current = true;
    currentLocation.current = null;
    setHistory([]);
    return () => { alive.current = false; readVersion.current++; searchVersion.current++; };
  }, [options.book.id]);
  useEffect(() => {
    let active = options.active;
    const load = () => {
      reportError(null);
      void refresh().catch(() => {
        if (active) reportError("阅读记录暂时无法载入。", { label: "重试载入", run: load });
      });
    };
    if (active) load();
    return () => { active = false; };
  }, [options.book.id, options.active, refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const applyMarks = useCallback(() => {
    ref.current.setMarks(groupAnnotations(records).map(group => group.record).filter(r => r.location?.sourceRevision === ref.current.sourceRevision)
      .map(r => ({ id: r.id, location: r.location!, endLocation: r.endLocation ?? undefined, color: r.color })));
  }, [records]);
  useEffect(applyMarks, [applyMarks]);

  const transact = useCallback(async (action: () => Promise<void>, success: string) => {
    if (mutation.current) return false;
    if (!ref.current.api.records) { reportError("当前版本未连接阅读记录服务。"); return false; }
    readVersion.current++;
    mutation.current = true; setBusy(true); reportError(null); setNotice(null);
    try {
      await action();
      if (alive.current) setNotice(success);
      return true;
    } catch {
      if (alive.current) reportError("保存失败，内容已保留。请重试。");
      return false;
    } finally {
      mutation.current = false;
      if (alive.current) setBusy(false);
    }
  }, []);
  const save = useCallback(async (input: SaveReadingRecord) => {
    const saved = await ref.current.api.records!.save(input);
    if (alive.current) setRecords(previous => [saved, ...previous.filter(r => r.id !== saved.id)]);
  }, []);
  const clearSelection = useCallback(() => { ref.current.clearSelection(); setSelection(null); }, []);
  const saveSelection = useCallback(async (kind: "quote" | "highlight" | "note", note = "", color: ReadingRecord["color"] = "cyan", source = selection, tags?: string[]) => {
    if (!source?.text.trim()) return false;
    const { book } = ref.current;
    const longQuote = kind === "quote" && source.text.length > 220;
    const ok = await transact(() => save({ kind, bookId: book.id, bookTitle: book.title, author: book.author,
      text: source.text, note, color, ...(tags && { tags }), location: source.location, endLocation: source.endLocation,
      enabled: kind === "quote" && !longQuote, pinned: false }), longQuote ? "已收藏全文；在语句库填写首页节选后可加入轮换" : kind === "quote" ? "已收藏到语句库" : kind === "note" ? "笔记已保存" : "已添加高亮");
    if (ok) clearSelection();
    return ok;
  }, [clearSelection, save, selection, transact]);
  const addBookmark = useCallback(async (name: string) => {
    const location = currentLocation.current;
    if (!location) { reportError("正文位置尚未就绪，请稍后添加书签。"); return; }
    const { book } = ref.current;
    await transact(() => save({ kind: "bookmark", bookId: book.id, bookTitle: book.title, author: book.author,
      text: location.text.exact, note: name, color: "cyan", location, enabled: false, pinned: false }), "书签已保存");
  }, [save, transact]);
  const update = useCallback((record: ReadingRecord, changes: Partial<SaveReadingRecord>) =>
    transact(() => save({ ...editableRecord(record), ...changes }), "修改已保存"), [save, transact]);
  const remove = useCallback((id: string, includeAnchorGroup = false) => transact(async () => {
    await ref.current.api.records!.remove({ id, ...(includeAnchorGroup?{includeAnchorGroup:true}:{}) });
    if (alive.current) setRecords(previous => {
      const target=previous.find(record=>record.id===id);
      const key=target&&includeAnchorGroup&&(target.kind==="highlight"||target.kind==="note")?recordAnchorKey(target):null;
      return previous.filter(record=>record.id!==id&&!(key&&(record.kind==="highlight"||record.kind==="note")&&recordAnchorKey(record)===key));
    });
  }, "记录已删除"), [transact]);
  const jump = useCallback((location: ReadingLocationV1) => {
    if (location.sourceRevision !== ref.current.sourceRevision) {
      reportError("书籍版本已变化，原文位置需要重新确认。已保留收藏内容。"); return false;
    }
    if (ref.current.hasLocation?.(location) === false) {
      reportError("原文所在章节已变化。已保留阅读记录，可用书内搜索重新定位。");
      return false;
    }
    reportError(null); rememberLocation();
    ref.current.navigate(location); clearSelection();
    return true;
  }, [clearSelection]);
  const goBack = useCallback(() => {
    if (!returnLocation) return;
    ref.current.navigate(returnLocation); setHistory(previous => previous.slice(0, -1)); setPanel(null); clearSelection();
  }, [clearSelection, returnLocation]);
  const search = useCallback(async (query: string): Promise<void> => {
    const version = ++searchVersion.current;
    setResults([]); setSearched(false); reportError(null);
    if (!query.trim()) { setSearching(false); return; }
    setSearching(true);
    const isCurrent = () => alive.current && version === searchVersion.current;
    try {
      const next = await ref.current.search(query.trim(), isCurrent);
      if (isCurrent()) { setResults(next); setSearched(true); }
    } catch { if (isCurrent()) reportError("搜索失败。", { label: "重新搜索", run: () => void search(query) }); }
    finally { if (isCurrent()) setSearching(false); }
  }, []);
  const searchAndJump = useCallback(async (query: string, preferredChapterId?: string): Promise<void> => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const version = ++searchVersion.current;
    setResults([]); setSearched(false); reportError(null); setSearching(true);
    const isCurrent = () => alive.current && version === searchVersion.current;
    try {
      const next = await ref.current.search(trimmed, isCurrent);
      if (!isCurrent()) return;
      setResults(next);
      setSearched(true);
      const target = (preferredChapterId
        ? next.find((item) =>
            (item.location.format === "txt" && item.location.primary.chapterId === preferredChapterId)
            || (item.location.format === "epub" && item.location.primary.spineHref.split("#", 1)[0] === preferredChapterId.split("#", 1)[0]))
        : undefined) ?? next[0];
      if (target) {
        rememberLocation();
        ref.current.navigate(target.location);
        clearSelection();
      }
    } catch {
      if (isCurrent()) reportError("搜索失败。", { label: "重新搜索", run: () => void searchAndJump(query, preferredChapterId) });
    } finally {
      if (isCurrent()) setSearching(false);
    }
  }, [clearSelection]);
  const cancelSearch = useCallback(() => { searchVersion.current++; reportError(null); setSearching(false); setResults([]); setSearched(false); }, []);
  const onLocation = useCallback((location: ReadingLocationV1) => { currentLocation.current = location; }, []);
  const toggleToolbar = useCallback(() => { if (ref.current.active) { setToolbarOpen(v => !v); setPanel(null); setAppearanceOpen(false); } }, []);
  const onMarkClick = useCallback((id: string) => { setPanel("notes"); setToolbarOpen(true); setFocusedRecord(previous=>({id,sequence:(previous?.sequence??0)+1}));
  }, []);
  const findRelated = useCallback(async (relatedText: string) => {
    const { api, book } = ref.current;
    if (!api.records) throw new Error("Reading records are unavailable.");
    return api.records.list({ bookId: book.id, relatedText });
  }, []);
  return { navigationVisible, appearanceVisible, requestLeave, registerLeaveGuard, sourceRevision: options.sourceRevision, bookId: options.book.id, focusedRecord, findRelated, canFindRelated: !!options.api.records, panel, setPanel, appearanceOpen, setAppearanceOpen, toolbarOpen, setToolbarOpen, toggleToolbar, selection, setSelection, clearSelection, getLocation,
    rememberLocation, records, error, recovery, notice, busy, addBookmark, saveSelection, update, remove, jump, goBack, returnLocation,
    results, search, searchAndJump, searching, searched, cancelSearch, onLocation, applyMarks, refresh, onMarkClick };
}
export type ReaderWorkspace = ReturnType<typeof useReaderWorkspace>;
