import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BookDuplicatesService } from "../../src/backend/library/book-duplicates-service.js";
import { fullContentHash, quickFingerprint } from "../../src/backend/library/fingerprint.js";
import { LibraryAdmissionService } from "../../src/backend/library/library-admission-service.js";
import { openDatabase, type OpenedDatabase } from "../../src/backend/storage/database.js";
import { openTxt } from "../../src/formats/txt/adapter.js";
import { createTxtLocator } from "../../src/formats/txt/locator.js";

const time = "2026-12-06T00:00:00.000Z";
let root: string;
let opened: OpenedDatabase;
let service: BookDuplicatesService;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "reader-duplicates-"));
  opened = openDatabase(root);
  service = new BookDuplicatesService(opened.db);
});

afterEach(async () => {
  opened.close();
  await rm(root, { recursive: true, force: true });
});

async function addBook(id: string, bytes: Buffer | string, cachedHash = false, format = "epub") {
  const path = join(root, `${id}.${format}`);
  await writeFile(path, bytes);
  const quick = await quickFingerprint(path);
  opened.db.prepare("INSERT INTO books VALUES (?,?,?,NULL,?,?)")
    .run(id, format, id, time, time);
  opened.db.prepare("INSERT INTO book_sources VALUES (?,?,?,?,?,?,?,?,?,?,'available',?)")
    .run(id, id, path, quick.version, quick.fingerprint, cachedHash ? "sha256" : null,
      cachedHash ? await fullContentHash(path) : null, quick.fileSize, quick.modifiedAt, `revision-${id}`, time);
  return path;
}

it("groups cached and uncached identical sources and rejects quick fingerprint collisions", async () => {
  const left = Buffer.alloc(192 * 1024, 1);
  const differentMiddle = Buffer.from(left);
  differentMiddle[64 * 1024] = 2;
  await addBook("a", left, true);
  await addBook("b", left);
  await addBook("c", differentMiddle);

  expect(await service.list()).toEqual([{ bookIds: ["a", "b"] }]);
  await expect(service.merge({ keepBookId: "a", duplicateBookIds: ["b", "c"] }))
    .rejects.toMatchObject({ code: "INVALID_REQUEST" });
  expect(opened.db.prepare("SELECT id FROM books ORDER BY id").pluck().all()).toEqual(["a", "b", "c"]);
});

it("transfers reading records, fallback progress and collection membership while keeping originals", async () => {
  const keepPath = await addBook("keep", "identical publication");
  const duplicatePath = await addBook("other", "identical publication");
  const { db } = opened;
  const location = JSON.stringify({
    locatorVersion: 1, format: "epub", sourceRevision: "revision-other",
    primary: { kind: "epub", spineIndex: 0, spineHref: "main.xhtml", engineLocator: { kind: "epub-cfi", value: "epubcfi(/6/2!/4)" } },
    progression: { total: 0.6, resource: 0.4 }, text: { exact: "text", prefix: "", suffix: "" },
  });
  db.prepare("INSERT INTO collections VALUES ('c','Collection','collection',?,?)").run(time, time);
  db.prepare("INSERT INTO collection_books VALUES ('c','other',7,?)").run(time);
  db.prepare("INSERT INTO reading_progress VALUES ('other',1,?,'revision-other',?)").run(location, time);
  db.prepare("INSERT INTO completed_books VALUES ('other')").run();
  db.prepare("INSERT INTO book_tags VALUES ('keep','[\"first\",\"both\"]'), ('other','[\"both\",\"second\"]')").run();
  db.prepare("INSERT INTO book_custom_covers VALUES ('other','cover',?)").run(Buffer.from("cover"));
  db.prepare("INSERT INTO reading_sessions(id,book_id,source_revision,state,started_at,last_heartbeat_at) VALUES ('s','other','revision-other','open',?,?)").run(time, time);
  const record = db.prepare(`INSERT INTO reading_records(
    id,kind,book_id,book_title,text,note,color,location_json,enabled,pinned,created_at,updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, 'cyan', ?, 1, 0, ?, ?)`);
  record.run("note", "note", "other", "other", "text", "with note", location, time, time);
  record.run("a-quote", "quote", "keep", "keep", "same quote", "", null, time, time);
  record.run("b-quote", "quote", "other", "other", "same quote", "kept note", null, time, time);

  expect(await service.merge({ keepBookId: "keep", duplicateBookIds: ["other"] })).toEqual({ merged: 1 });
  expect(db.prepare("SELECT id,book_id,note FROM reading_records ORDER BY id").all()).toEqual([
    { id: "a-quote", book_id: "keep", note: "" },
    { id: "b-quote", book_id: null, note: "kept note" },
    { id: "note", book_id: "keep", note: "with note" },
  ]);
  expect(db.prepare("SELECT book_id,source_revision FROM reading_progress").get())
    .toEqual({ book_id: "keep", source_revision: "revision-keep" });
  expect(db.prepare("SELECT book_id,position FROM collection_books").get()).toEqual({ book_id: "keep", position: 7 });
  expect(db.prepare("SELECT book_id FROM completed_books").pluck().get()).toBe("keep");
  expect(db.prepare("SELECT tags_json FROM book_tags").pluck().get()).toBe('["first","both","second"]');
  expect(db.prepare("SELECT book_id,cover_id FROM book_custom_covers").get()).toEqual({ book_id: "keep", cover_id: "cover" });
  expect(db.prepare("SELECT book_id,state FROM reading_sessions").get()).toEqual({ book_id: "keep", state: "abandoned" });
  expect(await readFile(keepPath, "utf8")).toBe("identical publication");
  expect(await readFile(duplicatePath, "utf8")).toBe("identical publication");
  expect((await new LibraryAdmissionService(db).admitEpub(duplicatePath)).id).toBe("keep");
});

it("rejects a merge when a source disappears after listing", async () => {
  await addBook("keep", "identical", true);
  const duplicate = await addBook("other", "identical", true);
  expect(await service.list()).toEqual([{ bookIds: ["keep", "other"] }]);
  await rm(duplicate);

  await expect(service.merge({ keepBookId: "keep", duplicateBookIds: ["other"] }))
    .rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
  expect(opened.db.prepare("SELECT count(*) FROM books").pluck().get()).toBe(2);
});

it("prefers a verified current locator over a newer locator from a different revision", async () => {
  for (const id of ["keep", "stale", "current"]) await addBook(id, "identical");
  const save = opened.db.prepare("INSERT INTO reading_progress VALUES (?,1,?,?,?)");
  const locator = (sourceRevision: string, total: number) => JSON.stringify({
    locatorVersion: 1, format: "epub", sourceRevision,
    primary: { kind: "epub", spineIndex: 0, spineHref: "main.xhtml", engineLocator: { kind: "epub-cfi", value: "epubcfi(/6/2!/4)" } },
    progression: { total, resource: 0.2 }, text: { exact: "", prefix: "", suffix: "" },
  });
  save.run("stale", locator("old", 0.8), "old", "2026-12-06T01:00:00Z");
  save.run("current", locator("revision-current", 0.4), "revision-current", time);
  await service.merge({ keepBookId: "keep", duplicateBookIds: ["stale", "current"] });
  const saved = opened.db.prepare("SELECT locator_json FROM reading_progress WHERE book_id='keep'").pluck().get() as string;
  expect(JSON.parse(saved)).toEqual(JSON.parse(locator("revision-keep", 0.4)));
});

it("prevents a merge from silently losing book tags beyond the storage limit", async () => {
  await addBook("keep", "identical");
  await addBook("other", "identical");
  opened.db.prepare("INSERT INTO book_tags VALUES ('keep',?), ('other','[\"extra\"]')")
    .run(JSON.stringify(Array.from({ length: 24 }, (_, index) => `tag-${index}`)));
  await expect(service.merge({ keepBookId: "keep", duplicateBookIds: ["other"] })).rejects.toThrow(/24/);
  expect(opened.db.prepare("SELECT count(*) FROM books").pluck().get()).toBe(2);
});

it("remaps TXT anchor revisions and chapter IDs when the layouts match", async () => {
  const text = "First line\n\nAn identical passage.";
  const keepPath = await addBook("keep", text, false, "txt");
  const duplicatePath = await addBook("other", text, false, "txt");
  const keep = await openTxt(keepPath, "revision-keep");
  const duplicate = await openTxt(duplicatePath, "revision-other");
  const chapter = duplicate.chapters[0];
  const location = createTxtLocator({
    sourceRevision: "revision-other", chapter,
    chapterText: duplicate.text.slice(chapter.startOffset, chapter.endOffset), characterOffset: 3,
  });
  opened.db.prepare("INSERT INTO reading_progress VALUES ('other',1,?,'revision-other',?)")
    .run(JSON.stringify(location), time);
  opened.db.prepare(`INSERT INTO reading_records(id,kind,book_id,book_title,text,note,color,location_json,enabled,pinned,created_at,updated_at)
    VALUES ('bookmark','bookmark','other','other','','','cyan',?,1,0,?,?)`).run(JSON.stringify(location), time, time);

  await service.merge({ keepBookId: "keep", duplicateBookIds: ["other"] });
  const expected = {
    ...location, sourceRevision: "revision-keep",
    primary: { ...location.primary, chapterId: keep.chapters[0].id },
  };
  const progress = opened.db.prepare("SELECT locator_json FROM reading_progress").pluck().get() as string;
  const record = opened.db.prepare("SELECT location_json FROM reading_records").pluck().get() as string;
  expect(JSON.parse(progress)).toEqual(expected);
  expect(JSON.parse(record)).toEqual(expected);
});

it("aborts if source ownership changes after hashing", async () => {
  const text = "First line\n\nAn identical passage.";
  await addBook("keep", text, false, "txt");
  await addBook("other", text, false, "txt");
  const { db } = opened;
  const racingService = new BookDuplicatesService(db, {
    openTxt: async (path, revision, encoding, rule) => {
      if (revision === "revision-other") {
        db.prepare("UPDATE book_sources SET source_revision='changed' WHERE book_id='other'").run();
      }
      return openTxt(path, revision, encoding, rule);
    },
  });

  await expect(racingService.merge({ keepBookId: "keep", duplicateBookIds: ["other"] }))
    .rejects.toMatchObject({ code: "SOURCE_CHANGED" });
  expect(db.prepare("SELECT id FROM books ORDER BY id").pluck().all()).toEqual(["keep", "other"]);
  expect(db.prepare("SELECT full_content_hash FROM book_sources WHERE id='keep'").pluck().get()).toBeNull();
});
