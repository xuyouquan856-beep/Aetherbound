import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ReadingAppearance } from "../../../../shared/contracts.js";
import { appearanceWithPaint } from "../../../../shared/reading-appearance-change.js";

export function useDeferredAppearance(
  value: ReadingAppearance,
  onCommit: (value: ReadingAppearance) => Promise<void> | void,
  delay = 100,
) {
  const [draft, setDraft] = useState(value);
  const [layout, setLayout] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<ReadingAppearance | null>(null);
  const commitRef = useRef(onCommit);
  const draftRef = useRef(value);
  const transitionRef = useRef<ViewTransition | null>(null);
  commitRef.current = onCommit;

  useEffect(() => {
    if (!timer.current && !latest.current) {
      draftRef.current = value;
      setDraft(value);
      setLayout(value);
    }
  }, [value]);

  const commit = useCallback((next: ReadingAppearance) => {
    setLayout(next);
    void Promise.resolve(commitRef.current(next)).catch(() => undefined);
  }, []);

  const update = useCallback((next: ReadingAppearance) => {
    const themeChanged = draftRef.current.theme !== next.theme;
    draftRef.current = next;
    const paint = () => { setDraft(next); setLayout(current => appearanceWithPaint(current, next)); };
    if (themeChanged && document.startViewTransition && !document.querySelector("[data-reduced-motion]")
        && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      transitionRef.current?.skipTransition();
      transitionRef.current = document.startViewTransition(() => { if (draftRef.current === next) flushSync(paint); });
      void transitionRef.current.finished.catch(() => undefined);
    } else paint();
    latest.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const pending = latest.current;
      latest.current = null;
      if (pending) commit(pending);
    }, delay);
  }, [commit, delay]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const pending = latest.current;
    latest.current = null;
    if (!pending) return;
    setLayout(pending);
    await commitRef.current(pending);
  }, []);

  useEffect(() => () => {
    transitionRef.current?.skipTransition();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const pending = latest.current;
    latest.current = null;
    if (pending) void Promise.resolve(commitRef.current(pending)).catch(() => undefined);
  }, []);

  return { draft, layout, update, flush };
}
