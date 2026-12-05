import type { BookDetails, ReadingLocationV1 } from "../../../../shared/contracts.js";

export type ReaderOpenTarget =
  | { location: ReadingLocationV1 }
  | { search: { query: string; unitIndex: number } };

export type ReaderPhase =
  | "preparing"
  | "ready-hidden"
  | "presenting"
  | "active"
  | "suspended";

export type ReaderSlot = {
  details: BookDetails;
  phase: ReaderPhase;
  traceId: string;
  target?: ReaderOpenTarget;
};

export type ReaderLifecycleState = {
  slot: ReaderSlot | null;
};

export type ReaderLifecycleEvent =
  | { type: "prepare"; details: BookDetails; traceId: string; target?: ReaderOpenTarget }
  | { type: "ready" }
  | { type: "present" }
  | { type: "presented" }
  | { type: "suspend" }
  | { type: "resume"; traceId?: string; target?: ReaderOpenTarget }
  | { type: "retarget"; sessionId: string; target: ReaderOpenTarget }
  | { type: "consume-target"; target: ReaderOpenTarget }
  | { type: "evict"; bookId?: string }
  | { type: "fail" };

export const InitialReaderLifecycleState: ReaderLifecycleState = {
  slot: null,
};

function invalid(): never {
  throw new Error("INVALID_READER_LIFECYCLE_TRANSITION");
}

export function transitionReader(
  state: ReaderLifecycleState,
  event: ReaderLifecycleEvent,
): ReaderLifecycleState {
  if (event.type === "prepare") {
    if (state.slot?.details.book.id === event.details.book.id) return state;
    return {
      slot: {
        details: event.details,
        phase: "preparing",
        traceId: event.traceId,
        target: event.target,
      },
    };
  }

  if (event.type === "evict") {
    return !event.bookId || event.bookId === state.slot?.details.book.id ? InitialReaderLifecycleState : state;
  }
  if (event.type === "consume-target") {
    if (state.slot?.target !== event.target) return state;
    return { slot: { ...state.slot, target: undefined } };
  }
  if (event.type === "retarget") {
    if (state.slot?.details.sessionId !== event.sessionId) return state;
    return { slot: { ...state.slot, target: event.target } };
  }
  if (event.type === "fail") {
    if (!state.slot || !["preparing", "ready-hidden", "presenting"].includes(state.slot.phase)) {
      return invalid();
    }
    return InitialReaderLifecycleState;
  }
  if (!state.slot) return invalid();

  const nextPhase = (() => {
    if (event.type === "ready" && state.slot.phase === "preparing") return "ready-hidden";
    if (event.type === "present" && state.slot.phase === "ready-hidden") return "presenting";
    if (event.type === "presented" && state.slot.phase === "presenting") return "active";
    if (event.type === "suspend" && state.slot.phase === "active") return "suspended";
    if (event.type === "resume" && state.slot.phase === "suspended") return "presenting";
    return invalid();
  })();

  return {
    slot: {
      ...state.slot,
      phase: nextPhase,
      traceId: event.type === "resume" && event.traceId
        ? event.traceId
        : state.slot.traceId,
      target: event.type === "resume" ? event.target : state.slot.target,
    },
  };
}
