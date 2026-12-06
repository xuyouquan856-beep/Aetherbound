import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { openDatabase, restoreLibraryIntoEmptyProfile } from "../../src/backend/storage/database.js";
import { exportLibraryBackup, stageLibraryRestore } from "../../src/backend/storage/library-backup.js";
import { SettingsRepository } from "../../src/backend/storage/settings-repository.js";
import { DefaultTxtPreferences, type TxtPreferences } from "../../src/shared/txt-chapter-rule.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";
import { BookRepository } from "../../src/backend/storage/book-repository.js";

it("restores a validated snapshot at next open and preserves the replaced database", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-backup-"));
  const profile = join(root, "profile");
  const backup = join(root, "backup.db");
  let opened = openDatabase(profile);
  try {
    const writeTitle = (title: string) => opened.db.prepare("INSERT OR REPLACE INTO books(id,format,title,created_at,updated_at) VALUES ('book','txt',?,'now','now')").run(title);
    writeTitle("原书库");
    const preferences: TxtPreferences = { ...DefaultTxtPreferences, rule: { preset: "numbered" } };
    new SettingsRepository(opened.db).saveTxtPreferences("book", preferences);
    new SettingsRepository(opened.db).saveReducedMotion(true);
    new SettingsRepository(opened.db).saveCompanion({ pinned: true, opacity: 75, minimal: true, bossKey: "Ctrl+Alt+F8", bossEnabled: true });
    const readingRecord = new ReadingRecordsService(opened.db).save({
      bookId: "book", bookTitle: "原书库", author: null, kind: "quote", text: "旧书原句",
      note: "", color: "purple", tags: ["备份"], location: null, pinned: false, enabled: false,
    });
    const cover = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const bookRepository = new BookRepository(opened.db);
    bookRepository.setCustomCover("book", "custom-cover-1", cover);
    bookRepository.setTags("book", ["测试书签"]);
    await exportLibraryBackup(opened, backup, { "aetherbound.library.motion": "off" });
    new SettingsRepository(opened.db).saveTxtPreferences("book", null);
    new SettingsRepository(opened.db).saveReducedMotion(false);
    bookRepository.clearCustomCover("book");
    bookRepository.setTags("book", []);
    writeTitle("后来编辑");
    await stageLibraryRestore(opened, backup, { "aetherbound.library.motion": "on" });
    expect(opened.db.prepare("SELECT title FROM books").pluck().get()).toBe("后来编辑");
    opened.close();
    opened = openDatabase(profile);
    expect(new SettingsRepository(opened.db).getTxtPreferences("book")).toEqual(preferences);
    expect(new SettingsRepository(opened.db).getReducedMotion()).toBe(true);
    expect(new SettingsRepository(opened.db).getCompanion()).toMatchObject({ pinned: true, opacity: 75, minimal: true, bossKey: "Ctrl+Alt+F8", bossEnabled: true });
    expect(new ReadingRecordsService(opened.db).get(readingRecord.id)).toEqual(readingRecord);
    expect(new BookRepository(opened.db).getCustomCover("book", "custom-cover-1")).toEqual(cover);
    expect(opened.db.prepare("SELECT tags_json FROM book_tags WHERE book_id='book'").pluck().get()).toBe('["测试书签"]');
    expect(opened.db.prepare("SELECT title FROM books").pluck().get()).toBe("原书库");
    expect(opened.db.prepare("SELECT value_json FROM settings WHERE key='restoredLocalPreferences'").pluck().get()).toBe('{"aetherbound.library.motion":"off"}');
    const backups = await readdir(join(profile, "backups"));
    expect(backups).toEqual([expect.stringMatching(/^reader-before-restore-/)]);
    const rollback = new Database(join(profile, "backups", backups[0]!), { readonly: true });
    try {
      expect(rollback.prepare("SELECT title FROM books").pluck().get()).toBe("后来编辑");
      expect(rollback.prepare("SELECT value_json FROM settings WHERE key='restoredLocalPreferences'").pluck().get()).toBe('{"aetherbound.library.motion":"on"}');
    } finally { rollback.close(); }
  } finally {
    if (opened.db.open) opened.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("recovers into a separate profile while preserving the unreadable library", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-isolated-recovery-"));
  try {
    const existing = join(root, "broken");
    await mkdir(existing);
    const original = join(existing, "reader.db");
    await writeFile(original, "unreadable original");
    const healthy = openDatabase(join(root, "healthy"));
    const backup = join(root, "backup.db");
    try {
      healthy.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('book','txt','保留书目','now','now')").run();
      exportLibraryBackup(healthy, backup, {});
    } finally { healthy.close(); }
    const target = join(root, "recovery");
    restoreLibraryIntoEmptyProfile(backup, target);
    const recovered = openDatabase(target);
    try {
      expect(recovered.db.prepare("SELECT title FROM books").pluck().get()).toBe("保留书目");
    } finally { recovered.close(); }
    expect(await readFile(original, "utf8")).toBe("unreadable original");
    expect(() => restoreLibraryIntoEmptyProfile(backup, existing)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects a snapshot with a missing cleanup trigger before scheduling restore", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-incomplete-schema-"));
  const opened = openDatabase(join(root, "live"));
  try {
    const snapshot = join(root, "snapshot.db");
    exportLibraryBackup(opened, snapshot, {});
    const copy = new Database(snapshot);
    try { copy.exec("DROP TRIGGER book_content_fts_cleanup"); }
    finally { copy.close(); }
    expect(() => stageLibraryRestore(opened, snapshot, {})).toThrow(/触发器/);
    expect(await readdir(opened.dataRoot)).not.toContain("reader.pending-restore.db");
  } finally {
    opened.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects restored identifiers reserved by Windows", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-reserved-id-"));
  const opened = openDatabase(join(root, "live"));
  try {
    const snapshot = join(root, "snapshot.db");
    opened.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('NUL','epub','书','now','now')").run();
    exportLibraryBackup(opened, snapshot, {});
    expect(() => stageLibraryRestore(opened, snapshot, {})).toThrow(/无效的书籍标识/);
    expect(await readdir(opened.dataRoot)).not.toContain("reader.pending-restore.db");
  } finally {
    opened.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("restores a snapshot into a nested profile and keeps a rollback copy", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-long-"));
  const profile = join(root, "a".repeat(62), "b".repeat(54));
  const snapshot = join(root, "snap.db");
  let opened = openDatabase(profile);
  try {
    opened.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('original','txt','原书','now','now')").run();
    exportLibraryBackup(opened, snapshot, {});
    opened.db.prepare("DELETE FROM books").run();
    stageLibraryRestore(opened, snapshot, {});
    opened.close();
    opened = openDatabase(profile);
    expect(opened.db.prepare("SELECT title FROM books").pluck().get()).toBe("原书");
    expect(await readdir(join(profile, "backups"))).toHaveLength(1);
  } finally {
    if (opened.db.open) opened.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.each([210, 220, 235])("restores a %i-character profile and opens its rollback in place", async length => {
  const root = await mkdtemp(join(tmpdir(), "reader-path-budget-"));
  const parent = join(root, "a".repeat(70));
  const profile = join(parent, "b".repeat(length - parent.length - 1));
  const snapshot = join(root, "snapshot.db");
  let opened = openDatabase(profile);
  try {
    opened.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('book','txt','before','now','now')").run();
    exportLibraryBackup(opened, snapshot, {});
    opened.db.prepare("UPDATE books SET title='after'").run();
    stageLibraryRestore(opened, snapshot, { local: "pre-restore" });
    opened.close();
    opened = openDatabase(profile);
    expect(opened.db.prepare("SELECT title FROM books").pluck().get()).toBe("before");
    const backupFiles = (await readdir(profile)).filter(name => /^[0-9a-f]{6}\.db$/.test(name));
    expect(backupFiles).toHaveLength(1);
    const rollback = new Database(join(profile, backupFiles[0]!), { readonly: true, fileMustExist: true });
    try {
      expect(rollback.prepare("SELECT title FROM books").pluck().get()).toBe("after");
      expect(rollback.pragma("quick_check", { simple: true })).toBe("ok");
    } finally { rollback.close(); }
  } finally {
    if (opened.db.open) opened.close();
    if (!root.startsWith(join(tmpdir(), "reader-path-budget-"))) throw new Error("Unexpected test root");
    await rm(root, { recursive: true, force: true });
  }
});
