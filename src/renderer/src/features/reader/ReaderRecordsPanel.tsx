import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BookmarkSimple,
  Copy,
  DotsThree,
  Export,
  Quotes,
} from "@phosphor-icons/react";
import type { ReadingRecord } from "../../../../shared/reading-records.js";
import type { ReaderWorkspace } from "./useReaderWorkspace.js";
import {
  groupAnnotations,
  recordAnchorKey,
  recordsForExport,
} from "./reading-record-groups.js";
import type { RecordEditorKind } from "./ReaderRecordEditor.js";
import { ReaderSelect } from "./ReaderSelect.js";
import { exportNotes, formatRecordsMarkdown } from "./reading-record-export.js";

type Category = "marks" | "quotes";
export function ReaderRecordsPanel({
  tools: t,
  chapter,
  title,
  author,
  onEdit,
  editor,
  editorKind,
  editingId,
  editSequence,
  onResumeEdit,
}: {
  tools: ReaderWorkspace;
  chapter: string;
  title: string;
  author?: string | null;
  onEdit(record: ReadingRecord): void;
  editor?: ReactNode;
  editorKind: RecordEditorKind;
  editingId: string | null;
  editSequence: number;
  onResumeEdit(): void;
}) {
  const active =
    t.panel === "bookmarks" || t.panel === "notes" || t.panel === "search";
  const [lastPanel, setLastPanel] = useState("notes");
  useEffect(() => {
    if (active && t.panel) setLastPanel(t.panel);
  }, [t.panel, active]);
  const panel = active ? t.panel : lastPanel;
  const [category, setCategory] = useState<Category>("marks");
  const [onlyNotes, setOnlyNotes] = useState(false);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const positions = useRef(new Map<string, number>());
  const scrollKey = `${panel}:${category}:${onlyNotes}`;
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    element.scrollTop = positions.current.get(scrollKey) ?? 0;
    return () => {
      positions.current.set(scrollKey, element.scrollTop);
    };
  }, [scrollKey]);
  useEffect(() => {
    if (t.panel === "search") input.current?.focus({ preventScroll: true });
  }, [t.panel]);
  const annotations = useMemo(() => groupAnnotations(t.records), [t.records]);
  useEffect(() => {
    if (t.focusedRecord) {
      setCategory("marks");
      setOnlyNotes(false);
      setFilter("");
    }
  }, [t.focusedRecord]);
  useEffect(() => {
    if (
      !active ||
      panel !== "notes" ||
      category !== "marks" ||
      filter ||
      !t.focusedRecord
    )
      return;
    const group = annotations.find(
      (item) =>
        item.record.id === t.focusedRecord!.id ||
        item.previous.some((previous) => previous.id === t.focusedRecord!.id),
    );
    const element = group
      ? document.getElementById(`reading-record-${group.record.id}`)
      : null;
    element?.scrollIntoView({ block: "nearest" });
    element?.focus({ preventScroll: true });
  }, [active, panel, category, filter, t.focusedRecord, annotations]);
  useEffect(() => {
    if (editSequence) {
      setCategory(editorKind === "quote" ? "quotes" : "marks");
      setOnlyNotes(false);
      setFilter("");
    }
  }, [editSequence]);
  useEffect(() => setConfirmDelete(null), [panel, category, filter, active]);
  useEffect(() => {
    if (confirmDelete)
      document
        .getElementById(`reading-record-confirm-${confirmDelete}`)
        ?.focus({ preventScroll: true });
  }, [confirmDelete]);
  const editorVisible =
    Boolean(editor) &&
    ((panel === "notes" &&
      category === (editorKind === "quote" ? "quotes" : "marks") &&
      editorKind !== "bookmark") ||
      (panel === "bookmarks" && editorKind === "bookmark"));
  useLayoutEffect(() => {
    if (editorVisible)
      list.current
        ?.querySelector<HTMLElement>(".reader-inline-editor")
        ?.scrollIntoView({ block: "nearest" });
  }, [editorVisible, editSequence]);
  const quoteRecords = t.records.filter((record) => record.kind === "quote");
  const noteGroups = annotations.filter((group) => group.record.note.trim());
  const source =
    panel === "bookmarks"
      ? t.records
          .filter((record) => record.kind === "bookmark")
          .map((record) => ({ record, previous: [] as ReadingRecord[] }))
      : category === "quotes"
        ? quoteRecords.map((record) => ({
            record,
            previous: [] as ReadingRecord[],
          }))
        : onlyNotes
          ? noteGroups
          : annotations;
  const visible = source.filter(({ record, previous }) =>
    `${record.text} ${record.note} ${previous.map((item) => item.note).join(" ")}`
      .toLocaleLowerCase()
      .includes(filter.toLocaleLowerCase()),
  );
  const exported = recordsForExport(visible);
  const copy = (text: string, id: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(id);
        setTimeout(
          () => setCopied((current) => (current === id ? null : current)),
          1800,
        );
      })
      .catch(() => setCopied("error"));
  };
  const toggleExpanded = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const collect = (record: ReadingRecord) =>
    t.saveSelection("quote", "", record.color, {
      text: record.text,
      location: record.location!,
      endLocation: record.endLocation ?? undefined,
      rect: { x: 0, y: 0, width: 0, height: 0 },
    });
  const label =
    panel === "search"
      ? "书内搜索"
      : panel === "bookmarks"
        ? "书签"
        : "笔记与摘录";
  return (
    <aside
      className="reader-panel reader-panel--chapters reader-record-panel"
      data-open={active}
      data-editing={editorVisible}
      aria-label={label}
      aria-hidden={!active}
      inert={!active}
    >
      {panel === "notes" && (
        <div
          className="reader-record-categories"
          role="tablist"
          aria-label="批注分类"
        >
          {(
            [
              ["marks", "批注", annotations.length],
              ["quotes", "收藏", quoteRecords.length],
            ] as const
          ).map(([key, name, count]) => (
            <button
              type="button"
              role="tab"
              key={key}
              aria-selected={category === key}
              onClick={() => setCategory(key)}
            >
              {name}
              <small>{count}</small>
            </button>
          ))}
        </div>
      )}
      <div className="reader-record-controls">
        {panel === "search" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void t.search(query);
            }}
          >
            <label className="reader-sr-only" htmlFor="reader-search">
              搜索本书正文
            </label>
            <input
              id="reader-search"
              ref={input}
              aria-label="搜索本书正文"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                t.cancelSearch();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" || event.code === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  t.setPanel(null);
                  t.cancelSearch();
                }
              }}
              maxLength={200}
              placeholder="在正文中查找…"
            />
            <button type="submit" disabled={!query.trim()}>
              查找
            </button>
          </form>
        ) : (
          <>
            <input
              aria-label="筛选阅读记录"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={
                panel === "bookmarks" ? "查找书签…" : "查找原文或我的想法…"
              }
            />
            {panel === "bookmarks" ? (
              <button
                className="reader-add-bookmark"
                type="button"
                disabled={t.busy}
                onClick={() => void t.addBookmark(chapter)}
              >
                <BookmarkSimple size={17} />
                留住当前位置
              </button>
            ) : (
              <div className="reader-record-summary">
                <span>
                  {category === "marks" ? (
                    <label className="reader-notes-filter">
                      <input
                        type="checkbox"
                        checked={onlyNotes}
                        onChange={(event) => setOnlyNotes(event.target.checked)}
                      />
                      只看有想法的批注 <small>{noteGroups.length}</small>
                    </label>
                  ) : (
                    "值得再次回味的句子"
                  )}
                </span>
                <ReaderSelect
                  label="导出与复制阅读记录"
                  action
                  value=""
                  placeholder="导出"
                  options={[
                    {
                      value: "export",
                      label: "导出当前分类",
                      disabled: !visible.length,
                    },
                    {
                      value: "copy",
                      label: "复制当前分类",
                      disabled: !visible.length,
                    },
                  ]}
                  onChange={(value) =>
                    value === "export"
                      ? exportNotes(exported, title, author)
                      : copy(
                          formatRecordsMarkdown(exported, title, author),
                          "all",
                        )
                  }
                />
              </div>
            )}
          </>
        )}
      </div>
      {editor && !editorVisible && (
        <button
          type="button"
          className="reader-resume-editor"
          onClick={onResumeEdit}
        >
          继续编辑
          {editorKind === "quote"
            ? "收藏"
            : editorKind === "bookmark"
              ? "书签"
              : "想法"}
        </button>
      )}
      <div ref={list} tabIndex={-1} className="reader-record-list">
        {editorVisible && editor}
        {panel === "search" ? (
          <>
            {t.searching && <p role="status">正在查找…</p>}
            {!t.searching && t.searched && (
              <p className="reader-record-meta">
                {t.results.length >= 200
                  ? "显示前 200 处，请缩小关键词范围"
                  : `找到 ${t.results.length} 处`}
              </p>
            )}
            {!t.searching && !t.searched && (
              <p className="reader-record-empty">
                输入关键词，查找这本书中的文字。
              </p>
            )}
            {!t.searching && t.searched && !t.results.length && (
              <p className="reader-record-empty">
                没有找到匹配内容，可以换个关键词。
              </p>
            )}
            {t.results.map((result) => (
              <button
                type="button"
                className="reader-search-result"
                key={result.id}
                onClick={() => t.jump(result.location)}
              >
                {result.text}
              </button>
            ))}
          </>
        ) : (
          <>
            {!visible.length && !editorVisible && (
              <p className="reader-record-empty">
                {filter
                  ? "没有匹配的记录。"
                  : panel === "bookmarks"
                    ? "为章节或当前位置留一枚书签。"
                    : onlyNotes
                      ? "选中一句原文，写下自己的想法。"
                      : category === "quotes"
                        ? "在选文菜单中收藏语句。收藏独立保存到语句库，可用于回顾与首页展示。"
                        : "选中文字并高亮，重点会留在正文中。之后可继续添加想法。"}
              </p>
            )}
            {visible
              .filter(({ record }) => !editorVisible || record.id !== editingId)
              .map(({ record, previous }) => {
                const quote = record.kind === "quote";
                const bookmark = record.kind === "bookmark";
                const hasNote = Boolean(record.note.trim()) && !bookmark;
                const isExpanded = expanded.has(record.id);
                const anchorKey = recordAnchorKey(record);
                const collected =
                  anchorKey !== null &&
                  quoteRecords.some(
                    (item) => recordAnchorKey(item) === anchorKey,
                  );
                return (
                  <article
                    className="reader-record"
                    tabIndex={-1}
                    id={`reading-record-${record.id}`}
                    key={record.id}
                    data-color={record.color}
                    data-kind={record.kind}
                  >
                    <div className="reader-record-meta">
                      <span>
                        {bookmark ? (
                          "书签"
                        ) : quote ? (
                          <>
                            <Quotes size={13} />
                            收藏语句
                          </>
                        ) : hasNote ? (
                          "我的想法"
                        ) : (
                          "高亮标记"
                        )}
                      </span>
                      <time>
                        {new Date(record.updatedAt).toLocaleDateString()}
                      </time>
                    </div>
                    {hasNote && (
                      <p
                        className="reader-record-note"
                        data-expanded={isExpanded}
                      >
                        {record.note}
                      </p>
                    )}
                    <button
                      type="button"
                      className="reader-record-source"
                      disabled={!record.location}
                      onClick={() => record.location && t.jump(record.location)}
                      title="回到原文"
                    >
                      <span
                        className="reader-record-excerpt"
                        data-expanded={isExpanded}
                      >
                        {bookmark ? record.note || "未命名书签" : record.text}
                      </span>
                    </button>
                    {(record.text.length > 100 ||
                      record.note.length > 180 ||
                      record.text.split("\n").length > 2) && (
                      <button
                        className="reader-record-expand"
                        type="button"
                        onClick={() => toggleExpanded(record.id)}
                      >
                        {isExpanded ? "收起全文" : "展开全文"}
                      </button>
                    )}
                    {previous.length > 0 && (
                      <details className="reader-legacy-notes">
                        <summary>同一原文的旧批注 · {previous.length}</summary>
                        {previous.map((item) => (
                          <div key={item.id}>
                            <p>{item.note || "高亮标记"}</p>
                            <button type="button" onClick={() => onEdit(item)}>
                              编辑旧批注
                            </button>
                          </div>
                        ))}
                      </details>
                    )}
                    {confirmDelete !== record.id && (
                      <div className="reader-record-actions">
                        {bookmark ? (
                          <button
                            type="button"
                            disabled={t.busy}
                            onClick={() => onEdit(record)}
                          >
                            重命名
                          </button>
                        ) : quote ? (
                          <>
                            <button
                              type="button"
                              onClick={() => copy(record.text, record.id)}
                            >
                              <Copy size={14} />
                              {copied === record.id ? "已复制" : "复制语句"}
                            </button>
                            <button
                              type="button"
                              disabled={t.busy}
                              onClick={() => onEdit(record)}
                            >
                              整理收藏
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={t.busy}
                              onClick={() => onEdit(record)}
                            >
                              {hasNote ? "编辑想法" : "添加想法"}
                            </button>
                            <ReaderSelect
                              action
                              label="标记颜色"
                              value={record.color}
                              placeholder="颜色"
                              disabled={t.busy}
                              options={[
                                { value: "cyan", label: "冰蓝" },
                                { value: "yellow", label: "浅金" },
                                { value: "pink", label: "樱粉" },
                              ]}
                              onChange={(value) =>
                                void t.update(record, {
                                  color: value as ReadingRecord["color"],
                                })
                              }
                            />
                            <button
                              type="button"
                              disabled={t.busy || collected || !record.location}
                              onClick={() => void collect(record)}
                            >
                              {collected ? "已收藏" : "收藏语句"}
                            </button>
                          </>
                        )}
                        <ReaderSelect
                          action
                          disabled={t.busy}
                          label={`更多${bookmark ? "书签" : quote ? "收藏" : "批注"}操作`}
                          value=""
                          placeholder="···"
                          options={[
                            ...(!bookmark
                              ? [{ value: "copy", label: "复制原文与想法" }]
                              : []),
                            ...(quote
                              ? [
                                  {
                                    value: "home",
                                    label: record.enabled
                                      ? "退出首页轮换"
                                      : "加入首页轮换",
                                    disabled:
                                      !record.enabled &&
                                      record.text.length > 220 &&
                                      !record.excerpt,
                                  },
                                ]
                              : []),
                            {
                              tone: "danger",
                              value: "delete",
                              label: bookmark
                                ? "删除书签"
                                : quote
                                  ? "移除收藏"
                                  : "删除批注",
                            },
                          ]}
                          onChange={(value) => {
                            if (value === "copy")
                              copy(
                                record.note
                                  ? `${record.text}\n\n${record.note}`
                                  : record.text,
                                record.id,
                              );
                            else if (value === "home")
                              void t.update(record, {
                                enabled: !record.enabled,
                              });
                            else setConfirmDelete(record.id);
                          }}
                        />
                      </div>
                    )}
                    {quote && (
                      <span className="reader-record-home-state">
                        {record.enabled
                          ? "参与首页轮换"
                          : "仅收藏，不在首页展示"}
                      </span>
                    )}
                    {confirmDelete === record.id && (
                      <div
                        className="reader-record-delete"
                        role="alert"
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            setConfirmDelete(null);
                          }
                        }}
                      >
                        <span>
                          {quote
                            ? "移除此收藏？原文批注仍会保留。"
                            : previous.length
                              ? "删除这组批注及旧记录？"
                              : "删除这条批注？"}
                        </span>
                        <button
                          type="button"
                          id={`reading-record-confirm-${record.id}`}
                          disabled={t.busy}
                          onClick={() =>
                            void t
                              .remove(record.id, previous.length > 0)
                              .then((ok) => {
                                if (ok) {
                                  setConfirmDelete(null);
                                  requestAnimationFrame(() =>
                                    list.current?.focus({
                                      preventScroll: true,
                                    }),
                                  );
                                }
                              })
                          }
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          disabled={t.busy}
                          onClick={() => {
                            setConfirmDelete(null);
                            requestAnimationFrame(() =>
                              document
                                .getElementById(`reading-record-${record.id}`)
                                ?.querySelector<HTMLButtonElement>(
                                  '[aria-label^="更多"]',
                                )
                                ?.focus({ preventScroll: true }),
                            );
                          }}
                        >
                          保留
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            {copied === "error" && <p role="status">复制失败，请重试。</p>}
          </>
        )}
      </div>
    </aside>
  );
}
