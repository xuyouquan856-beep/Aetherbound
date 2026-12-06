import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { quickFingerprint } from "../../src/backend/library/fingerprint.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";

test("organizes selected books, saves catalog details and merges copies with their records", async () => {
  const root = await mkdtemp(join(tmpdir(), "aetherbound-library-"));
  const profile = join(root, "profile");
  const cover = join(root, "cover.png");
  const title = "保留这本书";
  const duplicateTitle = "原件副本";
  const original = `${title}\n\n这一页的内容完全相同。`;
  const firstPath = join(root, "first.txt");
  const secondPath = join(root, "second.txt");
  const opened = openDatabase(profile);
  let bookId: string;
  let duplicateId: string;
  try {
    await writeFile(cover, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
    await writeFile(firstPath, original);
    await writeFile(secondPath, `${duplicateTitle}\n\n这次最初是不同的正文。`);
    const library = new LibraryService(opened.db);
    bookId = (await library.importTxt(firstPath)).id;
    duplicateId = (await library.importTxt(secondPath)).id;
    await writeFile(secondPath, original);
    const facts = await quickFingerprint(secondPath);
    opened.db.prepare(`UPDATE book_sources SET quick_fingerprint=?, file_size=?, modified_at=?,
      full_content_hash=NULL, full_content_hash_algorithm=NULL WHERE book_id=?`)
      .run(facts.fingerprint, facts.fileSize, facts.modifiedAt, duplicateId);
    new ReadingRecordsService(opened.db).save({
      kind: "quote", bookId: duplicateId, bookTitle: duplicateTitle, author: null,
      text: "一条随书保留的摘录", note: "", color: "green", tags: ["保留"],
      location: null, enabled: false, pinned: false,
    });
  } finally { opened.close(); }

  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, cover);
    await page.evaluate(async () => {
      const collection = await window.readerApi.collections.create("共同珍藏");
      await window.readerApi.collections.addBooks(collection.id, (await window.readerApi.library.list()).map(book => book.id));
    });
    await page.reload();
    await page.getByRole("button", { name: "全部书籍", exact: true }).click();

    await page.getByRole("button", { name: `管理《${title}》` }).click();
    const details = page.getByRole("dialog", { name: title });
    await details.getByLabel("编辑作者").fill("林舟");
    await details.getByLabel("编辑系列").fill("海边故事");
    await details.getByLabel("编辑标签").fill("待整理，海风");
    await details.getByRole("button", { name: "保存信息" }).click();
    await expect(details.getByText("书目信息已保存")).toBeVisible();
    await details.getByRole("button", { name: "更换封面" }).click();
    const coverImage = details.getByAltText(`《${title}》封面`);
    await expect(coverImage).toHaveAttribute("src", /\/custom-cover$/);
    await expect.poll(() => coverImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
    await details.getByRole("button", { name: "关闭书籍详情" }).click();

    await page.getByRole("button", { name: "编辑书架" }).click();
    await page.getByRole("button", { name: "全选当前结果" }).click();
    await page.getByRole("button", { name: "批量标签" }).click();
    const tags = page.getByRole("dialog", { name: "管理 2 本书的标签" });
    await tags.getByRole("textbox").fill("同批");
    await tags.getByRole("button", { name: "添加标签" }).click();
    await expect(tags).toHaveCount(0);
    await page.getByRole("button", { name: "移出珍藏", exact: true }).click();
    const collections = page.getByRole("dialog", { name: "移出珍藏" });
    await collections.getByRole("checkbox", { name: /共同珍藏/ }).check();
    await collections.getByRole("button", { name: "移出所选珍藏" }).click();
    await expect(collections).toHaveCount(0);
    expect(await page.evaluate(async () => (await window.readerApi.collections.list())[0]?.bookCount)).toBe(0);
    const edit = page.getByRole("button", { name: "编辑书架" });
    if (await edit.isVisible()) {
      await edit.click();
      await page.getByRole("button", { name: "全选当前结果" }).click();
    }
    await page.getByRole("button", { name: "标为已读" }).click();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.library.list()).every(book => book.finished))).toBe(true);

    await page.getByRole("button", { name: "查找重复书目" }).click();
    const duplicates = page.getByRole("dialog", { name: "重复书目" });
    await duplicates.getByRole("radio", { name: new RegExp(title) }).check();
    await duplicates.getByRole("button", { name: "合并书目" }).click();
    await expect(duplicates.getByText("未找到内容完全相同的书目。")).toBeVisible();
    const books = await page.evaluate(() => window.readerApi.library.list());
    expect(books).toMatchObject([{ id: bookId, title, author: "林舟", seriesName: "海边故事", tags: expect.arrayContaining(["待整理", "海风", "同批"]), finished: true }]);
    expect(await page.evaluate(() => window.readerApi.records!.list({ kind: "quote" })))
      .toMatchObject([{ bookId, text: "一条随书保留的摘录", tags: ["保留"] }]);
    expect(await readFile(firstPath, "utf8")).toBe(original);
    expect(await readFile(secondPath, "utf8")).toBe(original);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
