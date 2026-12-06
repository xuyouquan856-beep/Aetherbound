import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { migrate, migrations, openDatabase } from "../../src/backend/storage/database.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), "reader-records-"));
  roots.push(root);
  const opened = openDatabase(root);
  opened.db.prepare("INSERT INTO books(id,format,title,author,created_at,updated_at) VALUES (?,?,?,?,?,?)")
    .run("book-1", "txt", "Real title", "Real author", "now", "now");
  opened.db.prepare(`INSERT INTO book_sources(id,book_id,source_path,quick_fingerprint_version,quick_fingerprint,file_size,modified_at,source_revision,availability_status,verified_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run("source-1", "book-1", "x", 1, "x", 1, "now", "revision-1", "available", "now");
  return opened;
}

const location = {
  locatorVersion: 1 as const, sourceRevision: "revision-1", format: "txt" as const,
  primary: { kind: "txt" as const, chapterId: "chapter-1", characterOffset: 12 },
  progression: { resource: 0.1 }, text: { exact: "quote", prefix: "", suffix: "" },
};
const input = {
  kind: "quote" as const, bookId: "book-1", bookTitle: "Spoofed", author: "Spoofed",
  text: "quote", note: "memo", color: "yellow" as const,
  location, enabled: true, pinned: false,
};

describe("reading records", () => {
  it("preserves old records and bookmarks when upgrading the color constraint", () => {
    const db = new Database(":memory:");
    try {
      db.pragma("foreign_keys = ON");
      migrate(db, migrations.filter(migration => migration.version <= 22));
      const id = "179fb273-ee52-4faa-a488-135c931296c4";
      db.prepare(`INSERT INTO reading_records(id,kind,book_title,text,note,color,location_json,enabled,pinned,created_at,updated_at)
        VALUES (?,'bookmark','旧书','原句','原名','pink',?,0,0,'now','now')`).run(id, JSON.stringify(location));
      migrate(db);
      expect(new ReadingRecordsService(db).get(id)).toMatchObject({ kind: "bookmark", color: "pink", note: "原名", tags: [], location });
      expect(db.pragma("foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });
  it("normalizes labels and combines book, tag, kind and color filters", () => {
    const opened = setup();
    try {
      const service = new ReadingRecordsService(opened.db);
      const record = service.save({ ...input, color: "purple", tags: [" 伏笔 ", "伏笔", "Ａ"] });
      service.save({ ...input, text: "other", color: "green", tags: ["伏笔"] });
      expect(record.tags).toEqual(["伏笔", "A"]);
      expect(service.list({ bookId: "book-1", tag: "伏笔", kind: "quote", color: "purple" }).map(record => record.id)).toEqual([record.id]);
      expect(service.save({ ...input, id: record.id, color: "purple" }).tags).toEqual(record.tags);
      expect(service.save({ ...input, id: record.id, color: "purple", tags: [] }).tags).toEqual([]);
    } finally {
      opened.close();
    }
  });
  it("uses CFI anchors for a converted book while retaining its source revision", () => {
    const opened = setup();
    try {
      opened.db.prepare("UPDATE books SET format='fb2' WHERE id='book-1'").run();
      const service = new ReadingRecordsService(opened.db);
      const anchored = service.save({
        ...input,
        location: {
          ...location, format: "epub",
          primary: { kind: "epub", spineIndex: 0, spineHref: "chapter-0.xhtml", engineLocator: { kind: "epub-cfi", value: "epubcfi(/6/2!/4/1:0)" } },
        },
      });
      expect(anchored.location).toMatchObject({ format: "epub", sourceRevision: "revision-1" });
      expect(() => service.save(input)).toThrow(/format does not match/);
    } finally {
      opened.close();
    }
  });
  it("never resurrects an old thought after an explicit clear and another highlight",()=>{
    const opened=setup();
    try {
      const service=new ReadingRecordsService(opened.db);
      const mark=service.save({...input,kind:"note",note:"当前想法",enabled:false});
      opened.db.prepare(`INSERT INTO reading_records(id,kind,book_id,book_title,author,text,note,color,location_json,location_key,end_location_json,enabled,pinned,created_at,updated_at)
        SELECT '00000000-0000-4000-8000-000000000002','note',book_id,book_title,author,text,'旧想法',color,location_json,location_key,end_location_json,0,0,'2020-01-01','2020-01-01' FROM reading_records WHERE id=?`).run(mark.id);
      service.save({...input,id:mark.id,kind:"note",note:"",enabled:false});
      expect(service.save({...input,kind:"highlight",note:"",enabled:false})).toMatchObject({id:mark.id,kind:"highlight",note:""});
    } finally {opened.close();}
  });

  it("deletes an anchored legacy annotation group atomically while keeping its collected quote",()=>{
    const opened=setup();
    try {
      const service=new ReadingRecordsService(opened.db);
      const mark=service.save({...input,kind:"highlight",note:"",enabled:false});
      const legacy="00000000-0000-4000-8000-000000000001";
      opened.db.prepare(`INSERT INTO reading_records(id,kind,book_id,book_title,author,text,note,color,location_json,location_key,end_location_json,enabled,pinned,created_at,updated_at)
        SELECT ?,'note',book_id,book_title,author,text,'旧想法',color,location_json,location_key,end_location_json,0,0,created_at,updated_at FROM reading_records WHERE id=?`).run(legacy,mark.id);
      const quote=service.save(input);
      const different=service.save({...input,kind:"note",text:"另一处原文",note:"不同批注"});
      opened.db.exec(`CREATE TRIGGER prevent_partial_delete BEFORE DELETE ON reading_records WHEN OLD.id='${legacy}' BEGIN SELECT RAISE(ABORT,'disk failure'); END`);
      expect(()=>service.remove({id:mark.id,includeAnchorGroup:true} as any)).toThrow();
      expect(service.get(mark.id)).toBeDefined();expect(service.get(legacy)).toBeDefined();
      opened.db.exec("DROP TRIGGER prevent_partial_delete");
      service.remove({id:mark.id,includeAnchorGroup:true} as any);
      expect(service.get(mark.id)).toBeUndefined();expect(service.get(legacy)).toBeUndefined();
      expect(service.get(quote.id)).toBeDefined();expect(service.get(different.id)).toBeDefined();
    } finally {opened.close();}
  });

  it("keeps a curated quote unchanged when the reader collects it again", () => {
    const opened = setup();
    try {
      const service = new ReadingRecordsService(opened.db);
      const quote = service.save({ ...input, note: "收藏备注", excerpt: "首页节选", enabled: false, pinned: true });
      expect(service.save({ ...input, endLocation: { ...location, primary: { ...location.primary, characterOffset: 17 } } }).id).toBe(quote.id);
      expect(service.save({ ...input, location:{...location,progression:{resource:.6}}, note: "", enabled: true, pinned: false })).toMatchObject({id:quote.id,note:"收藏备注",excerpt:"首页节选",enabled:false,pinned:true});
      const bookmark = service.save({...input,kind:"bookmark",note:"自己取的名字"});
      expect(service.save({...input,kind:"bookmark",note:"默认章节名"})).toMatchObject({id:bookmark.id,note:"自己取的名字"});
    } finally { opened.close(); }
  });
  it("adds a thought to the existing highlight and never erases it on repeat highlighting", () => {
    const opened = setup();
    try {
      const service = new ReadingRecordsService(opened.db);
      const mark = service.save({ ...input, kind: "highlight", note: "", enabled: false });
      const note = service.save({ ...input, kind: "note", note: "我的想法", enabled: false });
      expect(note.id).toBe(mark.id);
      expect(service.list({ bookId: "book-1" })).toHaveLength(1);
      const recolored = service.save({ ...input, kind: "highlight", note: "", color: "pink", enabled: false });
      expect(recolored).toMatchObject({ id: mark.id, kind: "note", note: "我的想法", color: "pink" });
      service.save(input);
      expect(service.list({ bookId: "book-1" })).toHaveLength(2);
    } finally { opened.close(); }
  });
  it("saves, updates, and persists records with authoritative source metadata", () => {
    const opened = setup();
    const records = new ReadingRecordsService(opened.db);
    const first = records.save({ ...input, excerpt: "short", sourceUrl: "https://example.com/source" });
    expect(first).toMatchObject({ bookTitle: "Real title", author: "Real author", text: "quote",
      excerpt: "short", sourceUrl: "https://example.com/source" });
    expect(records.save({ ...input, id: first.id, note: "updated" })).toMatchObject({ id: first.id, note: "updated" });
    opened.close();
    const reopened = openDatabase(opened.dataRoot);
    expect(new ReadingRecordsService(reopened.db).list({ bookId: "book-1" })).toHaveLength(1);
    expect(new ReadingRecordsService(reopened.db).list({ kind: "quote" })[0]).toMatchObject({
      note: "updated", excerpt: "short", sourceUrl: "https://example.com/source",
    });
    reopened.close();
  });

  it("keeps quotes when their book is removed and supports explicit removal", () => {
    const opened = setup();
    const records = new ReadingRecordsService(opened.db);
    const quote = records.save(input);
    opened.db.prepare("DELETE FROM books WHERE id=?").run("book-1");
    expect(records.list({ kind: "quote" })[0]).toMatchObject({ id: quote.id, bookId: null, bookTitle: "Real title" });
    records.remove({ id: quote.id });
    expect(records.list({})).toEqual([]);
    opened.close();
  });

  it("rejects invalid source locations and keeps only one pinned quote", () => {
    const opened = setup();
    const records = new ReadingRecordsService(opened.db);
    expect(() => records.save({ ...input, location: { ...location, sourceRevision: "stale" } })).toThrow();
    expect(() => records.save({ ...input, sourceUrl: "javascript:alert(1)" })).toThrow();
    expect(() => records.save({ ...input, excerpt: "x".repeat(221) })).toThrow();
    const first = records.save({ ...input, pinned: true });
    const second = records.save({ ...input, text: "another", pinned: true });
    expect(records.list({ kind: "quote" }).filter((item) => item.pinned).map((item) => item.id)).toEqual([second.id]);
    expect(records.list({ kind: "quote" }).find((item) => item.id === first.id)?.pinned).toBe(false);
    opened.close();
  });

  it("allows metadata edits after source replacement while rejecting edits to a stale locator", () => {
    const opened = setup();
    try {
      const records = new ReadingRecordsService(opened.db);
      const endLocation = { ...location, primary: { ...location.primary, characterOffset: 18 } };
      const quote = records.save({ ...input, endLocation });
      opened.db.prepare("UPDATE book_sources SET source_revision=? WHERE id=?").run("revision-2", "source-1");

      expect(records.save({ ...input, id: quote.id, endLocation, note: "Edited note", pinned: true }))
        .toMatchObject({ id: quote.id, location, endLocation, note: "Edited note", pinned: true });
      expect(() => records.save({ ...input, id: quote.id, endLocation: location }))
        .toThrow(expect.objectContaining({ code: "SOURCE_CHANGED" }));
    } finally {
      opened.close();
    }
  });

  it("deduplicates bookmarks by location and quotes by source text", () => {
    const opened = setup();
    const records = new ReadingRecordsService(opened.db);
    const bookmark = records.save({ ...input, kind: "bookmark", text: "Chapter" });
    expect(records.save({ ...input, kind: "bookmark", text: "New name",
      location: { ...location, progression: { resource: 0.11 } } }).id).toBe(bookmark.id);
    const quote = records.save(input);
    expect(records.save(input).id).toBe(quote.id);
    const sameTextElsewhere = records.save({ ...input, location: { ...location, primary: { ...location.primary, characterOffset: 18 } } });
    expect(sameTextElsewhere.id).not.toBe(quote.id);
    expect(records.list({})).toHaveLength(3);
    opened.close();
  });
});
it("looks up a selected phrase only in this book and its shared collections", () => {
  const opened = setup();
  try {
    const { db } = opened;
    const records = new ReadingRecordsService(db);
    for (const book of ["volume-two", "outside"]) {
      db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES (?,'txt',?,'now','now')").run(book, book);
    }
    db.exec("INSERT INTO collections VALUES ('series','系列','系列','now','now')");
    for (const book of ["book-1", "volume-two"]) db.prepare("INSERT INTO collection_books VALUES ('series',?,0,'now')").run(book);
    const first = records.save({ ...input, text: "原文中的星野" });
    const second = records.save({ ...input, bookId: "volume-two", location: null, note: "星野在上一卷出现" });
    records.save({ ...input, bookId: "outside", location: null, note: "星野" });
    records.save({ ...input, text: "另一段", note: "" });
    expect(records.list({ bookId: "book-1", relatedText: "星野" }).map(item => item.id)).toEqual([first.id, second.id]);
    expect(records.list({ bookId: "book-1", relatedText: "%" })).toEqual([]);
  } finally { opened.close(); }
});
