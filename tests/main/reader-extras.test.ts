import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase, restoreLibraryIntoEmptyProfile } from "../../src/backend/storage/database.js";
import { exportLibraryBackup } from "../../src/backend/storage/library-backup.js";
import { ReadingSessionService } from "../../src/backend/sessions/reading-session-service.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { DefaultReadingAppearance } from "../../src/shared/contracts.js";

const picker = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ dialog: { showOpenDialog: picker } }));
import { ReaderExtrasService } from "../../src/main/reader-extras.js";

let root: string;
let opened: ReturnType<typeof openDatabase>;
let extras: ReaderExtrasService;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "reader-extras-unit-"));
  opened = openDatabase(join(root, "profile"));
  extras = new ReaderExtrasService(opened.db);
  picker.mockReset();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  if (opened.db.open) opened.close();
  if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error("Unexpected cleanup root");
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

it("records cumulative session time idempotently and accepts final flush after closing", () => {
  opened.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('book','txt','Book','now','now')").run();
  const sessions = new ReadingSessionService(opened.db);
  const id = sessions.openSession("book", "rev", null);
  extras.recordTime("book", id, 30);
  extras.recordTime("book", id, 30);
  extras.recordTime("other", id, 60);
  extras.recordTime("book", "missing", 60);
  extras.recordTime("book", id, 60);
  expect(extras.statistics("book")).toMatchObject({ totalSeconds: 60, bookSeconds: 60 });
  opened.db.prepare("UPDATE reading_sessions SET state='closed' WHERE id=?").run(id);
  extras.recordTime("book", id, 72);
  extras.recordTime("book", id, 70);
  expect(extras.statistics("book")).toMatchObject({ totalSeconds: 72, bookSeconds: 72 });
  expect(extras.statistics().days[0]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

it("overwrites a named preset at capacity and restores persisted appearances", () => {
  for (let n = 0; n < 12; n++) extras.savePreset(`preset-${n}`, DefaultReadingAppearance);
  extras.savePreset("preset-0", { ...DefaultReadingAppearance, fontSize: 30 });
  expect(extras.presets()).toHaveLength(12);
  expect(extras.presets().find(item => item.name === "preset-0")?.appearance.fontSize).toBe(30);
  expect(() => extras.savePreset("excess", DefaultReadingAppearance)).toThrow();
  extras.removePreset("preset-1");
  expect(new ReaderExtrasService(opened.db).presets()).toHaveLength(11);
});

it("does not estimate remaining time from partial or obsolete text indexes", async () => {
  const file = join(root, "book.txt"); await writeFile(file, "第一章\n星海里的故事。");
  const book = await new LibraryService(opened.db).importTxt(file);
  const revision = opened.db.prepare("SELECT source_revision FROM book_sources WHERE book_id=?").pluck().get(book.id);
  opened.db.prepare("INSERT INTO book_text_units VALUES (?,0,'星海',100)").run(book.id);
  opened.db.prepare("INSERT INTO book_index_state(book_id,source_revision,state,updated_at) VALUES (?,?,'indexing','now')").run(book.id, revision);
  expect(extras.statistics(book.id).characters).toBeNull();
  opened.db.prepare("UPDATE book_index_state SET state='ready' WHERE book_id=?").run(book.id);
  expect(extras.statistics(book.id).characters).toBe(100);
  opened.db.prepare("UPDATE book_index_state SET source_revision='old' WHERE book_id=?").run(book.id);
  expect(extras.statistics(book.id).characters).toBeNull();
});

it("normalizes local terms, never requests a network lookup implicitly and preserves old data on invalid import", async () => {
  const file = join(root, "dictionary.json");
  await writeFile(file, "\uFEFF" + JSON.stringify({ HELLO: "你好", "星海": ["星星的海洋"] }));
  picker.mockResolvedValue({ canceled: false, filePaths: [file] });
  expect(await extras.importDictionary()).toBe(2);
  expect(extras.dictionaryInfo()).toEqual({entries:2});
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  expect(await extras.lookup("ｈｅｌｌｏ", false)).toMatchObject({ source: "local", definitions: ["你好"] });
  expect(await extras.lookup("missing", false)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  await writeFile(file, '{"bad":123}');
  await expect(extras.importDictionary()).rejects.toThrow();
  expect(await new ReaderExtrasService(opened.db).lookup("星海", false)).toMatchObject({ definitions: ["星星的海洋"] });
});

it("caches explicitly requested English definitions and rejects unsupported online input", async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify([{ phonetic: "/test/", meanings: [{ definitions: [{ definition: "A trial." }] }] }])));
  vi.stubGlobal("fetch", fetcher);
  const file = join(root, "dict.json");
  await writeFile(file, '{"test":"Local explanation"}');
  picker.mockResolvedValue({ canceled: false, filePaths: [file] }); await extras.importDictionary();
  expect(await extras.lookup("test", false)).toMatchObject({ source: "local" });
  expect(await extras.lookup("test", true)).toMatchObject({ source: "online", definitions: ["A trial."] });
  await extras.lookup("TEST", true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await expect(extras.lookup("星海", true)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("stores a font behind an opaque resource ID and includes it, the dictionary and presets in snapshots", async () => {
  const font = join(root, "sample.ttf");
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32BE(0x00010000); bytes.writeUInt16BE(1, 4);
  bytes.write("test", 12); bytes.writeUInt32BE(28, 20); bytes.writeUInt32BE(4, 24);
  await writeFile(font, bytes);
  picker.mockResolvedValue({ canceled: false, filePaths: [font] });
  const entry = (await extras.importFont())!;
  expect(extras.fontResponse(new Request(`reader-resource://font/${entry.id}`)).headers.get("Cache-Control")).toBe("no-store");
  expect(Buffer.from(await extras.fontResponse(new Request(`reader-resource://font/${entry.id}`)).arrayBuffer())).toEqual(bytes);
  expect(extras.fontResponse(new Request("reader-resource://font/reader.db")).status).toBe(404);
  expect(extras.fontResponse(new Request(`reader-resource://font/${entry.id}?file=secret`)).status).toBe(404);
  const dictionary = join(root, "dict.json");
  await writeFile(dictionary, '{"example":"A sample"}');
  picker.mockResolvedValue({ canceled: false, filePaths: [dictionary] }); await extras.importDictionary();
  extras.savePreset("custom", { ...DefaultReadingAppearance, customFontId: entry.id });
  const snapshot = join(root, "snapshot.db");
  await exportLibraryBackup(opened, snapshot, {});
  const restoredRoot = join(root, "restored");
  restoreLibraryIntoEmptyProfile(snapshot, restoredRoot);
  const restored = openDatabase(restoredRoot);
  try {
    const service = new ReaderExtrasService(restored.db);
    expect(service.presets()[0]?.appearance.customFontId).toBe(entry.id);
    expect(await service.lookup("example", false)).toMatchObject({ definitions: ["A sample"] });
    expect(Buffer.from(await service.fontResponse(new Request(`reader-resource://font/${entry.id}`)).arrayBuffer())).toEqual(await readFile(font));
  } finally { restored.close(); }
  extras.removeFont(entry.id);
  expect(extras.fontResponse(new Request(`reader-resource://font/${entry.id}`)).status).toBe(404);
});

it("rejects corrupt font table bounds without saving metadata", async () => {
  const file = join(root, "corrupt.ttf");
  const bytes = Buffer.alloc(28); bytes.writeUInt32BE(0x00010000); bytes.writeUInt16BE(1, 4); bytes.writeUInt32BE(2000, 20);
  await writeFile(file, bytes);
  picker.mockResolvedValue({ canceled: false, filePaths: [file] });
  await expect(extras.importFont()).rejects.toThrow();
  expect(opened.db.prepare("SELECT key FROM settings WHERE key GLOB 'readerFont:*'").all()).toHaveLength(0);
});
