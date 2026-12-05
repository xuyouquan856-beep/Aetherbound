import type { BookSummary } from "../../../../shared/contracts.js";

export function isFinished(book: BookSummary) {
  return book.finished ?? book.progress === 1;
}

export function readingPercent(progress: number) {
  return progress === 1 ? 100 : Math.min(99, Math.round(progress * 100));
}
