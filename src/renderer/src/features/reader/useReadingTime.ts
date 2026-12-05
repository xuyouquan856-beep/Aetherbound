import { useEffect, useRef, useState } from "react";
import type { ReaderApi } from "../../../../shared/contracts.js";

export function useReadingTime(readerApi: ReaderApi, bookId: string, sessionId: string, active: boolean) {
  const api = readerApi.extras;
  const [seconds, setSeconds] = useState(0);
  const [characters, setCharacters] = useState<number | null>(null);
  const total = useRef(0);
  const lastSent = useRef(0);
  useEffect(() => { let live = true; api?.statistics(bookId).then(value => { if (live) setCharacters(value.characters); }).catch(() => undefined); return () => { live = false; }; }, [api, bookId]);
  useEffect(() => {
    if (!api || !active) return;
    let previous = performance.now();
    let lastActivity = Date.now();
    let live = true;
    const activity = () => { lastActivity = Date.now(); };
    let saving = Promise.resolve();
    const save = (): Promise<void> => {
      const elapsed = Math.floor(total.current);
      if (elapsed <= lastSent.current) return saving;
      lastSent.current = elapsed;
      saving = saving.catch(() => undefined).then(() => api.recordTime(bookId, sessionId, elapsed));
      return saving;
    };
    const tick = () => {
      const current = performance.now();
      if (document.visibilityState === "visible" && document.hasFocus() && Date.now() - lastActivity < 180_000) {
        total.current += Math.min(5, (current - previous) / 1000);
        if (live) setSeconds(Math.floor(total.current));
      }
      previous = current;
      if (total.current - lastSent.current >= 30) {
        void save().catch(() => undefined);
        void api.statistics(bookId).then(value => { if (live) setCharacters(value.characters); }).catch(() => undefined);
      }
    };
    const blur = () => { tick(); void save().catch(() => undefined); };
    const timer = setInterval(tick, 1000);
    const unsubscribe = readerApi.reader.onPrepareToClose?.(async () => { tick(); await save(); });
    for (const name of ["pointerdown", "keydown", "wheel"] as const) window.addEventListener(name, activity, true);
    window.addEventListener("reader-user-activity", activity);
    window.addEventListener("blur", blur); document.addEventListener("visibilitychange", blur);
    return () => {
      live = false; clearInterval(timer); tick(); void save().catch(() => undefined); unsubscribe?.();
      for (const name of ["pointerdown", "keydown", "wheel"] as const) window.removeEventListener(name, activity, true);
      window.removeEventListener("reader-user-activity", activity);
      window.removeEventListener("blur", blur); document.removeEventListener("visibilitychange", blur);
    };
  }, [api, readerApi, bookId, sessionId, active]);
  return { seconds, characters };
}
