import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { migrate } from "../../src/backend/storage/database.js";
import { readingAnalytics, splitReadingTime, summarizeReadingDays } from "../../src/backend/sessions/reading-analytics.js";

it("splits measured seconds at local midnight and does not count future dates in a streak", () => {
  const midnight = new Date(2026, 0, 1);
  const days = splitReadingTime(new Date(midnight.getTime() + 15_000), 45);
  expect(days).toEqual([{ date: "2025-12-31", seconds: 30 }, { date: "2026-01-01", seconds: 15 }]);
  expect(summarizeReadingDays(new Map(days.map(day => [day.date, day.seconds])), new Date(2026, 0, 2)))
    .toMatchObject({ total: 45, week: 45, month: 15, year: 15, streak: 2 });
});

it("builds leap-year heatmaps, ignores malformed activity and ranks only matching books", () => {
  const db = new Database(":memory:");
  try {
    migrate(db);
    db.exec(`INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('a','txt','星图','now','now'),('b','epub','星轨','now','now');
      INSERT INTO completed_books VALUES ('a');
      INSERT INTO book_tags VALUES ('a','["天文"]');
      INSERT INTO settings(key,value_json,updated_at) VALUES ('readingTime:2024-02-29','{"a":1800,"b":120000}','now'),
        ('readingTime:2024-02-28','{"a":600,"b":120}','now'), ('readingTime:2024-03-01','{"a":60}','now');`);
    const result = readingAnalytics(db, { year: 2024, month: 2 }, new Date(2024, 1, 29, 17));
    expect(result.days).toHaveLength(29);
    expect(result.days.at(-1)).toEqual({ date: "2024-02-29", seconds: 1800 });
    expect(result).toMatchObject({ month: 2520, streak: 2, finished: 1, books: [{ label: "星图", seconds: 2400 }, { label: "星轨", seconds: 120 }], tags: [{ label: "天文", seconds: 2400 }] });
  } finally { db.close(); }
});
