import { useEffect, useRef, useState } from "react";
import type { ReaderApi } from "../../../shared/contracts.js";
import type { ExternalOpenEvent } from "../../../shared/external-open.js";

export function useExternalOpen(
  subscribe: ReaderApi["app"]["onExternalOpen"],
  ready: boolean,
  handle: (event: ExternalOpenEvent) => Promise<void>,
) {
  const [pending, setPending] = useState<ExternalOpenEvent[]>([]);
  const draining = useRef(false);
  const handler = useRef(handle);
  handler.current = handle;

  useEffect(() => subscribe?.(event => setPending(current => [...current, event])), [subscribe]);
  useEffect(() => {
    const first = pending[0];
    if (!ready || !first || draining.current) return;
    draining.current = true;
    void handler.current(first).finally(() => {
      draining.current = false;
      setPending(current => current.slice(1));
    });
  }, [pending, ready]);
}
