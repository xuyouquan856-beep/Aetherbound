import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";

test("shelf and dialog selects open themed pickers with native keyboard and pointer controls", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-select-menus-"));
  const profile = join(root, "profile");
  const title = "下拉选项测试";
  const source = join(root, `${title}.txt`);
  await writeFile(source, `${title}\n第一章\n用于验证下拉选项。`);
  const opened = openDatabase(profile);
  try {
    await new LibraryService(opened.db).importTxt(source);
  } finally {
    opened.close();
  }

  const executable = process.env.READER_E2E_EXECUTABLE;
  const app = await electron.launch({
    ...(executable ? { executablePath: resolve(executable), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1150, height: 720 });
    await page.getByRole("button", { name: "全部书籍", exact: true }).click();
    const filter = page.getByRole("combobox", { name: "筛选", exact: true });
    const pickerAppearance = (element: Element) => getComputedStyle(element, "::picker(select)").appearance;
    const isOpen = (element: Element) => element.matches(":open");
    await expect(filter).toHaveCSS("appearance", "base-select");
    expect(await filter.evaluate(pickerAppearance)).toBe("base-select");
    await filter.press("Space");
    await expect.poll(() => filter.evaluate(isOpen)).toBe(true);
    expect(await filter.evaluate(element => getComputedStyle(element, "::picker(select)").backgroundColor)).toBe("rgb(23, 46, 73)");
    await page.screenshot({ path: test.info().outputPath("shelf-select.png") });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(filter).toHaveValue("unread");
    await expect(filter).toBeFocused();

    await page.setViewportSize({ width: 480, height: 430 });
    await filter.click();
    await page.keyboard.press("End");
    await expect(filter.getByRole("option", { name: "FB2", exact: true })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(filter).toHaveValue("unread");
    await page.getByRole("button", { name: `管理《${title}》` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    const preset = dialog.getByRole("combobox", { name: "分章预设" });
    await expect(preset).toBeDisabled();
    await dialog.getByLabel("使用全局 TXT 设置").uncheck();
    await preset.click();
    await expect.poll(() => preset.evaluate(isOpen)).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => preset.evaluate(isOpen)).toBe(false);
    await expect(dialog).toBeVisible();

    await page.emulateMedia({ forcedColors: "active" });
    await preset.click();
    const option = preset.getByRole("option", { name: "数字序号" });
    await expect(option).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("dialog-select-high-contrast.png") });
    await option.click();
    await expect(preset).toHaveValue("numbered");
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
