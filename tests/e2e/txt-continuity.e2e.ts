import { test, expect, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";
import { ProgressRepository } from "../../src/backend/storage/progress-repository.js";
import { createTxtLocator, indexTxtCodePoints } from "../../src/formats/txt/locator.js";

async function openBook(page: Page) {
  await page.waitForURL(url => url.protocol === "reader-app:");
  await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: "打开《续读测试》" }).click();
  await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");
}

test("restores a late position in a 10 MB TXT without chapter headings", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-large-txt-"));
  const profile = join(root, "profile");
  const path = join(root, "续读测试.txt");
  const paragraph = "长风吹过山间，雨水落在窗边。".repeat(26) + "\n";
  const needle = "海风收起今夜的信笺";
  const prefix = "续读测试\n\n" + paragraph.repeat(10_000);
  const text = prefix + needle + "\n" + paragraph.repeat(50);
  expect(Buffer.byteLength(text)).toBeGreaterThan(10 * 1024 * 1024);
  let app: ElectronApplication | undefined;
  try {
    await writeFile(path, text);
    const opened = openDatabase(profile);
    try {
      const library = new LibraryService(opened.db);
      const book = await library.importTxt(path);
      const document = await library.readDocument(book.id);
      expect(document.chapters).toHaveLength(1);
      const points = indexTxtCodePoints(text);
      const location = createTxtLocator({
        chapter: document.chapters[0]!, chapterText: text, characterOffset: prefix.length,
        points, sourceRevision: document.sourceRevision, totalProgression: prefix.length / points.length,
      });
      new ProgressRepository(opened.db).save(book.id, location, new Date().toISOString());
    } finally {
      opened.close();
    }
    app = await electron.launch({
      args: [resolve("out/main/index.js")],
      env: { ...process.env, READER_DATA_ROOT: profile },
    });
    const page = await app.firstWindow();
    await openBook(page);
    await expect(page.getByText(needle, { exact: true })).toBeInViewport();
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("a height-only window resize recomputes the TXT page extent", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-txt-height-"));
  const profile = join(root, "profile");
  const book = join(root, "续读测试.txt");
  await writeFile(book, "续读测试\n\n" + Array.from({ length: 1120 }, (_, index) =>
    `段落${index + 1}。长风吹过山间，雨水落在窗边。`.repeat(5)).join("\n\n"));
  const opened = openDatabase(profile);
  try { await new LibraryService(opened.db).importTxt(book); } finally { opened.close(); }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 450));
    await page.waitForURL(url => url.protocol === "reader-app:");
    await page.evaluate(async () => window.readerApi.settings.updateAppearance({
      ...await window.readerApi.settings.getAppearance(), txtFlow: "paginated", txtColumns: "double",
    }));
    await page.reload();
    await openBook(page);
    const scroller = page.getByTestId("reading-scroller");
    const before = await scroller.evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
    for (const ratio of [0.7, 0.95]) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 450));
      await expect.poll(() => scroller.evaluate(element => element.clientHeight)).toBe(before.height);
      await scroller.evaluate((element, value) => {
        element.scrollLeft = Math.floor((element.scrollWidth / element.clientWidth - 1) * value) * element.clientWidth;
        element.dispatchEvent(new Event("scroll"));
      }, ratio);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 950));
      await expect.poll(() => scroller.evaluate(element => element.clientHeight)).toBeGreaterThan(before.height + 150);
      expect(await scroller.evaluate(element => element.clientWidth)).toEqual(before.width);
      await expect.poll(() => scroller.evaluate(element => {
        const last = element.querySelector("[data-txt-block]:last-child")!;
        const textEnd = Math.max(...Array.from(last.getClientRects(), rect => rect.right))
          - element.getBoundingClientRect().left + element.scrollLeft;
        return (element.scrollWidth - textEnd) / element.clientWidth;
      })).toBeLessThan(1);
    }
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("TXT locates the exact line in a long paragraph and returns to the preceding chapter end", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-txt-anchors-"));
  const profile = join(root, "profile");
  const bookPath = join(root, "续读测试.txt");
  const needle = "海风收起今夜的信笺";
  await writeFile(bookPath, `第一章\n${"正文".repeat(8000)}${needle}${"继续".repeat(1000)}\n第二章\n第二章的内容。`);
  const opened = openDatabase(profile);
  try {
    const library = new LibraryService(opened.db);
    const book = await library.importTxt(bookPath);
    const document = await library.readDocument(book.id);
    const chapter = document.chapters[0];
    const text = document.text.slice(chapter.startOffset, chapter.endOffset);
    const middle = createTxtLocator({ sourceRevision: library.getSourceForBook(book.id).sourceRevision,
      chapter, chapterText: text, characterOffset: 7500, totalProgression: 0.4 });
    new ProgressRepository(opened.db).save(book.id, middle, new Date().toISOString());
  } finally { opened.close(); }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForURL(url => url.protocol === "reader-app:");
    await page.evaluate(async () => window.readerApi.settings.updateAppearance({
      ...await window.readerApi.settings.getAppearance(), txtFlow: "scrolled",
    }));
    await page.reload();
    await openBook(page);
    const scroller = page.getByTestId("reading-scroller");
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(500);
    await page.getByRole("button", { name: "阅读工具" }).click();
    await page.getByRole("button", { name: "书内搜索", exact: true }).click();
    await page.getByLabel("搜索本书正文").fill(needle);
    await page.getByRole("button", { name: "查找", exact: true }).click();
    await page.locator(".reader-search-result").filter({ hasText: needle }).click();
    await expect.poll(() => scroller.evaluate((element, search) => {
      const text = Array.from(element.querySelectorAll("[data-txt-block]"))
        .find(node => node.textContent?.includes(search))!.firstChild!;
      const offset = text.textContent!.indexOf(search);
      const range = document.createRange();
      range.setStart(text, offset);
      range.setEnd(text, offset + search.length);
      const rect = range.getBoundingClientRect();
      const viewport = element.getBoundingClientRect();
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom;
    }, needle)).toBe(true);

    await page.getByRole("button", { name: "关闭阅读导航" }).click();
    await expect(page.getByRole("complementary", { name: "阅读导航" })).toBeHidden();
    await scroller.evaluate(element => element.scrollTo({ top: element.scrollHeight, behavior: "instant" }));
    await page.getByRole("button", { name: "下一页" }).click();
    await expect(page.locator(".reader-chapter-sr")).toHaveText("第二章");
    await page.getByRole("button", { name: "上一页" }).click();
    await expect(page.locator(".reader-chapter-sr")).toHaveText("第一章");
    await expect.poll(() => scroller.evaluate(element =>
      element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

for (const paginated of [true, false]) test(`TXT ${paginated ? "paginated" : "scrolled"} reading resumes after native close`, async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-txt-continuity-"));
  const profile = join(root, "profile");
  const book = join(root, "续读测试.txt");
  await writeFile(book, "续读测试\n\n" + Array.from({ length: 320 }, (_, index) =>
    `第${index + 1}段。灯火照在窗上，门外的路沿河而去。长风穿过狭窄的街巷，桥边的书屋依然亮着。`).join("\n\n"));
  let app: ElectronApplication | undefined;
  const launch = () => electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    app = await launch();
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow, dialog }, file) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1280, 800);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file], bookmarks: [] });
    }, book);
    await page.waitForURL(url => url.protocol === "reader-app:");
    await page.evaluate(async (paging) => {
      const api = window.readerApi;
      await api.settings.updateAppearance({ ...await api.settings.getAppearance(), txtFlow: paging ? "paginated" : "scrolled", txtColumns: "double" });
      await api.library.importFiles();
    }, paginated);
    await page.reload();
    await openBook(page);
    const scroller = page.getByTestId("reading-scroller");
    if (paginated) {
      await expect(scroller).toHaveAttribute("data-flow", "paginated");
      let lastProgress = 0;
      for (let turn = 0; turn < 5; turn++) {
        await page.getByRole("button", { name: "下一页" }).click();
        const progress = async () => Number((await page.getByTestId("reader-hints").innerText()).match(/(\d+)%/)?.[1] ?? 0);
        await expect.poll(progress, { timeout: 3000 }).toBeGreaterThan(lastProgress);
        lastProgress = await progress();
        const clipped = await scroller.evaluate(element => {
          const viewport = element.getBoundingClientRect();
          return [...element.querySelectorAll("[data-txt-block]")].some(node =>
            [...node.getClientRects()].some(rect => rect.left < viewport.left - 1 && rect.right > viewport.left + 1));
        });
        expect(clipped).toBe(false);
      }
    }
    const oldPosition = await scroller.evaluate(element => ({
      left: element.scrollLeft, top: element.scrollTop,
    }));
    if (!paginated) {
      await scroller.evaluate(element => {
        element.scrollTo({ top: (element.scrollHeight - element.clientHeight) * 0.7, behavior: "instant" });
        element.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
    }
    const closed = app.waitForEvent("close");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => undefined);
    await closed;
    app = undefined;
    const stored = new Database(join(profile, "reader.db"), { readonly: true });
    try {
      expect(stored.prepare("SELECT state FROM reading_sessions ORDER BY started_at DESC LIMIT 1").pluck().get()).toBe("closed");
      expect(JSON.parse(stored.prepare("SELECT locator_json FROM reading_progress").pluck().get() as string).primary.characterOffset).toBeGreaterThan(0);
    } finally {
      stored.close();
    }
    app = await launch();
    const reopened = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
    await openBook(reopened);
    const resumed = reopened.getByTestId("reading-scroller");
    if (paginated) {
      await expect.poll(() => resumed.evaluate((element, left) => Math.abs(element.scrollLeft - left), oldPosition.left)).toBeLessThan(2);
    } else {
      await expect.poll(() => resumed.evaluate(element => element.scrollTop / (element.scrollHeight - element.clientHeight))).toBeGreaterThan(0.65);
    }
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("the shelf's unread reset survives native close of the suspended reader", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-shelf-reset-"));
  const profile = join(root, "profile");
  const book = join(root, "书架重置.txt");
  await writeFile(book, "书架重置\n\n" + Array.from({ length: 160 }, (_, index) =>
    `第${index + 1}段。灯火照在窗上，门外的路沿河而去。`).join("\n\n"));
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({
      ...(process.env.READER_E2E_EXECUTABLE
        ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [book] }
        : { args: [resolve("out/main/index.js"), book] }),
      env: { ...process.env, READER_DATA_ROOT: profile },
    });
    const page = await app.firstWindow();
    await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");
    await page.getByTestId("reading-scroller").evaluate(element => {
      element.scrollTo({ top: (element.scrollHeight - element.clientHeight) * 0.55, behavior: "instant" });
      element.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => Number((await page.getByTestId("reader-hints").innerText()).match(/(\d+)%/)?.[1] ?? 0))
      .toBeGreaterThan(20);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "全部书籍", exact: true }).click();
    await page.getByRole("button", { name: "打开《书架重置》" }).hover();
    await page.getByRole("button", { name: "管理《书架重置》" }).click();
    await page.getByRole("button", { name: "重置为未读", exact: true }).click();
    await expect(page.getByText("已重置为未读状态")).toBeVisible();
    await app.close();
    app = undefined;
    const stored = new Database(join(profile, "reader.db"), { readonly: true });
    try {
      expect(stored.prepare("SELECT count(*) FROM reading_progress").pluck().get()).toBe(0);
    } finally { stored.close(); }
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
