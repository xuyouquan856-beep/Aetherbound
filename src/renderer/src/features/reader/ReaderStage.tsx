import { useEffect, useRef, type ReactNode, type TransitionEvent } from "react";
import type { ReaderPhase } from "./reader-lifecycle.js";

type Props = {
  phase: ReaderPhase | "library";
  library: ReactNode;
  reader: ReactNode;
  reducedMotion?: boolean;
  externalStartup?: boolean;
  warmPaper?: boolean;
  onPresented(): void;
};

export function ReaderStage({
  phase,
  library,
  reader,
  reducedMotion = false,
  externalStartup = false,
  warmPaper = false,
  onPresented,
}: Props) {
  const presentedRef = useRef(false);
  const callbackRef = useRef(onPresented);
  callbackRef.current = onPresented;
  const readerVisible = phase === "presenting" || phase === "active";

  useEffect(() => {
    if (phase !== "presenting") {
      presentedRef.current = false;
      return;
    }
    if (!reducedMotion && !document.documentElement.dataset.readerTransition
        && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const frame = requestAnimationFrame(() => {
      if (presentedRef.current) return;
      presentedRef.current = true;
      callbackRef.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [phase, reducedMotion]);

  function handleReaderTransitionEnd(event: TransitionEvent<HTMLDivElement>) {
    if (
      phase !== "presenting"
      || event.target !== event.currentTarget
      || event.propertyName !== "opacity"
      || presentedRef.current
    ) return;
    presentedRef.current = true;
    callbackRef.current();
  }

  return (
    <div className="reader-transition-stage" data-reader-phase={phase} data-external-startup={externalStartup || undefined} data-warm-paper={warmPaper || undefined}>
      <div
        className="reader-transition-layer reader-transition-layer--library"
        data-testid="reader-transition-library"
        aria-hidden={readerVisible || externalStartup}
        inert={readerVisible || externalStartup}
      >
        {library}
      </div>
      <div
        className="reader-transition-layer reader-transition-layer--reader"
        data-testid="reader-transition-reader"
        aria-hidden={!readerVisible}
        inert={!readerVisible}
        onTransitionEnd={handleReaderTransitionEnd}
      >
        {reader}
      </div>
    </div>
  );
}
