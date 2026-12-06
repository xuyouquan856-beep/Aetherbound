import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";

test("renders dated reading statistics and saves a PNG with a selected excerpt", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-statistics-"));
  const profile = join(root, "profile");
  const target = join(root, "reading-card.png");
  const day = new Date().toLocaleDateString("sv-SE");
  const opened = openDatabase(profile);
  try {
    opened.db.prepare("INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('test-book','txt','星图',?,?)").run(day, day);
    opened.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)").run(`readingTime:${day}`, '{"test-book":2400}', day);
    opened.db.prepare(`INSERT INTO reading_records(id,kind,book_id,book_title,text,note,color,enabled,pinned,created_at,updated_at,tags_json)
      VALUES ('39c5db71-9192-4004-b853-c32814250918','quote','test-book','星图','一颗星也能照亮书页。','','cyan',1,0,?,?,'[]')`).run(`${day}T01:00:00.000Z`, `${day}T01:00:00.000Z`);
  } finally { opened.close(); }
  const exe = process.env.READER_E2E_EXECUTABLE;
  const app = await electron.launch({ ...(exe ? { executablePath: resolve(exe), args: [] } : { args: [resolve("out/main/index.js")] }), env: { ...process.env, READER_DATA_ROOT: profile } });
  try {
    await app.evaluate(({ dialog }, filePath) => { Object.assign(dialog, { showSaveDialog: async () => ({ canceled: false, filePath }) }); }, target);
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "阅读统计" }).click();
    await expect(page.getByRole("heading", { name: "阅读统计" })).toBeVisible();
    await expect(page.getByRole("img", { name: /每日阅读热力图/ }).locator("rect[data-intensity='3']")).toHaveCount(1);
    await expect(page.getByRole("region", { name: "阅读排行" })).toContainText("星图");
    await page.getByLabel("精选摘录").selectOption({ label: "星图 · 一颗星也能照亮书页。" });
    await page.getByRole("button", { name: "导出 PNG" }).click();
    await expect(page.getByRole("status")).toHaveText("已导出星海阅读卡片。");
    const bytes = await readFile(target);
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1000, 720]);
    await page.screenshot({ path: test.info().outputPath("statistics.png") });
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
