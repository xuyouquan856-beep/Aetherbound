import type { BookSummary } from "../../../../shared/contracts.js";

export function matchesBookQuery(book: BookSummary, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  return !normalized || scoreBookQuery(book, normalized) >= 0;
}

export function scoreBookQuery(book: BookSummary, normalizedQuery: string): number {
  const title = book.title.toLocaleLowerCase();
  if (title === normalizedQuery) return 5;
  if (title.startsWith(normalizedQuery)) return 4;
  if (title.includes(normalizedQuery)) return 3;
  const author = (book.author ?? "").toLocaleLowerCase();
  if (author === normalizedQuery) return 2;
  if (author.startsWith(normalizedQuery)) return 1;
  if (author.includes(normalizedQuery)) return 0;
  return [book.seriesName, ...(book.tags ?? [])].some(value => value?.toLocaleLowerCase().includes(normalizedQuery)) ? 0 : -1;
}
