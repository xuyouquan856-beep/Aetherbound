import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { migrate, migrations } from "../../src/backend/storage/database.js";

it("converts legacy finished marks and preserves the position of almost-finished books", () => {
  const db = new Database(":memory:");
  try {
    migrate(db, migrations.filter(migration => migration.version <= 18));
    const book = db.prepare("INSERT INTO books VALUES (?, 'txt', 'Book',NULL,'then','then')");
    const progress = db.prepare("INSERT INTO reading_progress VALUES (?,1,?,'revision','then')");
    for (const [id, total, chapterId] of [["near", 0.995, "last"], ["read", 1, "last"], ["manual", 1, "finished"]] as const) {
      book.run(id);
      progress.run(id, JSON.stringify({ primary: { chapterId }, progression: { total } }));
    }
    migrate(db);
    expect(db.prepare("SELECT book_id FROM completed_books ORDER BY book_id").pluck().all()).toEqual(["manual", "read"]);
    expect(db.prepare("SELECT book_id FROM reading_progress ORDER BY book_id").pluck().all()).toEqual(["near", "read"]);
  } finally {
    db.close();
  }
});

it("clears the legacy EPUB placeholder while keeping valid EPUB locators", () => {
  const db = new Database(":memory:");
  try {
    migrate(db, migrations.filter(migration => migration.version < 20));
    const book = db.prepare("INSERT INTO books VALUES (?, 'epub', 'Book',NULL,'then','then')");
    const progress = db.prepare("INSERT INTO reading_progress VALUES (?,1,?,'revision','then')");
    for (const [id, spineHref] of [["manual", "end.xhtml"], ["real", "EPUB/end.xhtml"]]) {
      book.run(id);
      db.prepare("INSERT INTO completed_books VALUES (?)").run(id);
      progress.run(id, JSON.stringify({ format: "epub", primary: { spineHref, engineLocator: { value: "epubcfi(/6/2!/4/1:0)" } },
        progression: { resource: 1, total: 1 }, text: { exact: "", prefix: "", suffix: "" } }));
    }
    migrate(db);
    expect(db.prepare("SELECT book_id FROM completed_books ORDER BY book_id").pluck().all()).toEqual(["manual", "real"]);
    expect(db.prepare("SELECT book_id FROM reading_progress").pluck().all()).toEqual(["real"]);
  } finally { db.close(); }
});
