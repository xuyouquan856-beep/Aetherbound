import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { OriginalRecycleJournal } from "../../src/backend/library/recycle-original.js";

it.each(["trigger", "write-lock"])("keeps durable protection when recycling succeeds but SQLite rejects deletion (%s)", async fault => {
  const root = await mkdtemp(join(tmpdir(), "reader-recovery-test-"));
  let opened = openDatabase(root);
  const source = join(root, "original.txt");
  let blocker: Database.Database | undefined;
  try {
    await writeFile(source, "原始正文");
    let library = new LibraryService(opened.db);
    const book = await library.importTxt(source);
    if (fault === "trigger") opened.db.exec("CREATE TRIGGER reject_delete BEFORE DELETE ON books BEGIN SELECT RAISE(ABORT,'injected failure'); END");
    await expect(library.removeBooks([book.id], { deleteOriginal: true, moveToTrash: async path => {
      await rename(path, join(root, "recycled.txt"));
      if (fault === "write-lock") {
        opened.db.pragma("busy_timeout=1");
        blocker = new Database(opened.db.name);
        blocker.exec("BEGIN IMMEDIATE");
      }
    } })).rejects.toThrow(/书目未能移出/);
    blocker?.exec("ROLLBACK");
    blocker?.close();
    await writeFile(source, "无关占位文件");
    expect(() => library.getSourceForBook(book.id)).toThrow(/等待恢复/);
    expect(await readdir(join(root, "recycle-recovery"))).toHaveLength(1);
    // A broken file journal still has an authoritative record in SQLite.
    const file = (await readdir(join(root, "recycle-recovery")))[0]!;
    await writeFile(join(root, "recycle-recovery", file), "{");
    if (fault === "trigger") opened.db.exec("DROP TRIGGER reject_delete");
    opened.close();
    opened = openDatabase(root);
    library = new LibraryService(opened.db);
    expect(await library.recoverRecycledOriginals()).toHaveLength(1);
    await expect(library.readDocument(book.id)).rejects.toThrow(/等待恢复/);
    expect(await readFile(source, "utf8")).toBe("无关占位文件");
  } finally {
    if (blocker?.open) blocker.close();
    if (opened.db.open) opened.close();
    expect(dirname(resolve(root))).toBe(resolve(tmpdir()));
    expect(basename(root)).toMatch(/^reader-recovery-test-/);
    await rm(root, { recursive: true, force: true });
  }
});

it("closes an interrupted committed removal and blocks unidentified damaged legacy recovery", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-recovery-test-"));
  const opened = openDatabase(root);
  try {
    const source = join(root, "original.txt");
    await writeFile(source, "原始正文");
    const library = new LibraryService(opened.db);
    const book = await library.importTxt(source);
    const journal = new OriginalRecycleJournal(root, opened.db);
    const entry = (await journal.begin(library.getSourceForBook(book.id)))!;
    await rename(source, join(root, "recycled.txt"));
    opened.db.transaction(() => {
      opened.db.prepare("DELETE FROM books WHERE id=?").run(book.id);
      journal.commit(entry);
    })();
    expect(await new LibraryService(opened.db).recoverRecycledOriginals()).toEqual([]);
    expect(await readdir(join(root, "recycle-recovery"))).toEqual([]);
    const second = await library.importTxt(join(root, "recycled.txt"));
    const bad = join(root, "recycle-recovery", "00000000-0000-0000-0000-000000000000.json");
    await writeFile(bad, "{");
    const restricted = new LibraryService(opened.db);
    expect(await restricted.recoverRecycledOriginals()).toHaveLength(1);
    expect(() => restricted.getSourceForBook(second.id)).toThrow(/等待恢复/);
    await rm(bad);
    expect(await restricted.recoverRecycledOriginals()).toEqual([]);
    expect(restricted.getSourceForBook(second.id)).toBeDefined();
  } finally {
    opened.close();
    expect(dirname(resolve(root))).toBe(resolve(tmpdir()));
    expect(basename(root)).toMatch(/^reader-recovery-test-/);
    await rm(root, { recursive: true, force: true });
  }
});
