import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReadingRecord } from "../../../../shared/reading-records.js";

type Props = {
  query: string;
  find(query: string): Promise<ReadingRecord[]>;
  onClose(): void;
  onJump?: (record: ReadingRecord) => boolean;
  canJump(record: ReadingRecord): boolean;
};

const kindLabels = { note: "笔记", highlight: "划线", quote: "摘录", bookmark: "书签" };

export function RelatedReadingDialog({ query, find, onClose, onJump, canJump }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [records, setRecords] = useState<ReadingRecord[] | null>(null);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal?.();
    return () => element?.close?.();
  }, []);

  useEffect(() => {
    let current = true;
    find(query).then(found => {
      if (current) setRecords(found);
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [find, query, attempt]);

  return (
    <dialog ref={dialog} className="reader-note-dialog reader-related-dialog" aria-labelledby="reader-related-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => { event.stopPropagation(); }}>
      <header>
        <h2 id="reader-related-title">相关批注</h2>
        <button type="button" onClick={onClose}>返回阅读</button>
      </header>
      <p className="reader-record-note">选文「{query}」 · 本书与同珍藏的书</p>
      {failed ? <div role="alert">暂时无法查阅批注。<button type="button" onClick={() => {
        setFailed(false);
        setAttempt(previous => previous + 1);
      }}>重新查阅</button></div> : !records ? <p role="status">正在查阅…</p>
        : records.length === 0 ? <p role="status">这里还没有包含这段文字的批注。</p>
          : <div className="reader-related-results">
            {records.map(record => (
              <article key={record.id} className="reader-record" data-color={record.color}>
                <div className="reader-record-meta"><span>{record.bookTitle}</span><span>{kindLabels[record.kind]}</span></div>
                <blockquote>{record.text}</blockquote>
                {record.note && <p className="reader-record-note">{record.note}</p>}
                {onJump && canJump(record) && <button type="button" onClick={() => { if (onJump(record)) onClose(); }}>跳到本书原文</button>}
              </article>
            ))}
          </div>}
    </dialog>
  );
}
