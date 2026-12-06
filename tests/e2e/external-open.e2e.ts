import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test, _electron as electron } from "@playwright/test";
import { createEpubFixture } from "./fixtures/epub-fixture.js";

const execFileAsync = promisify(execFile);

function launchOptions(root: string) {
  const installed = process.env.READER_E2E_EXECUTABLE;
  return {
    executablePath: installed ? resolve(installed) : createRequire(import.meta.url)("electron") as string,
    entry: installed ? [] : [resolve("out/main/index.js")],
    env: { ...process.env, READER_DATA_ROOT: join(root, "profile") },
  };
}

test("cold TXT and warm EPUB arguments open in the same reader and preserve the originals", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-open-with-"));
  const txt = join(root, "外部 打开.txt");
  const content = "外部打开书\n\n这是首次启动时传入的正文。";
  await writeFile(txt, content);
  const epub = await createEpubFixture(root);
  const originalEpub = await readFile(epub);
  const { executablePath, entry, env } = launchOptions(root);
  const application = await electron.launch({ executablePath, args: [...entry, txt], env });
  try {
    const window = await application.firstWindow();
    await expect(window.getByTestId("reading-scroller")).toContainText("这是首次启动时传入的正文。");
    await execFileAsync(executablePath, [...entry, epub], { env, timeout: 8_000 });
    await expect(window.frameLocator('iframe[title="EPUB 正文"]').locator("html")).toHaveAttribute("data-ready", "true");
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    expect(await readFile(txt, "utf8")).toBe(content);
    expect(await readFile(epub)).toEqual(originalEpub);
    await window.reload();
    await expect(window.getByRole("button", { name: "全部书籍", exact: true })).toBeVisible();
  } finally {
    await application.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("record links open a quote's source chapter or show its detached excerpt", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-record-link-"));
  const source = join(root, "行路记.txt");
  const first = "这段原文只出现在第一章。";
  const excerpt = "铃声越过昏暗的长廊。";
  const detached = "这条独立摘录没有关联书目。";
  await writeFile(source, `行路记\n\n第一章 地图\n${first}\n\n第二章 长廊\n${excerpt}`);
  const { executablePath, entry, env } = launchOptions(root);
  const application = await electron.launch({ executablePath, args: entry, env });
  try {
    const page = await application.firstWindow();
    await page.waitForURL(url => url.protocol === "reader-app:");
    await application.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, source);
    const ids = await page.evaluate(async ({ excerpt, detached }) => {
      const { library, reader, records } = window.readerApi;
      const imported = await library.importFiles();
      if (!records || imported.status !== "completed") throw new Error("Fixture import failed.");
      const result = imported.items[0];
      if (result?.status !== "imported") throw new Error("Fixture was not added to the library.");
      const bookId = result.book.id;
      const details = await reader.open(bookId);
      const chapter = "chapters" in details && details.chapters.find(item => item.title === "第二章 长廊");
      if (!chapter) throw new Error("Expected the quote’s source chapter.");
      const base = { kind: "quote" as const, bookTitle: "行路记", author: null, note: "", color: "cyan" as const, enabled: false, pinned: false };
      const linked = await records.save({ ...base, bookId, text: excerpt, location: {
        locatorVersion: 1, sourceRevision: details.sourceRevision, format: "txt",
        primary: { kind: "txt", chapterId: chapter.id, characterOffset: 0 },
        progression: { resource: 0, total: 0.5 }, text: { exact: chapter.title, prefix: "", suffix: "" },
      } });
      const independent = await records.save({ ...base, bookId: null, text: detached, location: null });
      await reader.closeSession(bookId, details.sessionId, null);
      return { linked: linked.id, independent: independent.id };
    }, { excerpt, detached });

    await execFileAsync(executablePath, [...entry, `aetherbound://record/${ids.linked}`], { env, timeout: 8_000 });
    const reading = page.getByTestId("reading-scroller");
    await expect(reading).toContainText(excerpt);
    await expect(reading).not.toContainText(first);

    await execFileAsync(executablePath, [...entry, `aetherbound://record/${ids.independent}`], { env, timeout: 8_000 });
    await expect(page.getByRole("dialog", { name: "摘录详情" })).toContainText(detached);
  } finally {
    await application.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
