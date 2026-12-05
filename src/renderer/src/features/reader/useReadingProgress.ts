import { useCallback, useEffect, useRef } from "react";
import type { ReaderApi, ReadingLocationV1 } from "../../../../shared/contracts.js";

export function useReadingProgress(api: ReaderApi, bookId: string, sessionId: string) {
  const latest = useRef<ReadingLocationV1 | null>(null);
  const lastSaved = useRef<ReadingLocationV1 | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const closed = useRef(false);
  const closing = useRef<Promise<void> | null>(null);
  const lifecycle = useRef(0);
  const retryAvailable = useRef(true);

  const saveLatest = useCallback((): Promise<void> => {
    if (!latest.current || closed.current || latest.current === lastSaved.current) return Promise.resolve();
    if (saving.current) return saving.current;
    const request = (async () => {
      while (!closed.current && latest.current && latest.current !== lastSaved.current) {
        const location = latest.current;
        await api.reader.saveProgress(bookId, sessionId, location);
        lastSaved.current = location;
      }
    })()
      .catch((error) => {
        if (!closed.current && !timer.current && retryAvailable.current) {
          retryAvailable.current = false;
          timer.current = setTimeout(() => {
            timer.current = null;
            void saveLatest().catch(() => undefined);
          }, 2_000);
        }
        throw error;
      })
      .finally(() => {
        if (saving.current === request) saving.current = null;
      });
    saving.current = request;
    return request;
  }, [api, bookId, sessionId]);

  const queue = useCallback((location: ReadingLocationV1) => {
    if (latest.current !== location) retryAvailable.current = true;
    latest.current = location;
    if (timer.current || closed.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void saveLatest().catch(() => undefined);
    }, 700);
  }, [saveLatest]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    await saveLatest();
  }, [saveLatest]);

  const close = useCallback(async () => {
    if (closing.current) return closing.current;
    if (closed.current) return;
    closed.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const request = (async () => {
      await saving.current?.catch(() => undefined);
      await api.reader.closeSession(bookId, sessionId, latest.current);
    })().catch(error => {
      closed.current = false;
      throw error;
    }).finally(() => { closing.current = null; });
    closing.current = request;
    return request;
  }, [api, bookId, sessionId]);

  useEffect(() => {
    const version = ++lifecycle.current;
    const unsubscribe = api.reader.onPrepareToClose?.(close);
    return () => {
      unsubscribe?.();
      queueMicrotask(() => {
        if (lifecycle.current === version) void close().catch(() => undefined);
      });
    };
  }, [api, close]);

  return { queue, flush, close };
}
