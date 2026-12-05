import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";
import { createTxtLocator } from "../../src/formats/txt/locator.js";

test("a collection notebook finds a note from another volume and opens the original passage", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-notebook-"));
  const profile = join(root, "profile");
  const opened = openDatabase(profile);
  try {
    const library = new LibraryService(opened.db);
    const records = new ReadingRecordsService(opened.db);
    opened.db.exec("INSERT INTO collections VALUES ('series','星野系列','星野系列','now','now')");
    for (const [position, title] of ["星野第一卷", "星野第二卷", "独立作品"].entries()) {
      const path = join(root, `${title}.txt`);
      await writeFile(path, `${title}\n\n星野回到了海边的旧屋。`);
      const book = await library.importTxt(path);
      if (position < 2) opened.db.prepare("INSERT INTO collection_books VALUES ('series',?,?,'now')").run(book.id, position);
      const document = await library.readDocument(book.id);
      const source = library.getSourceForBook(book.id);
      const location = createTxtLocator({ sourceRevision: source.sourceRevision, chapter: document.chapters[0],
        chapterText: document.text, characterOffset: title.length + 2 });
      records.save({ kind: "note", bookId: book.id, bookTitle: title, author: null,
        note: position === 2 ? "星野的不相关笔记" : `${title}的伏笔`, text: "星野回到了海边的旧屋。",
        location, color: "cyan", enabled: false, pinned: false });
    }
  } finally { opened.close(); }

  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "我的珍藏", exact: true }).click();
    await page.getByRole("button", { name: /打开珍藏《星野系列》/ }).click();
    await page.setViewportSize({ width: 720, height: 520 });
    const workspace = page.locator(".app-shell__page");
    const notebookEntry = page.getByRole("button", { name: "珍藏读书笔记" });
    await notebookEntry.scrollIntoViewIfNeeded();
    await workspace.evaluate(element => { element.scrollTop += 50; });
    await notebookEntry.evaluate((button: HTMLButtonElement) => button.focus({ preventScroll: true }));
    const detailTop = await workspace.evaluate(element => element.scrollTop);
    expect(detailTop).toBeGreaterThan(0);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "返回《星野系列》" })).toBeInViewport();
    await expect(page.getByText("星野第一卷的伏笔")).toBeVisible();
    await expect(page.getByText("星野第二卷的伏笔")).toBeVisible();
    await expect(page.getByText("星野的不相关笔记")).toHaveCount(0);
    await page.getByLabel("搜索摘录").fill("第二卷的伏笔");
    await page.getByRole("button", { name: "跳转原文" }).click();
    const text = page.getByTestId("reading-scroller");
    await expect(text).toContainText("星野第二卷");
    await expect(text).toContainText("星野回到了海边的旧屋。");
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "珍藏读书笔记" })).toBeVisible();
    await expect(page.getByLabel("搜索摘录")).toHaveValue("第二卷的伏笔");
    await page.getByRole("button", { name: "返回《星野系列》" }).click();
    await expect.poll(() => workspace.evaluate(element => element.scrollTop)).toBeCloseTo(detailTop, 0);
    await page.getByRole("button", { name: "管理《星野第一卷》" }).click();
    const membership = page.getByRole("button", { name: /星野系列/ }).and(page.locator("[aria-pressed=true]"));
    await membership.click();
    await expect(membership).toHaveCount(0);
    await page.getByRole("button", { name: "关闭书籍详情" }).click();
    await expect(page.getByRole("button", { name: "管理《星野第一卷》" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "管理《星野第二卷》" })).toBeVisible();
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
