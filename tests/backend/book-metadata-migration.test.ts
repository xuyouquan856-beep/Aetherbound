import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { migrate, migrations } from "../../src/backend/storage/database.js";

it("preserves legacy shelf metadata and leaves untouched EPUB admissions eligible for metadata extraction", () => {
  const db = new Database(":memory:");
  try {
    migrate(db, migrations.filter(({ version }) => version <= 17));
    db.exec(`INSERT INTO books(id,format,title,author,created_at,updated_at) VALUES
      ('txt','txt','Existing TXT',NULL,'created','created'),
      ('ready','epub','Edited title',NULL,'created','created'),
      ('edited-queued','epub','Edited while queued',NULL,'created','edited'),
      ('queued','epub','Filename',NULL,'created','created')`);
    db.exec(`INSERT INTO book_preparation_jobs(book_id,source_revision,state,priority,created_at,updated_at) VALUES
      ('ready','r1','ready','background','created','created'),
      ('edited-queued','r2','queued','background','created','created'),
      ('queued','r3','queued','background','created','created')`);

    expect(migrate(db)).toBeGreaterThan(17);
    expect(db.prepare("SELECT book_id FROM book_metadata_overrides ORDER BY book_id").pluck().all())
      .toEqual(["edited-queued", "ready", "txt"]);
    expect(db.prepare("SELECT updated_at FROM books WHERE id='edited-queued'").pluck().get()).toBe("edited");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});
