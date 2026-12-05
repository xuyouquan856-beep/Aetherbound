import { expect, test, _electron as electron, type ElectronApplication } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase, restoreLibraryIntoEmptyProfile } from "../../src/backend/storage/database.js";
import { exportLibraryBackup } from "../../src/backend/storage/library-backup.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { activateRecoveredReaderProfile } from "../../src/main/data-root-location.js";

test("backs up and restores a nested profile's books and local preferences after restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-backup-e2e-"));
  const backup = join(root, "snapshot.db");
  const books = [join(root, "复原后的书.txt"), join(root, "后来加入的书.txt")];
  await Promise.all(books.map((path, index) => writeFile(path, `${index ? "后来加入的书" : "复原后的书"}\n\n这是原文件中的正文。`)));
  const launch = () => electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: join(root, "profile-" + "p".repeat(82)) },
  });
  let app: ElectronApplication | undefined;
  try {
    app = await launch();
    const page = await app.firstWindow();
    await page.waitForURL(url => url.protocol === "reader-app:");
    await app.evaluate(({ dialog }, files) => {
      let imports = 0;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files[imports++]] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: files[2] });
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    }, [...books, backup]);
    await page.getByRole("button", { name: "导入书籍文件", exact: true }).click();
    await expect(page.getByRole("status", { name: "书籍文件导入结果" })).toContainText("新加入 1");
    await page.getByRole("button", { name: "关闭导入结果" }).click();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const workspace = page.locator(".app-shell__page");
    for (const [width, height] of [[960, 640], [480, 360]] as const) {
      await page.setViewportSize({ width, height });
      for (const label of ["语句库", "阅读偏好与快捷键"]) {
        const entry = page.getByRole("button", { name: new RegExp(`^${label}`) });
        await workspace.evaluate(element => { element.scrollTop = element.scrollHeight; });
        await entry.scrollIntoViewIfNeeded();
        const previousTop = await workspace.evaluate(element => element.scrollTop);
        expect(previousTop).toBeGreaterThan(100);
        await entry.click();
        const back = page.getByRole("button", { name: "返回设置", exact: true });
        await expect(back).toBeInViewport();
        await back.click();
        await expect.poll(() => workspace.evaluate(element => element.scrollTop)).toBeCloseTo(previousTop, 0);
        await expect(entry).toBeFocused();
      }
      const backupRegion = page.getByRole("region", { name: "书库备份与恢复" });
      await backupRegion.getByRole("button", { name: "导出书库备份" }).scrollIntoViewIfNeeded();
      expect(await workspace.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await expect(backupRegion.getByRole("button", { name: "从备份还原" })).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath(`backup-${width}.png`) });
    }
    await page.setViewportSize({ width: 960, height: 640 });
    const motion = page.getByRole("switch", { name: "流光动效" });
    if (await motion.getAttribute("aria-checked") !== "false") await motion.click();
    await page.getByRole("button", { name: "导出书库备份" }).click();
    await expect(page.getByText("书库备份已保存。")).toBeVisible();
    await motion.click();
    await page.getByRole("button", { name: "导入", exact: true }).click();
    await page.getByRole("menuitem", { name: "导入书籍文件" }).click();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.library.list()).length)).toBe(2);
    await page.getByRole("button", { name: "从备份还原" }).click();
    await expect(page.getByText(/已安排还原/)).toBeVisible();
    await app.close();
    app = await launch();
    const reopened = await app.firstWindow();
    await reopened.waitForURL(url => url.protocol === "reader-app:");
    await expect(reopened.getByRole("region", { name: "最近加入" })).toContainText("复原后的书");
    await expect(reopened.getByRole("button", { name: "打开《后来加入的书》" })).toHaveCount(0);
    await reopened.getByRole("button", { name: "设置", exact: true }).click();
    await expect(reopened.getByRole("switch", { name: "流光动效" })).toHaveAttribute("aria-checked", "false");
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("starts with a recovered library while the original profile remains unavailable", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-startup-recovery-"));
  const original = join(root, "profile");
  const source = join(root, "recovered.txt");
  const backup = join(root, "snapshot.db");
  const launch = () => electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: original },
  });
  let app: ElectronApplication | undefined;
  try {
    await mkdir(original);
    app = await launch();
    const originalPage = await app.firstWindow();
    await originalPage.waitForURL(url => url.protocol === "reader-app:");
    await originalPage.evaluate(() => localStorage.setItem("aetherbound.test.recovery-sentinel", "original"));
    await app.close();
    app = undefined;
    await writeFile(join(original, "reader.db"), "损坏的原库");
    await writeFile(source, "独立恢复验收书\n\n还原后的正文。");
    const healthy = openDatabase(join(root, "healthy"));
    try {
      await new LibraryService(healthy.db).importTxt(source);
      exportLibraryBackup(healthy, backup, {});
    } finally { healthy.close(); }
    activateRecoveredReaderProfile(original, directory => restoreLibraryIntoEmptyProfile(backup, directory));
    app = await launch();
    const page = await app.firstWindow();
    await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: "打开《独立恢复验收书》" }).click();
    await expect(page.getByTestId("reading-scroller")).toContainText("还原后的正文。");
    expect(await page.evaluate(() => localStorage.getItem("aetherbound.test.recovery-sentinel"))).toBeNull();
    expect(await readFile(join(original, "reader.db"), "utf8")).toBe("损坏的原库");
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
