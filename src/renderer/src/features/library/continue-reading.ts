import { isFinished } from "./reading-status.js";
import type { BookSummary } from "../../../../shared/contracts.js";

export function getBookToContinue(books: readonly BookSummary[]): BookSummary | undefined {
  let latest: BookSummary | undefined;
  for (const book of books) {
    if (book.availabilityStatus !== "available" || (book.preparationStatus && book.preparationStatus !== "ready")
      || !book.lastReadAt || isFinished(book)) continue;
    const newer = book.lastReadAt.localeCompare(latest?.lastReadAt ?? "");
    if (!latest || newer > 0 || (newer === 0 && book.id.localeCompare(latest.id) < 0)) latest = book;
  }
  return latest;
}
