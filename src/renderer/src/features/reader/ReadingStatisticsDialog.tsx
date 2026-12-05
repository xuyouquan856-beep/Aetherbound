import { useEffect, useRef, useState } from "react";
import type { ReaderExtrasApi, ReadingStatistics } from "../../../../shared/reader-extras.js";

export function ReadingStatisticsDialog({ api, bookId, onClose }: { api: ReaderExtrasApi; bookId: string; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [stats, setStats] = useState<ReadingStatistics | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  useEffect(() => { let live = true; setError(false); api.statistics(bookId).then(value => { if (live) setStats(value); }).catch(() => { if (live) setError(true); }); return () => { live = false; }; }, [api, bookId, attempt]);
  const minutes = (seconds: number) => `${Math.floor(seconds / 60)} 分钟`;
  return <dialog ref={dialog} className="reader-note-dialog" aria-label="阅读统计" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <header><h2>阅读统计</h2><button type="button" onClick={onClose}>返回阅读</button></header>
    {error ? <p role="alert">统计加载失败。<button type="button" onClick={() => setAttempt(value => value + 1)}>重试</button></p> : !stats ? <p role="status">正在加载…</p> : <>
      <p>累计阅读 {minutes(stats.totalSeconds)} · 本书 {minutes(stats.bookSeconds)}</p>
      <p className="reader-record-note">统计从本版本开始记录，仅计算前台阅读时间，连续 3 分钟无操作后暂停。活动时长约每 30 秒保存。</p>
      <table><thead><tr><th>日期</th><th>阅读时长</th></tr></thead><tbody>{stats.days.map(day => <tr key={day.date}><td>{day.date}</td><td>{minutes(day.seconds)}</td></tr>)}</tbody></table>
      {!stats.days.length && <p>开始阅读后，这里会记录每天的时长。</p>}
    </>}
  </dialog>;
}
