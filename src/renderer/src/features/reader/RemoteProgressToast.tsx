import { useEffect, useState } from "react";
import type { ReaderApi, ReadingLocationV1 } from "../../../../shared/contracts.js";
import type { RemoteProgress } from "../../../../shared/sync.js";

export function RemoteProgressToast({ sync, bookId, active, sourceRevision, getLocation, jump }: {
  sync: ReaderApi["sync"]; bookId: string; active: boolean; sourceRevision: string;
  getLocation: () => ReadingLocationV1 | null;
  jump: (location: ReadingLocationV1) => void;
}) {
  const [target, setTarget] = useState<RemoteProgress | null>(null);
  useEffect(() => {
    if (!sync || !active) { setTarget(null); return; }
    const unsubscribe = sync.onProgress(event => {
      const total = event.location.progression.total;
      const current = getLocation()?.progression.total ?? 0;
      if (event.bookId === bookId && event.location.sourceRevision === sourceRevision && total !== undefined && total > current) {
        setTarget(event);
      }
    });
    void sync.setActiveBook(bookId).catch(() => {});
    return () => {
      unsubscribe();
      void sync.setActiveBook(null).catch(() => {});
    };
  }, [sync, bookId, active, sourceRevision, getLocation]);
  if (!active || !target) return null;
  const total = Math.round((target.location.progression.total ?? 0) * 100);
  return <div className="reader-action-toast reader-sync-toast">
    <span role="status">另一设备已读至 {total}%</span>
    <button className="button" type="button" onClick={() => { setTarget(null); jump(target.location); }}>跳转</button>
    <button className="button" type="button" onClick={() => setTarget(null)}>忽略</button>
  </div>;
}
