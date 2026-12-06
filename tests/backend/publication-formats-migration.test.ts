import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { migrate, migrations } from "../../src/backend/storage/database.js";

it("extends both format constraints while retaining the book graph and FTS cleanup", () => {
  const db = new Database(":memory:");
  try {
    db.pragma("foreign_keys = ON");
    migrate(db, migrations.filter(({ version }) => version <= 21));
    db.exec(`
      INSERT INTO books VALUES ('old','epub','Existing',NULL,'now','now');
      INSERT INTO completed_books VALUES ('old');
      INSERT INTO library_roots(id,display_name,root_path,created_at,updated_at) VALUES ('r','Root','path','now','now');
      INSERT INTO file_inventory(id,root_id,relative_path,format,file_size,modified_at,inventory_status,updated_at,metadata_state)
        VALUES ('i','r','existing.epub','epub',1,'now','cached','now','ready');
      INSERT INTO book_content_fts_rows(fts_rowid,book_id) VALUES (123,'old');
    `);
    migrate(db);
    const insertBook = db.prepare("INSERT INTO books VALUES (?,?,'New',NULL,'now','now')");
    const insertFile = db.prepare(`INSERT INTO file_inventory
      (id,root_id,relative_path,format,file_size,modified_at,inventory_status,updated_at)
      VALUES (?,'r',?,?,1,'now','cached','now')`);
    for (const format of ["azw3", "mobi", "fb2"]) {
      insertBook.run(format, format);
      insertFile.run(format, `new.${format}`, format);
    }
    expect(() => insertBook.run("bad", "pdf")).toThrow(/CHECK/);
    expect(db.prepare("SELECT book_id FROM completed_books").pluck().all()).toEqual(["old"]);
    expect(db.prepare("SELECT metadata_state FROM file_inventory WHERE id='i'").pluck().get()).toBe("ready");
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.exec("DELETE FROM books WHERE id='old'");
    expect(db.prepare("SELECT COUNT(*) FROM book_content_fts_rows").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM completed_books").pluck().get()).toBe(0);
  } finally {
    db.close();
  }
});
