import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";

test("library dialogs stay above toolbars and share the library palette at desktop sizes", async () => {
  const root = await mkdtemp(join(tmpdir(), "aetherbound-dialogs-"));
  const profile = join(root, "profile");
  const title = "边界之书".repeat(16);
  const opened = openDatabase(profile);
  try {
    const library = new LibraryService(opened.db);
    for (const name of [title, "第二本测试书"]) {
      const file = join(root, `${name}.txt`);
      await writeFile(file, `${name}\n作者：林舟\n\n这是一段用于窗口压力测试的文字。`);
      await library.importTxt(file);
    }
  } finally {
    opened.close();
  }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1260, height: 810 });
    await page.getByRole("button", { name: "全部书籍", exact: true }).click();
    const opener = page.getByRole("button", { name: `管理《${title}》` });
    const details = page.getByRole("dialog", { name: title });
    const librarySurface = () => page.locator(".app-shell").evaluate(shell =>
      getComputedStyle(shell).getPropertyValue("--surface").trim());
    const isModal = (element: Element) => element.matches("dialog:modal");

    for (let cycle = 0; cycle < 12; cycle++) {
      await opener.focus();
      await opener.press("Enter");
      await expect(details).toBeVisible();
      expect(await details.evaluate(isModal)).toBe(true);
      expect(await details.evaluate(el => el.closest(".app-shell__page") === null)).toBe(true);
      await expect(details.getByRole("button", { name: "关闭书籍详情" })).toBeFocused();
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(opener).toBeFocused();
    }

    await opener.press("Enter");
    await page.screenshot({ path: test.info().outputPath("details.png") });
    const toolbarCommand = page.locator('.command-bar button[aria-label="快捷命令"]');
    const commandRect = await toolbarCommand.boundingBox();
    expect(commandRect).not.toBeNull();
    await page.mouse.click(commandRect!.x + commandRect!.width - 5, commandRect!.y + commandRect!.height / 2);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(opener).toBeFocused();

    await opener.press("Enter");
    await details.getByRole("button", { name: "从书架移出本书" }).click();
    const removal = page.getByRole("dialog", { name: "确认移出书架" });
    expect(await removal.evaluate(isModal)).toBe(true);
    await expect(removal.getByRole("button", { name: "取消", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    for (const theme of ["paper", "night"]) {
      await page.locator(".app").evaluate((el, value) => el.setAttribute("data-theme", value), theme);
      await opener.focus();
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "快捷命令" });
      await expect(palette.getByRole("combobox")).toBeFocused();
      expect(await palette.evaluate(isModal)).toBe(true);
      expect(await palette.evaluate(el => getComputedStyle(el).getPropertyValue("--surface").trim())).toBe(await librarySurface());
      expect(await palette.evaluate(el => getComputedStyle(el).colorScheme)).toBe("dark");
      await page.screenshot({ path: test.info().outputPath(`commands-${theme}.png`) });
      await page.keyboard.press("Escape");
    }

    await page.setViewportSize({ width: 480, height: 320 });
    await opener.press("Enter");
    const size = await details.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    expect(size.left).toBeGreaterThanOrEqual(0);
    expect(size.right).toBeLessThanOrEqual(480);
    expect(size.top).toBeGreaterThanOrEqual(34);
    expect(size.bottom).toBeLessThanOrEqual(320);
    await details.getByRole("button", { name: "完成", exact: true }).scrollIntoViewIfNeeded();
    await expect(details.getByRole("button", { name: "完成", exact: true })).toBeInViewport();
    await details.getByRole("button", { name: "完成", exact: true }).click();
    await expect(details).toHaveCount(0);

    await page.getByRole("button", { name: "我的珍藏", exact: true }).click();
    await page.getByRole("button", { name: "新建珍藏", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "新建珍藏" });
    expect(await editor.evaluate(isModal)).toBe(true);
    await expect(editor.getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  } finally {
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
