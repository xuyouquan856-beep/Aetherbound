import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";

test("filters tagged quotes, exports a selected quote and exports the whole book", async () => {
  const root = await mkdtemp(join(tmpdir(), "aetherbound-record-export-"));
  const profile = join(root, "profile");
  const title = "海边散文";
  const filename = join(root, `${title}.txt`);
  await writeFile(filename, `${title}\n\n海潮退去。`);
  const opened = openDatabase(profile);
  let id: string;
  try {
    const book = await new LibraryService(opened.db).importTxt(filename);
    const records = new ReadingRecordsService(opened.db);
    const common = {
      bookId: book.id, bookTitle: title, author: null, kind: "quote" as const,
      note: "", location: null, pinned: false, enabled: false, tags: ["海风"],
    };
    id = records.save({ ...common, text: "第一条引文", color: "purple" }).id;
    records.save({ ...common, text: "第二条引文", color: "green" });
  } finally { opened.close(); }
  const app = await electron.launch({
    args: [resolve("out/main/index.js")],
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    await app.evaluate(({ session }, root) => {
      session.defaultSession.on("will-download", (_event, item) => {
        item.setSavePath(`${root}/${item.getFilename()}`);
      });
    }, root);
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: /语句库/ }).click();
    const library = page.getByRole("region", { name: "摘录库" });
    await library.getByLabel("按标签筛选记录").selectOption("海风");
    await library.getByLabel("按颜色筛选记录").selectOption("purple");
    await expect(library.getByText("第二条引文", { exact: true })).toHaveCount(0);
    await library.getByLabel("按颜色筛选记录").selectOption("");
    await library.getByRole("checkbox", { name: "选中用于导出：第一条引文" }).check();
    await library.getByLabel("按颜色筛选记录").selectOption("green");
    await library.getByRole("button", { name: "JSON", exact: true }).click();
    await expect.poll(() => readFile(join(root, "aetherbound-quotes.json"), "utf8").then(JSON.parse).catch(() => null))
      .toMatchObject({ items: [{ text: "第一条引文", tags: ["海风"], backlink: `aetherbound://record/${id}` }] });
    await library.getByRole("button", { name: "Markdown", exact: true }).click();
    await expect.poll(() => readFile(join(root, "aetherbound-quotes.md"), "utf8").catch(() => ""))
      .toContain(`aetherbound://record/${id}`);
    await page.getByRole("button", { name: "全部书籍", exact: true }).click();
    await page.getByRole("button", { name: `管理《${title}》` }).click();
    await page.getByRole("dialog", { name: title }).getByRole("button", { name: "导出 JSON", exact: true }).click();
    await expect.poll(async () => {
      const document = await readFile(join(root, `${title}-笔记摘录.json`), "utf8").then(JSON.parse).catch(() => null);
      return document?.items.length;
    }).toBe(2);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
