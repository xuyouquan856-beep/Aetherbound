import { LibraryDialog } from "../shell/LibraryDialog.js";
import { useEffect, useMemo, useState } from "react";
import { DownloadSimple, Plus, UploadSimple } from "@phosphor-icons/react";
import type { BookSummary } from "../../../../shared/contracts.js";
import { parseRecordTagsInput, ReadingRecordColorSchema, RecordPalette,
  type ReadingRecord, type ReadingRecordsApi, type SaveReadingRecord } from "../../../../shared/reading-records.js";
import { formatQuoteMarkdown, formatRecordsMarkdown } from "../../../../shared/quote-markdown.js";
import { formatQuoteExport, parseQuoteImport, type ImportedQuote } from "./quote-transfer.js";
import { downloadRecordFile } from "../reader/reading-record-export.js";
import { ObsidianExport } from "./ObsidianExport.js";
import "../../styles/quotes.css";

type Props = {
  scoped?: boolean;
  api: ReadingRecordsApi | undefined;
  books: BookSummary[];
  onOpenSource(record: ReadingRecord): void;
  onChanged?(): void;
  onOpenUrl?(url: string): Promise<void>;
  initialRecord?: ReadingRecord | null;
  onInitialRecordConsumed?(): void;
  revision?: number;
};
type Filter = "all" | "enabled" | "disabled" | "pinned";
type KindFilter = ReadingRecord["kind"] | "all";
type ListResult = {
  api: ReadingRecordsApi;
  kind: KindFilter;
  revision: string;
  records?: ReadingRecord[];
  error?: string;
};
const PAGE_SIZE = 12;
const EMPTY_RECORDS: ReadingRecord[] = [];

const KIND_LABELS: Record<ReadingRecord["kind"], string> = {
  quote: "摘录",
  highlight: "划线",
  note: "笔记",
  bookmark: "书签",
};

function payload(record: ReadingRecord): SaveReadingRecord {
  return { id: record.id, kind: record.kind, bookId: record.bookId, bookTitle: record.bookTitle,
    author: record.author, text: record.text, excerpt: record.excerpt, sourceUrl: record.sourceUrl, note: record.note, color: record.color,
    location: record.location, endLocation: record.endLocation ?? null, tags: record.tags,
    enabled: record.enabled, pinned: record.pinned };
}

export function QuoteLibrary({ scoped = false, api, books, onOpenSource, onChanged, onOpenUrl, initialRecord, onInitialRecordConsumed, revision = 0 }: Props) {
  const [listResult, setListResult] = useState<ListResult>();
  const [listRevision, setListRevision] = useState(0);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>(scoped ? "all" : "quote");
  const [bookFilter, setBookFilter] = useState<string>("");
  const [tagFilter, setTagFilter] = useState("");
  const [colorFilter, setColorFilter] = useState("");
  const [exportSelection, setExportSelection] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadingRecord | null>(null);
  const [copiedQuote, setCopiedQuote] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReadingRecord | "new" | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importItems, setImportItems] = useState<ImportedQuote[]>([]);
  const [importSelected, setImportSelected] = useState<number[]>([]);
  const [importMessage, setImportMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRevision = `${revision}:${listRevision}`;
  const currentList = listResult?.api === api && listResult?.kind === kindFilter
    && listResult.revision === activeRevision ? listResult : undefined;
  const records = currentList?.records ?? EMPTY_RECORDS;
  const loading = Boolean(api) && currentList === undefined;
  const listError = !api ? "摘录服务尚未就绪。" : currentList?.error;

  useEffect(() => {
    if (!initialRecord) return;
    setEditing(null);
    setImportOpen(false);
    setSelected(initialRecord);
    onInitialRecordConsumed?.();
  }, [initialRecord, onInitialRecordConsumed]);

  useEffect(() => {
    if (!api) return;
    let active = true;
    const listQuery = kindFilter === "all" ? {} : { kind: kindFilter };
    const request = { api, kind: kindFilter, revision: activeRevision };
    api.list(listQuery).then((records) => {
      if (active) setListResult({ ...request, records });
    }).catch(() => {
      if (active) setListResult({ ...request, error: "无法读取摘录，请稍后重试。" });
    });
    return () => { active = false; };
  }, [api, kindFilter, activeRevision]);

  const memberIds = useMemo(() => new Set(books.map(book => book.id)), [books]);
  const scopedRecords = useMemo(() => scoped ? records.filter(record => record.bookId && memberIds.has(record.bookId)) : records,
    [records, scoped, memberIds]);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const record of scopedRecords) for (const tag of record.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort(([left], [right]) => left.localeCompare(right, "zh-CN"));
  }, [scopedRecords]);
  const filtered = useMemo(() => scopedRecords.filter((record) => {
    const matchesFilter = filter === "all" || (filter === "enabled" && record.enabled)
      || (filter === "disabled" && !record.enabled) || (filter === "pinned" && record.pinned);
    const matchesBook = !bookFilter || record.bookId === bookFilter;
    const searchText = `${record.text} ${record.excerpt} ${record.note} ${record.bookTitle} ${record.author ?? ""} ${record.tags?.join(" ") ?? ""}`.toLocaleLowerCase();
    return matchesFilter && matchesBook && (!tagFilter || record.tags?.includes(tagFilter))
      && (!colorFilter || record.color === colorFilter) && searchText.includes(query.trim().toLocaleLowerCase());
  }), [scopedRecords, filter, bookFilter, tagFilter, colorFilter, query]);
  const selectedForExport = scopedRecords.filter(record => exportSelection.has(record.id));
  const exportRecords = selectedForExport.length ? selectedForExport : filtered;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(Math.min(page, pageCount - 1) * PAGE_SIZE, (Math.min(page, pageCount - 1) + 1) * PAGE_SIZE);

  async function copyQuote(record: ReadingRecord) {
    setError("");
    try {
      await navigator.clipboard.writeText(formatQuoteMarkdown(record));
      setCopiedQuote(record.id);
    } catch {
      setError("无法写入剪贴板，请使用 Markdown 导出。");
    }
  }

  async function save(input: SaveReadingRecord) {
    if (!api) return;
    setBusy(true); setError("");
    try {
      const next = await api.save(input);
      setSelected((current) => current?.id === next.id ? next : current);
      setEditing(null);
      setListRevision((revision) => revision + 1);
      onChanged?.();
    } catch { setError("保存失败，填写的内容仍保留。请重试。"); }
    finally { setBusy(false); }
  }

  async function update(record: ReadingRecord, changes: Partial<SaveReadingRecord>) {
    if ((changes.enabled === true || changes.pinned === true) && (record.excerpt || record.text).length > 220) {
      setError("这段摘录较长，请先填写 220 字以内的首页节选。");
      return;
    }
    await save({ ...payload(record), ...changes, ...(changes.enabled === false ? { pinned: false } : {}) });
  }

  async function remove(record: ReadingRecord) {
    if (!api || !window.confirm("删除这条摘录？此操作无法撤销。")) return;
    setBusy(true); setError("");
    try {
      await api.remove({ id: record.id });
      setSelected(null);
      setListRevision((revision) => revision + 1);
      onChanged?.();
    } catch { setError("删除失败，请重试。"); }
    finally { setBusy(false); }
  }

  function prepareImport(raw: string) {
    try {
      const result = parseQuoteImport(raw, records.filter(record => record.kind === "quote").map(record => record.text));
      setImportItems(result.items);
      setImportSelected(result.items.map((_, index) => index));
      setImportMessage(`${result.items.length} 条可导入，${result.skipped} 条重复或无效项已跳过。`);
    } catch (cause) {
      setImportItems([]); setImportSelected([]);
      setImportMessage(cause instanceof Error ? cause.message : "无法解析文件。");
    }
  }

  async function commitImport() {
    if (!api) return;
    setBusy(true); setError("");
    let imported = 0;
    try {
      for (const index of importSelected) {
        const item = importItems[index];
        await api.save({ kind: item.kind ?? "quote", bookId: null, bookTitle: item.bookTitle,
          author: item.author || null, text: item.text, excerpt: item.excerpt ?? "", sourceUrl: item.sourceUrl ?? "", note: item.note ?? "", color: item.color ?? "cyan", tags: item.tags,
          location: null, endLocation: null, enabled: item.enabled, pinned: false });
        imported++;
        setImportSelected(current => current.filter(value => value !== index));
      }
      setImportOpen(false);
    } catch { setError(`已导入 ${imported} 条，其余未完成。请检查后重试。`); }
    finally {
      setBusy(false);
      if (imported) {
        setListRevision((revision) => revision + 1);
        onChanged?.();
      }
    }
  }

  function exportJson() {
    downloadRecordFile("aetherbound-quotes.json", formatQuoteExport(exportRecords), "application/json");
  }

  function exportMarkdown() {
    const title = books.find(book => book.id === bookFilter)?.title ?? "Aetherbound 阅读记录";
    downloadRecordFile("aetherbound-quotes.md", formatRecordsMarkdown(exportRecords, title), "text/markdown;charset=utf-8");
  }

  return <section className="quote-library" aria-label="摘录库">
    <header className="quote-library__header">
      <div><span className="quote-library__eyebrow">WORDS TO KEEP</span><h1>{scoped ? "珍藏读书笔记" : "摘录与阅读记录"}</h1>{scoped ? <p>在这份珍藏的各卷之间查找划线、想法和原句。</p> : <p>留住书中的句子、划线、笔记与书签，随时温故知新。</p>}</div>
      <div className="quote-library__header-actions">
        {!scoped && <><button type="button" onClick={() => setEditing("new")}><Plus size={17} /> 添加摘录</button>
        <button type="button" onClick={() => { setImportOpen(true); setImportItems([]); setImportMessage(""); }}><UploadSimple size={17} /> 导入</button></>}
        <button type="button" onClick={exportJson} disabled={!exportRecords.length}><DownloadSimple size={17} /> JSON</button>
        <button type="button" onClick={exportMarkdown} disabled={!exportRecords.length}>Markdown</button>
      </div>
    </header>
    {(error || listError) && <p className="quote-library__error" role="alert">{error || listError}</p>}
    <div className="quote-library__kind-tabs" role="group" aria-label="记录类型切换">
      {([
        ["quote", "摘录"],
        ["highlight", "划线"],
        ["note", "笔记"],
        ["bookmark", "书签"],
        ["all", "全部记录"],
      ] as const).map(([key, label]) => (
        <button
          key={key}
          type="button"
          className={`library-filter-pill ${kindFilter === key ? "library-filter-pill--active" : ""}`}
          aria-pressed={kindFilter === key}
          onClick={() => {
            if (key !== kindFilter) {
              setExportSelection(new Set());
              setKindFilter(key);
              setListRevision((revision) => revision + 1);
            }
            setPage(0);
          }}
        >
          {label}
        </button>
      ))}
    </div>
    <div className="quote-library__tools">
      <label>搜索摘录<input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="文字、笔记、书名或作者" /></label>
      <label>筛选<select value={filter} onChange={(event) => { setFilter(event.target.value as Filter); setPage(0); }}>
        <option value="all">全部</option><option value="enabled">参与首页</option><option value="disabled">暂不展示</option><option value="pinned">已固定</option>
      </select></label>
      {books.length > 0 && (
        <label>书籍<select aria-label="按书籍筛选记录" value={bookFilter} onChange={(event) => { setBookFilter(event.target.value); setPage(0); }}>
          <option value="">全部书籍</option>
          {books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
        </select></label>
      )}
      <label>标签<select aria-label="按标签筛选记录" value={tagFilter} onChange={event => { setTagFilter(event.target.value); setPage(0); }}>
        <option value="">全部标签</option>
        {tagCounts.map(([tag, count]) => <option key={tag} value={tag}>{tag}（{count}）</option>)}
      </select></label>
      <label>颜色<select aria-label="按颜色筛选记录" value={colorFilter} onChange={event => { setColorFilter(event.target.value); setPage(0); }}>
        <option value="">全部颜色</option>
        {ReadingRecordColorSchema.options.map(color => <option key={color} value={color}>{RecordPalette[color].label}</option>)}
      </select></label>
      <span>{filtered.length} 条</span>
      {selectedForExport.length > 0 && <button type="button" onClick={() => setExportSelection(new Set())}>清除已选 {selectedForExport.length} 条</button>}
    </div>
    {loading ? <p>正在读取摘录…</p> : visible.length ? <div className="quote-library__grid">
      {visible.map((record) => <article className={`quote-card ${record.pinned ? "quote-card--pinned" : ""}`} key={record.id}>
        <button className="quote-card__body" type="button" onClick={() => setSelected(record)} aria-label={`查看摘录：${record.text.slice(0, 40)}`}>
          {kindFilter !== "quote" && <small className="quote-card__kind-badge">{KIND_LABELS[record.kind]}</small>}
          <blockquote>{record.excerpt || record.text}</blockquote>
          {record.note && <p className="quote-card__note-preview">{record.note}</p>}
          {record.tags?.length ? <span>{record.tags.join(" · ")}</span> : null}
          <span>{record.author || "未署名"}{record.bookTitle ? ` · ${record.bookTitle}` : ""}</span>
        </button>
        <div className="quote-card__actions">
          <label><input type="checkbox" aria-label={`选中用于导出：${record.text.slice(0, 40)}`}
            checked={exportSelection.has(record.id)} onChange={event => {
              const checked = event.target.checked;
              setExportSelection(current => {
                const next = new Set(current);
                if (checked) next.add(record.id);
                else next.delete(record.id);
                return next;
              });
            }} />导出</label>
          {record.kind === "quote" && <><label><input type="checkbox" checked={record.enabled} disabled={busy} onChange={(event) => void update(record, { enabled: event.target.checked })} />首页</label>
          <button type="button" aria-pressed={record.pinned} disabled={busy} onClick={() => void update(record, { pinned: !record.pinned, enabled: !record.pinned ? true : record.enabled })}>{record.pinned ? "取消固定" : "固定"}</button></>}
          {record.bookId && record.location && books.some((book) => book.id === record.bookId && book.availabilityStatus === "available") && (
            <button type="button" onClick={() => onOpenSource(record)}>跳转原文</button>
          )}
          <button type="button" onClick={() => setEditing(record)}>编辑</button>
        </div>
      </article>)}
    </div> : <div className="quote-library__empty">{scoped ? "当前珍藏没有符合条件的阅读记录。" : records.length ? "没有符合条件的摘录。" : "摘录库还是空的。添加一句喜欢的话，或在阅读时收藏选文。"}</div>}
    <nav className="quote-library__pages" aria-label="摘录分页"><button type="button" disabled={page <= 0} onClick={() => setPage(page - 1)}>上一页</button><span>{Math.min(page, pageCount - 1) + 1} / {pageCount}</span><button type="button" disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)}>下一页</button></nav>
    {selected && !editing && <LibraryDialog className="quote-modal" labelledBy="quote-detail-title" onDismiss={() => setSelected(null)} dismissible={!busy} dismissOnBackdrop>
      <div className="quote-modal__head"><h2 id="quote-detail-title">摘录详情</h2><button type="button" onClick={() => setSelected(null)} aria-label="关闭">×</button></div>
      {error && <p role="alert">{error}</p>}
      <blockquote className="quote-modal__text">{selected.text}</blockquote><p>{selected.author || "未署名"}{selected.bookTitle ? ` · 《${selected.bookTitle}》` : ""}</p>
      {selected.excerpt && <p className="quote-modal__note">首页节选：{selected.excerpt}</p>}
      {selected.sourceUrl && <a className="quote-modal__source" href={selected.sourceUrl} onClick={event => { if (onOpenUrl) { event.preventDefault(); void onOpenUrl(selected.sourceUrl).catch(() => setError("出处链接暂时无法打开。")); } }} target="_blank" rel="noopener noreferrer">查看出处 ↗</a>}
      {selected.note && <p className="quote-modal__note">{selected.note}</p>}
      {selected.bookId && selected.location && <button type="button" disabled={!books.some((book) => book.id === selected.bookId && book.availabilityStatus === "available")} onClick={() => { setSelected(null); onOpenSource(selected); }}>回到原文</button>}
      {(selected.bookId || selected.location) && !books.some((book) => book.id === selected.bookId && book.availabilityStatus === "available") && <p role="status">原书当前不可用；摘录仍会保留。</p>}
      {selected.kind === "quote" && api?.sendToObsidian && <ObsidianExport key={selected.id} recordId={selected.id} send={api.sendToObsidian} />}
      <div className="quote-modal__actions">
        {selected.kind === "quote" && <button type="button" onClick={() => void copyQuote(selected)}>
          {copiedQuote === selected.id ? "已复制 Markdown" : "复制 Markdown"}
        </button>}
        <button type="button" onClick={() => setEditing(selected)}>编辑</button><button type="button" onClick={() => void remove(selected)} disabled={busy}>删除</button>
      </div>
    </LibraryDialog>}
    {editing && <QuoteEditor error={error} record={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)} onSave={(input) => void save(input)} />}
    {importOpen && <LibraryDialog className="quote-modal" labelledBy="quote-import-title" onDismiss={() => setImportOpen(false)} dismissible={!busy}>
      <div className="quote-modal__head"><h2 id="quote-import-title">导入摘录</h2><button type="button" onClick={() => setImportOpen(false)} aria-label="关闭">×</button></div>
      <p>支持摘录库和预览版语句库导出的 JSON。导入保留记录类型和内容，书籍绑定及原文定位由书库备份保存。每次最多 2 MB、500 条。</p>
      <input disabled={busy} type="file" accept=".json,application/json" aria-label="选择 JSON 文件" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then(prepareImport).catch(() => setImportMessage("文件读取失败。")); }} />
      <textarea disabled={busy} aria-label="粘贴 JSON" rows={4} placeholder="也可在此粘贴 JSON" onChange={(event) => prepareImport(event.target.value)} />
      {error && <p role="alert" className="quote-library__error">{error}</p>}
      {importMessage && <p role="status">{importMessage}</p>}
      <div className="quote-import-list">{importItems.map((item, index) => <label key={index}><input disabled={busy} type="checkbox" checked={importSelected.includes(index)} onChange={(event) => setImportSelected((current) => event.target.checked ? [...current, index] : current.filter((value) => value !== index))} /><span>{(item.text || item.note || KIND_LABELS[item.kind ?? "quote"]).slice(0, 180)}</span></label>)}</div>
      <div className="quote-modal__actions"><button type="button" onClick={() => setImportOpen(false)}>取消</button><button type="button" disabled={busy || !importSelected.length} onClick={() => void commitImport()}>导入所选</button></div>
    </LibraryDialog>}

  </section>;
}

function QuoteEditor({ record, busy, error, onClose, onSave }: { error: string; record: ReadingRecord | null; busy: boolean; onClose(): void; onSave(input: SaveReadingRecord): void }) {
  const [text, setText] = useState(record?.text ?? "");
  const [excerpt, setExcerpt] = useState(record?.excerpt ?? "");
  const [sourceUrl, setSourceUrl] = useState(record?.sourceUrl ?? "");
  const [author, setAuthor] = useState(record?.author ?? "");
  const [bookTitle, setBookTitle] = useState(record?.bookTitle ?? "");
  const [note, setNote] = useState(record?.note ?? "");
  const [enabled, setEnabled] = useState(record?.enabled ?? true);
  const [color, setColor] = useState<ReadingRecord["color"]>(record?.color ?? "cyan");
  const [tagInput, setTagInput] = useState((record?.tags ?? []).join(", "));
  const tags = parseRecordTagsInput(tagInput);
  const isQuote = !record || record.kind === "quote";
  const longWithoutExcerpt = isQuote && enabled && (excerpt.trim() || text.trim()).length > 220;
  const invalidUrl = Boolean(sourceUrl.trim()) && !/^https?:\/\//i.test(sourceUrl.trim());
  return <LibraryDialog className="quote-modal" labelledBy="quote-editor-title" onDismiss={onClose} dismissible={!busy}>
    <form className="quote-editor" onSubmit={(event) => {
    event.preventDefault();
    if ((!text.trim() && isQuote) || !tags.success) return;
    onSave({ ...(record ? payload(record) : { kind: "quote", bookId: null, location: null, endLocation: null, pinned: false }),
      text: text.trim(), excerpt: excerpt.trim(), sourceUrl: sourceUrl.trim(), author: author.trim() || null,
      bookTitle: bookTitle.trim(), note: note.trim(), color, tags: tags.data, enabled, pinned: enabled ? record?.pinned ?? false : false });
  }}>
    <div className="quote-modal__head"><h2 id="quote-editor-title">{record ? "编辑" + KIND_LABELS[record.kind] : "添加摘录"}</h2><button type="button" onClick={onClose} aria-label="关闭">×</button></div>
    {isQuote ? <><label>摘录原文<textarea required maxLength={8000} rows={5} value={text} onChange={(event) => setText(event.target.value)} /></label>
    <label>首页节选（可选，最多 220 字）<textarea maxLength={220} rows={2} value={excerpt} onChange={(event) => setExcerpt(event.target.value)} /></label>
    <div className="quote-editor__row"><label>作者<input maxLength={150} value={author} onChange={(event) => setAuthor(event.target.value)} /></label><label>作品 / 书名<input maxLength={200} value={bookTitle} onChange={(event) => setBookTitle(event.target.value)} /></label></div>
    <label>出处链接（可选）<input type="url" maxLength={2048} value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://…" /></label></> : <blockquote>{record.text}</blockquote>}
    <label>感想<textarea maxLength={10000} rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <label>标签（用逗号分隔）<input maxLength={1200} value={tagInput} onChange={event => setTagInput(event.target.value)} aria-invalid={!tags.success} /></label>
    <div className="quote-editor__row"><label>标记颜色<select value={color} onChange={(event) => setColor(event.target.value as typeof color)}>{ReadingRecordColorSchema.options.map(value => <option key={value} value={value}>{RecordPalette[value].label}</option>)}</select></label>{isQuote && <label className="quote-editor__check"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> 参与首页轮换</label>}</div>
    {error && <p role="alert" className="quote-library__error">{error}</p>}
    {longWithoutExcerpt && <p className="quote-editor__warning">原文较长，请填写 220 字以内的首页节选，或取消首页轮换。</p>}
    {invalidUrl && <p className="quote-editor__warning">出处链接仅支持 http 或 https。</p>}
    {!tags.success && <p className="quote-editor__warning">最多 24 个标签，每个最多 48 字符。</p>}
    <div className="quote-modal__actions"><button type="button" onClick={onClose}>取消</button><button type="submit" disabled={busy || (isQuote && !text.trim()) || longWithoutExcerpt || invalidUrl || !tags.success}>保存</button></div>
  </form></LibraryDialog>;
}
