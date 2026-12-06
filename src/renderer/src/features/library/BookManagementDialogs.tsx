import { useEffect, useMemo, useState } from "react";
import type { BookSummary, LibraryBatchTagsRequest, LibraryDuplicateGroup, LibraryMergeDuplicatesRequest } from "../../../../shared/contracts.js";
import { parseTagsInput } from "../../../../shared/tags.js";
import { LibraryDialog } from "../shell/LibraryDialog.js";
import { parsePublicReaderError, sanitizePublicReaderText } from "../../errors/public-error.js";

export function DuplicateBooksDialog({ books, onList, onMerge, onClose }: {
  books: BookSummary[];
  onList(): Promise<LibraryDuplicateGroup[]>;
  onMerge(request: LibraryMergeDuplicatesRequest): Promise<void>;
  onClose(): void;
}) {
  const [groups, setGroups] = useState<LibraryDuplicateGroup[]>([]);
  const [keepers, setKeepers] = useState<Record<string, string>>({});
  const [scanning, setScanning] = useState(true);
  const [merging, setMerging] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const bookById = useMemo(() => new Map(books.map(book => [book.id, book])), [books]);

  useEffect(() => {
    let active = true;
    setScanning(true);
    setError("");
    void onList().then(result => {
      if (active) setGroups(result);
    }).catch(() => {
      if (active) setError("无法检查重复书目，请重试。");
    }).finally(() => {
      if (active) setScanning(false);
    });
    return () => { active = false; };
  }, [onList, revision]);

  async function merge(group: LibraryDuplicateGroup, keepBookId: string) {
    const key = group.bookIds[0]!;
    setMerging(key);
    setError("");
    try {
      await onMerge({ keepBookId, duplicateBookIds: group.bookIds.filter(id => id !== keepBookId) });
      setGroups(current => current.filter(candidate => candidate !== group));
    } catch (reason) {
      const { message } = parsePublicReaderError(reason);
      setError(sanitizePublicReaderText(message));
    } finally { setMerging(null); }
  }

  return <LibraryDialog className="collection-dialog" labelledBy="duplicate-books-title" onDismiss={onClose} dismissible={!merging}>
    <header className="collection-dialog__header">
      <h2 id="duplicate-books-title">重复书目</h2>
      <button className="button" type="button" onClick={onClose} disabled={Boolean(merging)}>关闭</button>
    </header>
    <div className="collection-dialog__body">
      {groups.length > 0 && <p>合并会保留阅读记录和源文件，书架上只显示选中的书目。</p>}
      {scanning ? <p role="status">正在核对书籍内容…</p> : !groups.length && !error ? <p role="status">未找到内容完全相同的书目。</p> : null}
      {error && <p className="collection-dialog__error" role="alert">{error} <button type="button" onClick={() => setRevision(current => current + 1)}>重新检查</button></p>}
      {!scanning && groups.map(group => {
        const key = group.bookIds[0]!;
        const chosen = group.bookIds.find(id => id === keepers[key]) ?? key;
        return <fieldset className="collection-dialog__list" key={key} disabled={Boolean(merging)}>
          <legend>选择保留的书目</legend>
          {group.bookIds.map(id => {
            const book = bookById.get(id);
            return <label className="collection-choice" key={id}>
              <input type="radio" name={`duplicate-${key}`} checked={id === chosen}
                onChange={() => setKeepers(current => ({ ...current, [key]: id }))} />
              <span><strong>{book?.title ?? id}</strong>
                {book && <small>{book.format.toUpperCase()} · {book.author || "未知作者"} · 阅读进度 {Math.round(book.progress * 100)}%</small>}</span>
            </label>;
          })}
          <button className="button" type="button" onClick={() => void merge(group, chosen)}>{merging === key ? "正在合并…" : "合并书目"}</button>
        </fieldset>;
      })}
    </div>
  </LibraryDialog>;
}

export function BookTagsDialog({ bookIds, onApply, onClose }: {
  bookIds: string[];
  onApply(request: LibraryBatchTagsRequest): Promise<void>;
  onClose(): void;
}) {
  const [value, setValue] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const parsed = parseTagsInput(value);
  const disabled = working || !parsed.success || !parsed.data.length;

  async function apply(operation: LibraryBatchTagsRequest["operation"]) {
    if (!parsed.success || disabled) return;
    setWorking(true);
    setError("");
    try {
      await onApply({ bookIds, tags: parsed.data, operation });
      onClose();
    } catch {
      setError("标签更新未全部完成。可以检查当前标签后重试。");
    } finally { setWorking(false); }
  }

  return <LibraryDialog className="collection-dialog" labelledBy="batch-book-tags-title" onDismiss={onClose} dismissible={!working}>
    <header className="collection-dialog__header"><h2 id="batch-book-tags-title">管理 {bookIds.length} 本书的标签</h2></header>
    <div className="collection-dialog__body">
      <label>标签（用逗号分隔） <input value={value} maxLength={1200} data-dialog-focus
        aria-invalid={!parsed.success} onChange={event => setValue(event.target.value)} disabled={working} /></label>
      {!parsed.success && <p>最多 24 个标签，每个最多 48 字符。</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="collection-dialog__actions">
      <button className="button" type="button" disabled={working} onClick={onClose}>取消</button>
      <button className="button" type="button" disabled={disabled} onClick={() => void apply("remove")}>移除标签</button>
      <button className="button button--primary" type="button" disabled={disabled} onClick={() => void apply("add")}>添加标签</button>
    </footer>
  </LibraryDialog>;
}
