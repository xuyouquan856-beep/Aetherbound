type Props = {
  readingSeconds?: number;
  remainingMinutes?: number;
  chapter: string;
  progression?: number;
  onPrevious(): void;
  onNext(): void;
  onSeekProgression?(ratio: number): void;
  blocked?: boolean;
  historyHint?: string;
  stepWithPageTurns?: boolean;
};

export function ReaderHintLayer({
  readingSeconds,
  remainingMinutes,
  chapter,
  progression,
  onPrevious,
  onNext,
  onSeekProgression,
  blocked = false,
  historyHint,
  stepWithPageTurns = false,
}: Props) {
  const clampedProgression = typeof progression === "number"
    ? Math.max(0, Math.min(1, progression))
    : null;
  const progress = clampedProgression !== null
    ? `${Math.round(clampedProgression * 100)}%`
    : "计算中";
  const interactive = !blocked && Boolean(onSeekProgression);

  return (
    <div className="reader-hints" data-testid="reader-hints" aria-live="off">
      <div className="reader-hints__top">
        <span>{chapter}</span>
        <span>{progress}</span>
      </div>
      {historyHint && <span className="reader-history-hint">{historyHint}</span>}
      {readingSeconds !== undefined && <span className="reader-runtime-status">本次 {Math.floor(readingSeconds / 60)} 分钟{remainingMinutes !== undefined ? ` · 全书剩余约 ${remainingMinutes} 分钟（估算）` : ""}</span>}
      {clampedProgression !== null && (
        <div
          className="reader-hints__progress"
          data-interactive={interactive ? "true" : undefined}
          role={interactive ? "slider" : undefined}
          tabIndex={interactive ? 0 : undefined}
          aria-label={interactive ? "跳转阅读进度" : undefined}
          aria-valuemin={interactive ? 0 : undefined}
          aria-valuemax={interactive ? 100 : undefined}
          aria-valuenow={interactive ? Math.round(clampedProgression * 100) : undefined}
          aria-hidden={interactive ? undefined : true}
          onKeyDown={(event) => {
            if (!interactive || event.nativeEvent.isComposing) return;
            if (stepWithPageTurns && !event.shiftKey) {
              const back = event.key === "ArrowLeft" || event.key === "ArrowDown";
              const forward = event.key === "ArrowRight" || event.key === "ArrowUp";
              if (back || forward) {
                event.preventDefault();
                event.stopPropagation();
                if (back) onPrevious();
                else onNext();
                return;
              }
            }
            const step = event.shiftKey ? 0.05 : 0.01;
            const next = {
              ArrowLeft: clampedProgression - step, ArrowDown: clampedProgression - step,
              ArrowRight: clampedProgression + step, ArrowUp: clampedProgression + step,
              PageDown: clampedProgression - 0.1, PageUp: clampedProgression + 0.1,
              Home: 0, End: 1,
            }[event.key];
            if (typeof next !== "number") return;
            event.preventDefault();
            event.stopPropagation();
            onSeekProgression?.(Math.max(0, Math.min(1, next)));
          }}
          onClick={(event) => {
            if (blocked || !onSeekProgression) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const ratio = rect.width > 0
              ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
              : 0;
            onSeekProgression(ratio);
          }}
        >
          <span style={{ transform: `scaleX(${clampedProgression})` }} />
        </div>
      )}
      <button
        type="button"
        className="reader-edge reader-edge--left"
        aria-label="上一页"
        disabled={blocked}
        onClick={(event) => {
          onPrevious();
          if (event.detail > 0) event.currentTarget.blur();
        }}
      >
        <span aria-hidden="true">‹</span>
      </button>
      <button
        type="button"
        className="reader-edge reader-edge--right"
        aria-label="下一页"
        disabled={blocked}
        onClick={(event) => {
          onNext();
          if (event.detail > 0) event.currentTarget.blur();
        }}
      >
        <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
