import { createPortal } from "react-dom";
import {
  ReaderRecordEditor,
  type RecordEditorKind,
} from "./ReaderRecordEditor.js";
import { ReaderRecordsPanel } from "./ReaderRecordsPanel.js";
import { groupAnnotations, recordAnchorKey } from "./reading-record-groups.js";
import { ReaderSelect } from "./ReaderSelect.js";
import { TransitionPresence } from "../shell/TransitionPresence.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChartBar, PlayPause,
  ArrowLeft,
  BookmarkSimple,
  Books,
  CaretLeft,
  CaretRight,
  Copy,
  Export,
  GearSix,
  Highlighter,
  Image,
  List,
  MagnifyingGlass,
  NotePencil,
  Quotes,
  X,
} from "@phosphor-icons/react";
import { parseRecordTagsInput, type ReadingRecord } from "../../../../shared/reading-records.js";
import type { ReaderSelection } from "../../renditions/reading-tools.js";
import type { ReaderWorkspace } from "./useReaderWorkspace.js";
import { RelatedReadingDialog } from "./RelatedReadingDialog.js";
import { DictionaryDialog } from "./DictionaryDialog.js";
import { ReadingStatisticsDialog } from "./ReadingStatisticsDialog.js";
import type { ReaderExtrasApi } from "../../../../shared/reader-extras.js";
import type { AutoScrollController } from "./useAutoScroll.js";
import "../../styles/reader-tools.css";
import "../../styles/reader-workspace.css";
import "../../styles/reader-record-editor.css";

type Props = {
  autoScroll?: AutoScrollController;
  extras?: ReaderExtrasApi;
  tools: ReaderWorkspace;
  chapter: string;
  title: string;
  author?: string | null;
  epub?: boolean;
  onBack(): void;
  saveError?: string | null;
  history?: {
    canGoBack: boolean;
    canGoForward: boolean;
    back(): void;
    forward(): void;
  };
};

export function selectionToolbarPosition(
  rect: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
) {
  const left = Math.max(
    8,
    Math.min(
      rect.x + rect.width / 2 - size.width / 2,
      viewport.width - size.width - 8,
    ),
  );
  const above = rect.y - size.height - 12;
  const preferredTop = above >= 70 ? above : rect.y + rect.height + 12;
  return {
    left,
    top: Math.max(
      70,
      Math.min(preferredTop, viewport.height - size.height - 12),
    ),
  };
}

export { formatRecordsMarkdown } from "./reading-record-export.js";

export function ReaderTools({
  autoScroll,
  extras,
  tools: t,
  chapter,
  title,
  author,
  epub,
  onBack,
  saveError,
  history,
}: Props) {
  const [dictionaryWord, setDictionaryWord] = useState<string | null>(null);
  const [statisticsOpen, setStatisticsOpen] = useState(false);
  const selectionToolbar = useRef<HTMLDivElement>(null);
  const [selectionPosition, setSelectionPosition] = useState({
    left: 8,
    top: 70,
  });
  const [sidebarHost, setSidebarHost] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    setSidebarHost(
      triggerRef.current
        ?.closest(".reader-shell")
        ?.querySelector<HTMLElement>(".reader-sidebar-content") ?? null,
    );
  }, []);

  const [relatedQuery, setRelatedQuery] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReadingRecord | "selection" | null>(
    null,
  );
  const showSelection = Boolean(
    t.selection && !editing && !relatedQuery && dictionaryWord === null,
  );
  useLayoutEffect(() => {
    const toolbar = selectionToolbar.current;
    const rect = t.selection?.rect;
    if (!toolbar || !rect || !showSelection) return;
    const measure = () => {
      const position = selectionToolbarPosition(
        rect,
        toolbar.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
      );
      setSelectionPosition((previous) =>
        previous.left === position.left && previous.top === position.top
          ? previous
          : position,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(toolbar);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [showSelection, t.selection?.rect]);
  const [selectionDraft, setSelectionDraft] = useState<ReaderSelection | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [color, setColor] = useState<ReadingRecord["color"]>("cyan");
  const [quoteExcerpt, setQuoteExcerpt] = useState("");
  const [quoteEnabled, setQuoteEnabled] = useState(false);
  const [tagInput, setTagInput] = useState("");

  const [copied, setCopied] = useState<string | null>(null);

  const [editSequence, setEditSequence] = useState(0);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const editorKind: RecordEditorKind =
    editing !== null && editing !== "selection" && editing.kind === "quote"
      ? "quote"
      : editing !== null &&
          editing !== "selection" &&
          editing.kind === "bookmark"
        ? "bookmark"
        : "annotation";
  const dirty =
    editing !== null &&
    (editing === "selection"
      ? Boolean(note.trim()) || color !== "cyan" || Boolean(tagInput.trim())
      : note !== editing.note ||
        color !== editing.color ||
        quoteExcerpt !== editing.excerpt ||
        quoteEnabled !== editing.enabled ||
        tagInput !== (editing.tags ?? []).join(", "));
  const resumeEditing = () => {
    t.setPanel(editorKind === "bookmark" ? "bookmarks" : "notes");
    t.setToolbarOpen(true);
    setEditSequence((value) => value + 1);
  };
  const protectDraft = (action: () => void) => {
    if (t.busy) return;
    if (dirty) {
      setPendingAction(() => action);
      resumeEditing();
    } else action();
  };
  useEffect(
    () => t.registerLeaveGuard(protectDraft),
    [
      t.registerLeaveGuard,
      dirty,
      t.busy,
      editing,
      note,
      color,
      quoteExcerpt,
      quoteEnabled,
    ],
  );
  useEffect(() => {
    setCopied(null);
  }, [t.selection]);
  const openEdit = (record: ReadingRecord | "selection") => {
    const selection = t.selection;
    const previous =
      record === "selection"
        ? groupAnnotations(t.records)
            .map((group) => group.record)
            .find(
              (item) =>
                selection &&
                recordAnchorKey(item) === recordAnchorKey(selection),
            )
        : record;
    protectDraft(() => {
      setSelectionDraft(record === "selection" ? selection : null);
      setEditing(previous ?? record);
      setNote(previous?.note ?? "");
      setColor(previous?.color ?? "cyan");
      setQuoteExcerpt(previous?.excerpt ?? "");
      setQuoteEnabled(previous?.enabled ?? false);
      setTagInput((previous?.tags ?? []).join(", "));
      setPendingAction(null);
      setEditSequence((value) => value + 1);
      t.setPanel(previous?.kind === "bookmark" ? "bookmarks" : "notes");
      t.setToolbarOpen(true);
      t.clearSelection();
    });
  };
  const editor = editing && (
    <ReaderRecordEditor
      key={editing === "selection" ? "selection" : editing.id}
      kind={editorKind}
      text={
        editing === "selection" ? (selectionDraft?.text ?? "") : editing.text
      }
      values={{ note, color, excerpt: quoteExcerpt, enabled: quoteEnabled, tagInput }}
      onChange={(values) => {
        setNote(values.note);
        setColor(values.color);
        setQuoteExcerpt(values.excerpt);
        setQuoteEnabled(values.enabled);
        setTagInput(values.tagInput ?? "");
      }}
      canSave={editing !== "selection" || !!note.trim()}
      busy={t.busy}
      error={t.error}
      discardPending={!!pendingAction}
      onKeep={() => setPendingAction(null)}
      onDiscard={() => {
        const action = pendingAction;
        setPendingAction(null);
        setEditing(null);
        action?.();
      }}
      onCancel={() => protectDraft(() => setEditing(null))}
      onSave={() => {
        const afterSave = pendingAction;
        const tags = parseRecordTagsInput(tagInput);
        if (!tags.success) return;
        if (editing === "selection" && !note.trim()) return;
        void (
          editing === "selection"
            ? t.saveSelection("note", note, color, selectionDraft, tags.data)
            : t.update(editing, {
                note,
                color,
                tags: tags.data,
                ...(editing.kind === "quote"
                  ? { excerpt: quoteExcerpt, enabled: quoteEnabled }
                  : {}),
              })
        ).then((ok) => {
          if (ok) {
            setPendingAction(null);
            setEditing(null);
            t.clearSelection();
            afterSave?.();
          }
        });
      }}
    />
  );
  const closePanel = () => {
    t.setPanel(null);
    t.setAppearanceOpen(false);
    t.cancelSearch();
  };
  return (
    <>
      <button
        ref={triggerRef}
        className="reader-tools-trigger icon-button"
        type="button"
        title="阅读工具"
        aria-label="阅读工具"
        aria-expanded={t.toolbarOpen || t.panel !== null || t.appearanceOpen}
        onClick={t.toggleToolbar}
      >
        <List size={23} />
      </button>
      <TransitionPresence kind="toolbar">
        {(t.toolbarOpen || t.panel || t.appearanceOpen) && (
          <nav className="reader-toolbar" aria-label="阅读工具栏">
            <button type="button" disabled={t.busy} aria-label="书库" onClick={onBack}>
              <ArrowLeft size={18} />
              <span>书库</span>
            </button>
            <span className="reader-toolbar__title" title={title}>
              {title}
            </span>
            <button
              type="button"
              aria-label="阅读导航"
              aria-pressed={t.navigationVisible && t.panel === "toc"}
              onClick={() => t.setPanel(t.navigationVisible && t.panel === "toc" ? null : "toc")}
            >
              <Books size={18} />
              <span>目录</span>
            </button>
            <button
              type="button"
              aria-label="笔记与摘录"
              aria-pressed={t.navigationVisible && t.panel === "notes"}
              onClick={() => t.setPanel(t.navigationVisible && t.panel === "notes" ? null : "notes")}
            >
              <NotePencil size={18} />
              <span>批注</span>
            </button>
            <button
              type="button"
              aria-label="书内搜索"
              title="书内搜索"
              aria-pressed={t.navigationVisible && t.panel === "search"}
              onClick={() => t.setPanel(t.navigationVisible && t.panel === "search" ? null : "search")}
            >
              <MagnifyingGlass size={18} />
            </button>
            <button
              type="button"
              aria-label="阅读外观设置"
              aria-pressed={t.appearanceVisible}
              onClick={() => t.setAppearanceOpen(!t.appearanceVisible)}
            >
              <GearSix size={18} />
              <span>外观</span>
            </button>
            <div
              className="reader-toolbar-more"
              data-auto-scroll-controls="true"
            >
              <ReaderSelect
                action
                label="更多阅读工具"
                value=""
                placeholder="更多"
                options={[
                  ...(extras
                    ? [
                        { value: "dictionary", label: "词典", description:"查词与自定义术语", icon:<Books size={18}/> },
                        { value: "statistics", label: "阅读统计", description:"查看阅读时长与进度", icon:<ChartBar size={18}/> },
                      ]
                    : []),
                  ...(autoScroll
                    ? [
                        {
                          value: "scroll",
                          label: autoScroll.running ? "暂停滚动" : "自动滚动",
                          description: autoScroll.available ? "按设定速度连续阅读" : autoScroll.reason || "当前不可用",
                          icon:<PlayPause size={18}/>,
                          disabled: !autoScroll.available,
                        },
                      ]
                    : []),
                ]}
                onChange={(value) => {
                  if (value === "dictionary") setDictionaryWord("");
                  else if (value === "statistics") setStatisticsOpen(true);
                  else autoScroll?.toggle();
                }}
              />
            </div>
            <button
              type="button"
              aria-label="收起阅读工具"
              onClick={() => {
                t.setToolbarOpen(false);
                closePanel();
              }}
            >
              <X size={18} />
            </button>
          </nav>
        )}
      </TransitionPresence>
      {autoScroll?.running && (
        <div
          className="reader-auto-scroll"
          data-auto-scroll-controls="true"
          role="group"
          aria-label="自动滚动控制"
        >
          <button type="button" onClick={autoScroll.pause}>
            暂停滚动
          </button>
          <label>
            速度{" "}
            <input
              type="range"
              aria-label="自动滚动速度"
              min={10}
              max={120}
              step={10}
              value={autoScroll.speed}
              onChange={(event) =>
                autoScroll.setSpeed(Number(event.target.value))
              }
            />{" "}
            {autoScroll.speed} px/秒
          </label>
        </div>
      )}
      {(t.returnLocation || history?.canGoBack || history?.canGoForward) && (
        <div className="reader-return-navigation" aria-label="阅读位置导航">
          <button
            type="button"
            disabled={!t.returnLocation && !history?.canGoBack}
            onClick={() => (t.returnLocation ? t.goBack() : history?.back())}
          >
            <CaretLeft size={16} />
            返回刚才的位置
          </button>
          {history?.canGoForward && (
            <button
              type="button"
              aria-label="再次前进"
              onClick={history.forward}
            >
              <CaretRight size={16} />
            </button>
          )}
        </div>
      )}
      <TransitionPresence kind="selection">{t.selection && showSelection && (
        <div
          ref={selectionToolbar}
          className="reader-selection-tools"
          role="toolbar"
          aria-label="选文操作"
          style={selectionPosition}
          onPointerDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            title="复制选文"
            aria-label="复制选文"
            onClick={() =>
              void navigator.clipboard
                .writeText(t.selection!.text)
                .then(() => setCopied("已复制"))
                .catch(() => setCopied("复制失败，请重试"))
            }
          >
            <Copy size={18} />
            {copied ?? "复制"}
          </button>
          <button
            type="button"
            disabled={t.busy}
            onClick={() => void t.saveSelection("highlight")}
          >
            <Highlighter size={18} />
            高亮
          </button>
          <button
            type="button"
            disabled={t.busy}
            onClick={() => openEdit("selection")}
          >
            <NotePencil size={18} />
            笔记
          </button>
          <button
            type="button"
            disabled={t.busy}
            onClick={() => void t.saveSelection("quote")}
          >
            <Quotes size={18} />
            收藏语句
          </button>
          {t.canFindRelated &&
            t.selection.text.trim().length > 0 &&
            t.selection.text.trim().length <= 100 && (
              <button
                type="button"
                onClick={() =>
                  setRelatedQuery(t.selection?.text.trim() ?? null)
                }
              >
                <MagnifyingGlass size={18} />
                查批注
              </button>
            )}
          {extras && (
            <button
              type="button"
              disabled={t.selection.text.trim().length > 200}
              onClick={() => setDictionaryWord(t.selection!.text.trim())}
            >
              查词
            </button>
          )}
          <button
            type="button"
            aria-label="取消选文"
            onClick={t.clearSelection}
          >
            <X size={16} />
          </button>
        </div>
      )}</TransitionPresence>
      {relatedQuery && (
        <RelatedReadingDialog
          key={relatedQuery}
          query={relatedQuery}
          find={t.findRelated}
          canJump={(record) =>
            record.bookId === t.bookId &&
            record.location?.sourceRevision === t.sourceRevision
          }
          onJump={(record) => !!record.location && t.jump(record.location)}
          onClose={() => setRelatedQuery(null)}
        />
      )}
      {extras && dictionaryWord !== null && (
        <DictionaryDialog
          api={extras}
          initialWord={dictionaryWord}
          onClose={() => setDictionaryWord(null)}
        />
      )}
      {extras && statisticsOpen && (
        <ReadingStatisticsDialog
          api={extras}
          bookId={t.bookId}
          onClose={() => setStatisticsOpen(false)}
        />
      )}
      {sidebarHost &&
        createPortal(
          <ReaderRecordsPanel
            tools={t}
            chapter={chapter}
            title={title}
            author={author}
            onEdit={openEdit}
            editor={editor}
            editorKind={editorKind}
            editingId={editing && editing !== "selection" ? editing.id : null}
            editSequence={editSequence}
            onResumeEdit={resumeEditing}
          />,
          sidebarHost,
        )}
      {((!editing && (t.error || t.notice)) || saveError) && (
        <div
          className="reader-tools-feedback"
          data-success={!t.error && !saveError || undefined}
          role={t.error || saveError ? "alert" : "status"}
        >
          {(!editing && t.error) || saveError || (!editing && t.notice)}
          {t.error && t.recovery && (
            <button type="button" onClick={t.recovery.run}>
              {t.recovery.label}
            </button>
          )}
        </div>
      )}
      {copied === "已复制" && <div className="reader-action-toast" role="status"><Copy size={15} /> 已复制选文</div>}
    </>
  );
}
