import { expect, test, _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("opens an FB2 file from Windows arguments in the EPUB runner and indexes it as FB2", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-fb2-"));
  const file = join(root, "示例.fb2");
  const original = `<?xml version="1.0" encoding="utf-8"?>
    <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
    <description><title-info><author><nickname>林舟</nickname></author><book-title>风雨旧书</book-title><lang>zh</lang></title-info></description>
    <body><section><title><p>第一章</p></title><p>从窗边看见落雨。</p></section>
    <section><title><p>第二章</p></title><p>长桥落雨带来潮声。</p></section></body></FictionBook>`;
  let app: ElectronApplication | undefined;
  try {
    await writeFile(file, original);
    app = await electron.launch({
      ...(process.env.READER_E2E_EXECUTABLE
        ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [file] }
        : { args: [resolve("out/main/index.js"), file] }),
      env: { ...process.env, READER_DATA_ROOT: join(root, "profile") },
    });
    const page = await app.firstWindow();
    const reader = page.frameLocator('iframe[title="EPUB 正文"]');
    await expect(reader.locator("html")).toHaveAttribute("data-layout-state", "stable");
    await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");
    const publication = await page.evaluate(async () => (await window.readerApi.library.list())[0]);
    expect(publication).toMatchObject({ title: "风雨旧书", author: "林舟", format: "fb2" });
    await page.keyboard.press("KeyC");
    await page.getByRole("complementary", { name: "目录" }).getByRole("button", { name: "第二章" }).click();
    await expect(page.getByTestId("reader-hints")).toContainText("第二章");
    await expect.poll(() => page.evaluate(() => window.readerApi.search.fulltext({
      query: "长桥落雨", format: "fb2", limit: 20, offset: 0,
    }))).toMatchObject([{ bookId: publication!.id }]);
    expect(await page.evaluate(() => window.readerApi.search.fulltext({
      query: "长桥落雨", format: "epub", limit: 20, offset: 0,
    }))).toEqual([]);
    expect(await readFile(file, "utf8")).toBe(original);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
