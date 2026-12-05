import { expect, test, _electron as electron } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";

const packagedExe = resolve(process.env.READER_E2E_EXECUTABLE ?? "release/distribution/win-unpacked/Aetherbound.exe");

test("packaged build keeps the shelf display mode", async () => {
  test.skip(!existsSync(packagedExe), "Build the current packaged app first.");
  test.setTimeout(180_000);
  const root = await mkdtemp(join(tmpdir(), "reader-packaged-shelf-"));
  const dataRoot = join(root, "profile");
  const file = join(root, "测试书架.txt");
  await writeFile(file, "测试书架\n\n第一章\n用于验证书架显示偏好的正文。");
  const opened = openDatabase(dataRoot);
  try {
    await new LibraryService(opened.db).importTxt(file);
  } finally {
    opened.close();
  }
  const application = await electron.launch({
    executablePath: packagedExe,
    args: [],
    env: { ...process.env, READER_DATA_ROOT: dataRoot },
  });
  try {
    const page = await application.firstWindow();
    await page.waitForURL((url) => url.protocol === "reader-app:");
    await page.setViewportSize({ width: 1380, height: 850 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const nav = (name: string) => page.getByRole("button", { name, exact: true });
    const grid = page.locator(".all-books-view .book-grid");
    await nav("全部书籍").click();
    await expect(grid).toBeVisible();
    await expect(page.locator(".shelf-view-tools").getByRole("status")).toHaveText("1 本书");
    await expect(page.locator(".shelf-header")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.screenshot({ path: test.info().outputPath("single-book-shelf.png") });
    await page.getByRole("button", { name: "紧凑封面", exact: true }).click();
    await expect(grid).toHaveAttribute("data-display-mode", "compact");
    await nav("我的珍藏").click();
    await expect(grid).toHaveCount(0);
    await nav("全部书籍").click();
    await expect(grid).toHaveAttribute("data-display-mode", "compact");
    await page.reload();
    await nav("全部书籍").click();
    await expect(grid).toHaveAttribute("data-display-mode", "compact");
  } finally {
    await application.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
