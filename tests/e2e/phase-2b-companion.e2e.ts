import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("pins the reader, adjusts native opacity and restores a hidden companion window", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-companion-"));
  const book = join(root, "伴读验收.txt");
  await writeFile(book, "伴读验收\n\n夜空下继续阅读。\n".repeat(80));
  const app = await electron.launch({ args: [resolve("out/main/index.js")], env: {
    ...process.env, READER_DATA_ROOT: join(root, "profile"), READER_E2E: "1", READER_E2E_IMPORT_PATH: book,
  } });
  try {
    await app.evaluate(({ globalShortcut }) => {
      globalShortcut.register = (key, callback) => {
        if (key === "Ctrl+Alt+F9") return false;
        Reflect.set(globalThis, "companionTestToggle", callback);
        return true;
      };
    });
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const settings = page.getByRole("region", { name: "伴读窗口" });
    const pin = settings.getByRole("checkbox", { name: "窗口置顶" });
    await pin.click();
    await expect(pin).toBeChecked();
    await settings.getByRole("slider", { name: /窗口透明度/ }).fill("76");
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      return [window.isAlwaysOnTop(), Math.round(window.getOpacity() * 100)];
    })).toEqual([true, 76]);
    await settings.getByRole("button", { name: "恢复不透明" }).click();
    await expect(settings.getByRole("slider")).toHaveValue("100");
    await settings.getByRole("textbox", { name: "老板键" }).fill("Ctrl+Alt+F9");
    await settings.getByRole("button", { name: "启用老板键" }).click();
    await expect(settings.getByRole("alert")).toContainText("无法注册");
    await settings.getByRole("textbox", { name: "老板键" }).fill("Ctrl+Alt+F8");
    await settings.getByRole("button", { name: "启用老板键" }).click();
    await expect(settings.getByRole("button", { name: "停用老板键" })).toBeVisible();

    await page.getByRole("button", { name: "书房", exact: true }).click();
    await page.getByRole("button", { name: /打开《伴读验收/ }).first().click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(480, 360));
    await page.getByRole("button", { name: "伴读", exact: true }).click();
    await expect(page.locator(".app")).toHaveAttribute("data-companion-minimal", "true");
    await expect(page.getByRole("button", { name: "退出伴读" })).toBeInViewport();

    const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds());
    await app.evaluate(() => Reflect.get(globalThis, "companionTestToggle")());
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(false);
    await app.evaluate(() => Reflect.get(globalThis, "companionTestToggle")());
    expect(await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      return { bounds: window.getBounds(), visible: window.isVisible(), pinned: window.isAlwaysOnTop() };
    })).toEqual({ bounds, visible: true, pinned: true });
    await page.getByRole("button", { name: "退出伴读" }).click();
    await expect(page.locator(".app")).not.toHaveAttribute("data-companion-minimal");
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
