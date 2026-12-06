import type Database from "better-sqlite3";
import { TagsSchema } from "../../shared/tags.js";
import type { ReadingAnalytics, ReadingAnalyticsRequest } from "../../shared/contracts.js";

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function splitReadingTime(end: Date, seconds: number) {
  const days: Array<{ date: string; seconds: number }> = [];
  const stop = end.getTime();
  let cursor = stop - seconds * 1000;
  while (cursor < stop) {
    const date = new Date(cursor);
    const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
    const next = Math.min(stop, midnight);
    days.push({ date: localDate(date), seconds: (next - cursor) / 1000 });
    cursor = next;
  }
  return days;
}

export function summarizeReadingDays(days: ReadonlyMap<string, number>, now: Date) {
  const today = localDate(now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const startOfWeek = localDate(monday);
  const monthPrefix = today.slice(0, 7);
  const yearPrefix = today.slice(0, 4);
  const result = { total: 0, week: 0, month: 0, year: 0, streak: 0 };
  for (const [date, seconds] of days) {
    if (date > today) continue;
    result.total += seconds;
    if (date >= startOfWeek) result.week += seconds;
    if (date.startsWith(monthPrefix)) result.month += seconds;
    if (date.startsWith(yearPrefix)) result.year += seconds;
  }
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!days.get(today)) day.setDate(day.getDate() - 1);
  while ((days.get(localDate(day)) ?? 0) > 0) {
    result.streak++;
    day.setDate(day.getDate() - 1);
  }
  return result;
}

const add = (values: Map<string, number>, key: string, seconds: number) => values.set(key, (values.get(key) ?? 0) + seconds);
const rank = (values: Map<string, number>, bookTitle?: (id: string) => string) => [...values.entries()]
  .map(([key, seconds]) => ({ ...(bookTitle && { id: key }), label: bookTitle?.(key) ?? key, seconds }))
  .sort((left, right) => right.seconds - left.seconds || left.label.localeCompare(right.label)).slice(0, 10);

export function readingAnalytics(db: Database.Database, request: ReadingAnalyticsRequest, now = new Date()): ReadingAnalytics {
  const books = db.prepare(`SELECT b.id, b.title, b.format, t.tags_json,
    EXISTS(SELECT 1 FROM completed_books c WHERE c.book_id=b.id) AS finished,
    EXISTS(SELECT 1 FROM reading_progress p WHERE p.book_id=b.id) AS started
    FROM books b LEFT JOIN book_tags t ON t.book_id=b.id
    WHERE ? IS NULL OR EXISTS(SELECT 1 FROM collection_books c WHERE c.collection_id=? AND c.book_id=b.id)`)
    .all(request.collectionId ?? null, request.collectionId ?? null) as Array<{
      id: string; title: string; format: string; tags_json: string | null; finished: number; started: number;
    }>;
  const byId = new Map(books.map(book => [book.id, book]));
  const allDays = new Map<string, number>();
  const bookSeconds = new Map<string, number>();
  const today = localDate(now);
  const period = request.year + (request.month ? `-${String(request.month).padStart(2, "0")}` : "");
  const rows = db.prepare("SELECT key,value_json FROM settings WHERE key GLOB 'readingTime:*' ORDER BY key").iterate() as Iterable<{ key: string; value_json: string }>;
  for (const row of rows) {
    const date = row.key.slice(12);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    let entries: unknown;
    try { entries = JSON.parse(row.value_json); } catch { continue; }
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
    for (const [id, seconds] of Object.entries(entries)) {
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0 || seconds > 90_000) continue;
      if (request.collectionId && !byId.has(id)) continue;
      add(allDays, date, seconds);
      if (date.startsWith(period) && byId.has(id)) add(bookSeconds, id, seconds);
    }
  }
  const formatTotals = new Map<string, number>();
  const tagTotals = new Map<string, number>();
  for (const [id, seconds] of bookSeconds) {
    const book = byId.get(id)!;
    add(formatTotals, book.format.toUpperCase(), seconds);
    const tags = TagsSchema.safeParse(JSON.parse(book.tags_json ?? "[]"));
    if (tags.success) for (const tag of tags.data) add(tagTotals, tag, seconds);
  }
  const days = [];
  const day = new Date(request.year, (request.month ?? 1) - 1, 1);
  while (localDate(day).startsWith(period)) {
    const date = localDate(day);
    days.push({ date, seconds: allDays.get(date) ?? 0 });
    day.setDate(day.getDate() + 1);
  }
  const quotes = db.prepare(`SELECT count(*) FROM reading_records r WHERE r.kind='quote'
    AND (? IS NULL OR EXISTS(SELECT 1 FROM collection_books c WHERE c.collection_id=? AND c.book_id=r.book_id))`)
    .pluck().get(request.collectionId ?? null, request.collectionId ?? null) as number;
  return {
    ...summarizeReadingDays(allDays, now),
    finished: books.filter(book => book.finished).length,
    reading: books.filter(book => book.started && !book.finished).length,
    quotes, days, books: rank(bookSeconds, id => byId.get(id)!.title), formats: rank(formatTotals), tags: rank(tagTotals),
  };
}
