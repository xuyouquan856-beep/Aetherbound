export class PublicationReadyTimeout extends Error {}

/** Navigation can resolve before Foliate emits relocate or exposes its document. */
export function waitForPublicationReady(check: () => boolean, signal: AbortSignal, timeoutMs = 15_000) {
  return new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const finish = (error?: Error) => {
      clearInterval(timer);
      signal.removeEventListener("abort", cancelled);
      if (error) reject(error);
      else resolve();
    };
    const cancelled = () => finish(new DOMException("Opening cancelled", "AbortError"));
    const poll = () => {
      if (signal.aborted) return cancelled();
      try {
        if (check()) finish();
        else if (Date.now() >= deadline) finish(new PublicationReadyTimeout("正文载入超时，请返回书架后重试。"));
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    };
    const timer = setInterval(poll, 25);
    signal.addEventListener("abort", cancelled, { once: true });
    poll();
  });
}
