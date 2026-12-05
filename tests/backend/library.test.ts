import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { LibraryAdmissionService } from "../../src/backend/library/library-admission-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";
import { OriginalRecycleJournal } from "../../src/backend/library/recycle-original.js";

const cleanup: string[] = [];
afterEach(async () => Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true }))));

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "reader-library-"));
  cleanup.push(root);
  const opened = openDatabase(root);
  const service = new LibraryService(opened.db);
  return { root, opened, service };
}

describe("TXT library import", () => {
  it("keeps edited metadata when decoding an already imported file again", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "encoding.txt");
      await writeFile(source, "Embedded title\nAuthor: Embedded author\n\nText");
      const book = await service.importTxt(source);
      service.updateBookMetadata(book.id, { title: "Shelf title", author: null });

      await expect(service.importTxt(source, undefined, "utf-8")).resolves.toMatchObject({
        id: book.id, title: "Shelf title", author: null,
      });
    } finally { opened.close(); }
  });

  it("refreshes an automatically derived author while preserving a manually edited title", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "encoding.txt");
      await writeFile(source, "Embedded title\nAuthor: Café\n\nText");
      const book = await service.importTxt(source, undefined, "gb18030");
      expect(book.author).not.toBe("Café");
      service.updateBookMetadata(book.id, { title: "Shelf title", author: book.author });

      await expect(service.importTxt(source, undefined, "utf-8")).resolves.toMatchObject({
        id: book.id, title: "Shelf title", author: "Café",
      });
    } finally { opened.close(); }
  });

  it("preserves the original chapter locator when a missing file is relinked", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "original.txt");
      const relocated = join(root, "relocated.txt");
      await writeFile(source, "旧书\n\n第一章 开始\n第一段\n第二章 重见\n第二段");
      const book = await service.importTxt(source);
      const before = service.getSourceForBook(book.id);
      const chapter = (await service.readDocument(book.id)).chapters.find(item => item.title === "第二章 重见")!;
      await rename(source, relocated);
      await service.replaceSource(book.id, relocated);
      expect(service.getSourceForBook(book.id)).toMatchObject({ sourcePath: relocated, sourceRevision: before.sourceRevision });
      await expect(service.getChapter(book.id, chapter.id)).resolves.toMatchObject({ text: expect.stringContaining("第二段") });
    } finally { opened.close(); }
  });

  it("removes application records while preserving the original source file", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "removable.txt");
    await writeFile(source, "可移出的书\n\n# 第一章\n正文", "utf8");
    const book = await service.importTxt(source);
    const revision = service.getSourceForBook(book.id).sourceRevision;
    const now = new Date().toISOString();
    const location = {
      locatorVersion: 1,
      sourceRevision: revision,
      format: "txt",
      primary: { kind: "txt", chapterId: "chapter-0", characterOffset: 3 },
      progression: { resource: 0.2, total: 0.2 },
      text: { exact: "正文", prefix: "", suffix: "" },
    };
    opened.db.prepare("INSERT INTO reading_progress VALUES (?,1,?,?,?)")
      .run(book.id, JSON.stringify(location), revision, now);
    opened.db.prepare("INSERT INTO reading_sessions VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run("session-1", book.id, revision, "closed", now, now, now, null, null, null);

    await expect(service.removeBooks([book.id, "missing-book"])).resolves.toEqual({ removed: 1 });

    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM books").get()).toEqual({ count: 0 });
    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM book_sources").get()).toEqual({ count: 0 });
    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM reading_progress").get()).toEqual({ count: 0 });
    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM reading_sessions").get()).toEqual({ count: 0 });
    expect((await stat(source)).isFile()).toBe(true);
    opened.close();
  });

  it("moves the original file to the recycle bin only when requested", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "remove-original.txt");
    const recycled = join(root, "recycled.txt");
    await writeFile(source, "要删除的书\n正文", "utf8");
    const imported = await service.importTxt(source);

    const result = await service.removeBooks([imported.id], {
      deleteOriginal: true,
      moveToTrash: async (path) => { await rename(path, recycled); },
    });
    expect(result).toEqual({ removed: 1 });
    await expect(stat(source)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await stat(recycled)).isFile()).toBe(true);
    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM books").get()).toEqual({ count: 0 });
    opened.close();
  });

  it("keeps the book when the original file cannot be moved to the recycle bin", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "keep-original.txt");
    await writeFile(source, "保留的书\n正文", "utf8");
    const imported = await service.importTxt(source);

    await expect(service.removeBooks([imported.id], {
      deleteOriginal: true,
      moveToTrash: async () => { throw new Error("recycle bin unavailable"); },
    })).resolves.toEqual({ removed: 0, failedToDelete: 1 });
    expect((await stat(source)).isFile()).toBe(true);
    expect(opened.db.prepare("SELECT COUNT(*) AS count FROM books").get()).toEqual({ count: 1 });
    opened.close();
  });

  it("keeps a replacement file and the book when the registered original changed", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "replacement.txt");
      await writeFile(source, "登记的原始书籍。");
      const book = await service.importTxt(source);
      await writeFile(source, "另一部无关著作。");
      let calledTrash = false;
      await expect(service.removeBooks([book.id], {
        deleteOriginal: true,
        moveToTrash: async () => { calledTrash = true; },
      })).resolves.toEqual({ removed: 0, failedToDelete: 1 });
      expect(calledTrash).toBe(false);
      expect(await service.listBooks()).toHaveLength(1);
      expect((await stat(source)).isFile()).toBe(true);
    } finally { opened.close(); }
  });

  it("keeps the new source and progress if the book changes before a recycle commits", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "old.txt");
      const replacement = join(root, "new.txt");
      await writeFile(source, "旧版\n\n第一章");
      await writeFile(replacement, "新版\n\n另一章");
      const book = await service.importTxt(source);
      let newRevision: string | undefined;
      const removal = await service.removeBooks([book.id], { deleteOriginal: true, moveToTrash: async path => {
        await rename(path, join(root, "recycled.txt"));
        await service.replaceSource(book.id, replacement);
        newRevision = service.getSourceForBook(book.id).sourceRevision;
        opened.db.prepare("INSERT INTO reading_progress VALUES (?,1,?,?,?)")
          .run(book.id, "{}", newRevision, "now");
      } });
      expect(removal).toEqual({ removed: 0, failedToDelete: 1 });
      expect(service.getSourceForBook(book.id).sourcePath).toBe(replacement);
      expect(opened.db.prepare("SELECT source_revision FROM reading_progress").pluck().get()).toBe(newRevision);
    } finally { opened.close(); }
  });

  it("recovers interrupted staging on reopening the library", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "interrupted.txt");
    await writeFile(source, "中断仍保留正文");
    const book = await service.importTxt(source);
    const recorded = service.getSourceForBook(book.id);
    const entry = (await new OriginalRecycleJournal(root).begin(recorded))!;
    const holding = join(root, `.aetherbound-recycle-${entry.operation}`);
    await mkdir(holding);
    await rename(source, join(holding, "interrupted.txt"));
    opened.close();
    const reopened = openDatabase(root);
    try {
      const library = new LibraryService(reopened.db);
      await expect(library.recoverRecycledOriginals()).resolves.toEqual([]);
      await expect(readFile(source, "utf8")).resolves.toBe("中断仍保留正文");
      expect(library.getSourceForBook(book.id).sourceRevision).toBe(recorded.sourceRevision);
      await expect(stat(holding)).rejects.toHaveProperty("code", "ENOENT");
    } finally { reopened.close(); }
  });

  it("recovers to a separate file when rollback would overwrite a different file", async () => {
    const { root, opened, service } = await setup();
    try {
      const source = join(root, "occupied.txt");
      const body = "原书\n\n自己的正文";
      await writeFile(source, body);
      const book = await service.importTxt(source);
      const revision = service.getSourceForBook(book.id).sourceRevision;
      const recoveries: string[] = [];
      const result = await service.removeBooks([book.id], { deleteOriginal: true,
        moveToTrash: async () => {
          await writeFile(source, "另一份文件", { flag: "wx" });
          throw new Error("recycle declined");
        },
        onRecovery: recovery => recoveries.push(recovery.path),
      });
      expect(result).toEqual({ removed: 0, failedToDelete: 1 });
      expect(recoveries).toHaveLength(1);
      expect(service.getSourceForBook(book.id)).toMatchObject({ sourcePath: recoveries[0], sourceRevision: revision });
      await expect(readFile(source, "utf8")).resolves.toBe("另一份文件");
      expect((await service.readDocument(book.id)).text).toBe(body);
    } finally { opened.close(); }
  });

  it("imports atomically and never returns a source path", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "book.txt");
    await writeFile(source, "书名\n作者[https://example.invalid]\n\n# 第1话 开始\n正文\n# 第2话 继续\n正文", "utf8");
    const imported = await service.importTxt(source);
    expect(imported.title).toBe("书名");
    expect(imported.author).toBe("作者");
    expect(JSON.stringify(imported)).not.toContain(source);
    expect(await service.listBooks()).toHaveLength(1);
    opened.close();
  });

  it("reuses a logical book when identical content is moved", async () => {
    const { root, opened, service } = await setup();
    const firstPath = join(root, "one.txt");
    const movedPath = join(root, "two.txt");
    await writeFile(firstPath, "书名\n\n正文", "utf8");
    await writeFile(movedPath, await readFile(firstPath));
    const first = await service.importTxt(firstPath);
    const second = await service.importTxt(movedPath);
    expect(second.id).toBe(first.id);
    expect(await service.listBooks()).toHaveLength(1);
    opened.close();
  });

  it("relinks a moved TXT admitted through the bulk importer without changing its revision", async () => {
    const { root, opened, service } = await setup();
    try {
      const original = join(root, "before.txt");
      const moved = join(root, "after.txt");
      await writeFile(original, "书名\n\n正文");
      const book = await service.importTxt(original);
      const revision = service.getSourceForBook(book.id).sourceRevision;
      await rename(original, moved);
      const admitted = await new LibraryAdmissionService(opened.db).admitTxt(moved);
      expect(admitted.id).toBe(book.id);
      expect(service.getSourceForBook(book.id)).toMatchObject({ sourcePath: moved, sourceRevision: revision });
      expect((await service.readDocument(book.id)).text).toContain("正文");
    } finally { opened.close(); }
  });

  it("creates a new source revision when a known path changes", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "book.txt");
    await writeFile(source, "书名\n\n正文", "utf8");
    const book = await service.importTxt(source);
    const firstRevision = service.getSourceForBook(book.id).sourceRevision;
    await writeFile(source, "书名\n\n正文已改变", "utf8");
    await service.importTxt(source);
    expect(service.getSourceForBook(book.id).sourceRevision).not.toBe(firstRevision);
    opened.close();
  });

  it("leaves no rows after an invalid binary import", async () => {
    const { root, opened, service } = await setup();
    const source = join(root, "bad.txt");
    await writeFile(source, Buffer.from([0, 1, 0, 2, 0, 3, 0, 4]));
    await expect(service.importTxt(source)).rejects.toThrow(/TXT_ENCODING_UNCERTAIN/);
    expect(await service.listBooks()).toEqual([]);
    opened.close();
  });
});
