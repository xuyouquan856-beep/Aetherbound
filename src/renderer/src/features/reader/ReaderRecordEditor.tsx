import { useEffect, useRef, useState } from "react";
import { Check, House, Quotes, X } from "@phosphor-icons/react";
import { parseRecordTagsInput, ReadingRecordColorSchema, RecordPalette, type ReadingRecord } from "../../../../shared/reading-records.js";

export type RecordEditorKind = "annotation" | "quote" | "bookmark";
export type RecordEditorValues = {
  note: string;
  color: ReadingRecord["color"];
  excerpt: string;
  enabled: boolean;
  tagInput?: string;
};

export function ReaderRecordEditor({
  kind,
  text,
  values,
  onChange,
  onSave,
  onCancel,
  busy,
  error,
  discardPending,
  onKeep,
  onDiscard,
  canSave = true,
}: {
  kind: RecordEditorKind;
  text: string;
  values: RecordEditorValues;
  onChange(next: RecordEditorValues): void;
  onSave(): void;
  onCancel(): void;
  busy: boolean;
  error: string | null;
  discardPending: boolean;
  onKeep(): void;
  onDiscard(): void;
  canSave?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [remarksOpen, setRemarksOpen] = useState(Boolean(values.note));
  const [sourceOpen, setSourceOpen] = useState(false);
  const label =
    kind === "quote" ? "整理收藏" : kind === "bookmark" ? "书签名称" : "写想法";
  useEffect(() => {
    form.current
      ?.querySelector<HTMLElement>(
        kind === "quote"
          ? '[data-display-choice="true"][aria-pressed="true"]'
          : "textarea,input",
      )
      ?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (discardPending)
      form.current
        ?.querySelector<HTMLButtonElement>("[data-keep-editing]")
        ?.focus({ preventScroll: true });
  }, [discardPending]);
  const update = (next: Partial<RecordEditorValues>) =>
    onChange({ ...values, ...next });
  const longQuote = text.length > 220;
  const validTags = parseRecordTagsInput(values.tagInput ?? "").success;
  const invalid =
    !canSave ||
    !validTags ||
    (kind === "bookmark" && !values.note.trim()) ||
    (kind === "quote" && values.enabled && longQuote && !values.excerpt.trim());
  return (
    <form
      ref={form}
      className={`reader-inline-editor reader-inline-editor--${kind}`}
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && !invalid) onSave();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          if (!busy) onCancel();
        }
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          if (!busy && !invalid) onSave();
        }
      }}
    >
      <header>
        <div>
          <strong>{label}</strong>
          <span>
            {kind === "quote"
              ? "原文独立收藏，可用于首页轮换"
              : kind === "bookmark"
                ? "为这处阅读位置取个名字"
                : "把此刻的理解留在原文旁"}
          </span>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="收起编辑"
          disabled={busy}
          onClick={onCancel}
        >
          <X size={17} />
        </button>
      </header>
      {kind !== "bookmark" && (
        <div className="reader-editor-reference">
          {kind === "quote" && <Quotes size={20} aria-hidden="true" />}
          <blockquote data-expanded={sourceOpen}>{text}</blockquote>
          {(text.length > 140 || text.split("\n").length > 3) && (
            <button
              type="button"
              onClick={() => setSourceOpen((value) => !value)}
            >
              {sourceOpen ? "收起引文" : "展开引文"}
            </button>
          )}
        </div>
      )}
      <fieldset disabled={busy} className="reader-editor-fields">
        {kind === "bookmark" ? (
          <label>
            名称
            <input
              maxLength={300}
              value={values.note}
              onChange={(event) => update({ note: event.target.value })}
            />
          </label>
        ) : kind === "annotation" ? (
          <>
            <label>
              <span className="reader-sr-only">我的想法</span>
              <textarea
                rows={5}
                maxLength={10000}
                value={values.note}
                placeholder="你的理解、疑问，或想回看的线索…"
                onChange={(event) => update({ note: event.target.value })}
              />
            </label>
            <div
              className="reader-inline-colors"
              role="group"
              aria-label="标记颜色"
            >
              <span>标记</span>
              {ReadingRecordColorSchema.options.map((color) => (
                <button
                  key={color}
                  type="button"
                  data-color={color}
                  aria-label={`${RecordPalette[color].label}标记`}
                  aria-pressed={values.color === color}
                  onClick={() => update({ color })}
                >
                  <span />
                  {values.color === color && <Check size={13} />}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div
              className="reader-quote-display"
              role="group"
              aria-label="收藏用途"
            >
              {[false, true].map((enabled) => (
                <button
                  key={String(enabled)}
                  type="button"
                  aria-label={enabled ? "首页展示" : "仅收藏"}
                  data-display-choice="true"
                  aria-pressed={values.enabled === enabled}
                  onClick={() => update({ enabled })}
                >
                  {enabled ? <House size={21} /> : <Quotes size={21} />}
                  <strong>{enabled ? "首页展示" : "仅收藏"}</strong>
                  <span>{enabled ? "在书房轮换回顾" : "留在语句库"}</span>
                </button>
              ))}
            </div>
            {values.enabled && (
              <section
                className="reader-quote-preview"
                aria-label="首页语句预览"
              >
                <span>首页将显示</span>
                <blockquote>
                  {values.excerpt.trim() ||
                    (!longQuote ? text : "填写一段想在首页回顾的节选")}
                </blockquote>
                {(longQuote || values.excerpt) && (
                  <label>
                    首页展示节选
                    <textarea
                      aria-label="首页展示节选"
                      rows={3}
                      maxLength={220}
                      value={values.excerpt}
                      placeholder="从原文中摘取一段，最多 220 字"
                      onChange={(event) =>
                        update({ excerpt: event.target.value })
                      }
                    />
                    <small>{values.excerpt.length} / 220</small>
                  </label>
                )}
                {longQuote && !values.excerpt.trim() && (
                  <p className="reader-editor-validation" role="status">
                    原文较长，请补充首页节选，或选择仅收藏。
                  </p>
                )}
              </section>
            )}
            <details
              className="reader-quote-remarks"
              open={remarksOpen}
              onToggle={(event) => setRemarksOpen(event.currentTarget.open)}
            >
              <summary>{values.note ? "收藏备注" : "添加收藏备注"}</summary>
              <label>
                收藏备注
                <textarea
                  rows={3}
                  maxLength={10000}
                  value={values.note}
                  onChange={(event) => update({ note: event.target.value })}
                  placeholder="给以后重读时留一点提示…"
                />
              </label>
            </details>
          </>
        )}
        {kind !== "bookmark" && <label>
          标签（用逗号分隔）
          <input maxLength={1200} value={values.tagInput ?? ""} aria-invalid={!validTags}
            onChange={event => update({ tagInput: event.target.value })} />
          {!validTags && <small>最多 24 个标签，每个最多 48 字符。</small>}
        </label>}
      </fieldset>
      {error && (
        <p className="reader-editor-validation" role="alert">
          {error}
        </p>
      )}
      {discardPending ? (
        <div className="reader-editor-discard" role="alert">
          <p>还有未保存的修改。</p>
          <div>
            <button
              type="button"
              disabled={busy}
              data-keep-editing
              onClick={() => {
                onKeep();
                requestAnimationFrame(() =>
                  form.current
                    ?.querySelector<HTMLElement>("textarea,input")
                    ?.focus({ preventScroll: true }),
                );
              }}
            >
              继续编辑
            </button>
            <button type="button" disabled={busy} onClick={onDiscard}>
              放弃修改
            </button>
            <button type="button" disabled={busy || invalid} onClick={onSave}>
              保存并继续
            </button>
          </div>
        </div>
      ) : (
        <footer>
          <span>Ctrl + Enter 保存</span>
          <button type="button" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button type="submit" disabled={busy || invalid}>
            {busy ? "保存中…" : "保存"}
          </button>
        </footer>
      )}
    </form>
  );
}
