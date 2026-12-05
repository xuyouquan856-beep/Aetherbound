import { useCallback, useEffect, useRef, useState } from "react";

export function useAutoScroll(available: boolean, scroll: (pixels: number) => void, reason = "") {
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(40);
  const scrollRef = useRef(scroll); scrollRef.current = scroll;
  const pause = useCallback(() => setRunning(false), []);
  useEffect(() => { if (!available) pause(); }, [available, pause]);
  useEffect(() => {
    if (!running || !available) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && document.hasFocus()) scrollRef.current(speed / 2);
      else pause();
    }, 500);
    const interact = (event: Event) => {
      if ((event.target as Element | null)?.closest?.("[data-auto-scroll-controls]")) return;
      pause();
    };
    for (const name of ["pointerdown", "keydown", "wheel", "blur", "reader-user-activity"]) window.addEventListener(name, interact, true);
    document.addEventListener("visibilitychange", pause);
    return () => {
      clearInterval(timer);
      for (const name of ["pointerdown", "keydown", "wheel", "blur", "reader-user-activity"]) window.removeEventListener(name, interact, true);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [available, running, speed, pause]);
  return { available, reason, running, speed, pause, setSpeed, toggle: () => setRunning(value => !value) };
}
export type AutoScrollController = ReturnType<typeof useAutoScroll>;
