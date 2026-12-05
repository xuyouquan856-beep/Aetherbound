import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";

test("library commands support keyboard search, IME and focus restoration", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-commands-"));
  const profile = join(root, "profile");
  const path = join(root, "long-night.txt");
  await writeFile(path, "长夜书\n作者：林舟\n\n夜深了，灯火仍在窗前。");
  const opened = openDatabase(profile);
  try {
    const book = await new LibraryService(opened.db).importTxt(path);
    opened.db.prepare("INSERT INTO reading_progress VALUES (?,1,?,?,?)").run(
      book.id, JSON.stringify({
        locatorVersion: 1, format: "txt", sourceRevision: "legacy-revision",
        primary: { kind: "txt", chapterId: "legacy-chapter", characterOffset: 0 },
        progression: { resource: 0, total: 0.1 }, text: { exact: "夜深了", prefix: "", suffix: "" },
      }), "legacy-revision", "2026-11-15T00:00:00.000Z",
    );
  } finally { opened.close(); }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    const shelf = page.getByRole("button", { name: "全部书籍", exact: true });
    await shelf.focus();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "快捷命令" });
    const input = dialog.getByRole("combobox");
    await expect(input).toBeFocused();
    await expect(dialog.getByRole("option", { name: /继续阅读.*长夜书/ })).toBeVisible();
    await expect(dialog.getByRole("option", { name: /继续阅读.*长夜书/ })).toHaveAttribute("aria-selected", "true");
    await input.press("ArrowDown");
    await expect(dialog.getByRole("option", { name: "全部书籍", exact: true })).toHaveAttribute("aria-selected", "true");
    await input.fill("无结果的词");
    await expect(dialog.getByText("没有匹配结果")).toBeVisible();
    await input.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(shelf).toBeFocused();

    await page.getByRole("button", { name: "快捷命令", exact: true }).click();
    await input.fill("语句库");
    await input.press("Enter");
    await expect(page.getByRole("heading", { name: "摘录与阅读记录", exact: true })).toBeVisible();

    await page.keyboard.press("Control+k");
    await input.fill("林舟");
    await expect(dialog.getByRole("option", { name: /长夜书.*林舟/ })).toBeVisible();
    await input.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true });
    await expect(dialog).toBeVisible();
    await input.press("Enter");
    await expect(page.getByTestId("reading-scroller")).toContainText("夜深了，灯火仍在窗前。");
    await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "摘录与阅读记录", exact: true })).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(dialog.getByRole("option", { name: /继续阅读.*长夜书/ })).toHaveAttribute("aria-selected", "true");
    await input.press("Enter");
    await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");
  } finally {
    await app.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
