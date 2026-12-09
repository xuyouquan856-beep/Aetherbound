import { expect, test, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("configures directory sync and exchanges reading progress and excerpts across devices", async () => {
  const root = await mkdtemp(join(tmpdir(), "aetherbound-sync-e2e-"));
  const folder = join(root, "shared");
  const file = join(root, "星海同步书.txt");
  await mkdir(folder);
  await writeFile(file, `第一章 星海\n${"银蓝光辉照亮书房。\n".repeat(900)}\n第二章 海岸\n${"微光渐近。\n".repeat(900)}`);
  const instances: ElectronApplication[] = [];
  async function device(name: string) {
    const profile = join(root, name);
    const app = await electron.launch({
      args: [resolve("out/main/index.js")],
      env: { ...process.env, READER_DATA_ROOT: profile, READER_E2E: "1", READER_E2E_IMPORT_PATH: file },
    });
    instances.push(app);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, folder);
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    return { page, settings: page.getByRole("region", { name: "跨设备同步" }), profile };
  }
  async function sync(page: Page) {
    const settings = page.getByRole("region", { name: "跨设备同步" });
    await settings.getByRole("button", { name: "立即同步" }).click();
    await expect(settings.getByRole("status")).toContainText("已同步");
    await expect(settings.getByRole("status")).toContainText("上次同步");
  }
  async function configure(page: Page) {
    const settings = page.getByRole("region", { name: "跨设备同步" });
    await settings.getByRole("radio", { name: "本地同步目录" }).check();
    await settings.getByRole("button", { name: "选择目录" }).click();
    await expect(settings.getByText(folder, { exact: true })).toBeVisible();
    await expect(settings.getByRole("checkbox", { name: "同步原书文件" })).not.toBeChecked();
    await settings.getByRole("button", { name: "测试连接" }).click();
    await expect(settings.getByRole("status")).toContainText("连接成功");
  }
  async function progress(page: Page, input: { total: number; excerpt?: string }) {
    return page.evaluate(async ({ total, excerpt }) => {
      const api = window.readerApi;
      const [book] = await api.library.list();
      const details = await api.reader.open(book!.id);
      if (!("chapters" in details)) throw new Error("TXT details were expected");
      const previous = details.savedLocation?.progression.total ?? null;
      const location = {
        locatorVersion: 1 as const, sourceRevision: details.sourceRevision, format: "txt" as const,
        primary: { kind: "txt" as const, chapterId: details.chapters[0]!.id, characterOffset: Math.round(total * 100) },
        progression: { resource: total, total }, text: { exact: "", prefix: "", suffix: "" },
      };
      if (excerpt) await api.records!.save({
        kind: "quote", bookId: book!.id, bookTitle: book!.title, author: null, text: excerpt,
        note: "", color: "cyan", location, enabled: true, pinned: false,
      });
      await api.reader.closeSession(book!.id, details.sessionId, location);
      return previous;
    }, input);
  }
  try {
    const a = await device("a");
    await a.settings.getByRole("radio", { name: "WebDAV", exact: true }).check();
    await a.settings.getByRole("button", { name: "坚果云" }).click();
    await expect(a.settings.getByLabel("服务器地址")).toHaveValue("https://dav.jianguoyun.com/dav/");
    await a.settings.getByLabel("用户名").fill("sample@example.com");
    await a.settings.getByLabel("密码", { exact: true }).fill("secret-for-test-only");
    await a.settings.getByRole("button", { name: "保存同步设置" }).click();
    await expect(a.settings.getByPlaceholder("已加密保存")).toHaveValue("");
    expect(await readFile(join(a.profile, "sync-config.json"), "utf8")).not.toContain("secret-for-test-only");
    await configure(a.page);
    await progress(a.page, { total: .35, excerpt: "第一台设备的摘录" });
    await sync(a.page);

    const b = await device("b");
    await configure(b.page);
    await sync(b.page);
    expect(await progress(b.page, { total: .7, excerpt: "第二台设备的摘录" })).toBeCloseTo(.35, 3);
    const records = (page: Page) => page.evaluate(async () => (await window.readerApi.records!.list()).map(record => record.text).sort());
    expect(await records(b.page)).toEqual(["第一台设备的摘录", "第二台设备的摘录"].sort());
    await sync(b.page);
    await sync(a.page);
    expect(await records(a.page)).toEqual(await records(b.page));
    expect(await progress(a.page, { total: .7 })).toBeCloseTo(.7, 3);

    await a.page.getByRole("button", { name: "全部书籍", exact: true }).click();
    await a.page.getByRole("button", { name: "打开《星海同步书》" }).click();
    await expect(a.page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await progress(b.page, { total: .9 });
    await sync(b.page);
    await a.page.evaluate(() => window.readerApi.sync!.run());
    const received = a.page.locator(".reader-sync-toast");
    await expect(received.getByRole("status")).toContainText("另一设备已读至 90%");
    await received.getByRole("button", { name: "忽略" }).click();
    await expect(received).toHaveCount(0);
  } finally {
    await Promise.allSettled(instances.map(app => app.close()));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
