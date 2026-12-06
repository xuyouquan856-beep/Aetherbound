import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createEpubFixture } from "./fixtures/epub-fixture.js";

test("plays the butterfly only once after the Windows window becomes visible", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reader-startup-"));
  const executable = process.env.READER_E2E_EXECUTABLE;
  const app = await electron.launch({
    ...(executable ? { executablePath: resolve(executable), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: folder },
  });
  try {
    const page = await app.firstWindow();
    const played = () => page.evaluate(() => performance.getEntriesByName("aetherbound-startup-reveal").length);
    await expect.poll(played).toBe(1);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(true);
    await expect(page.locator(".startup-flight")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "书房", exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.readerApi.app.prepareStartupReveal?.())).toBe(false);
    expect(await played()).toBe(0);
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("persists reduced motion and applies it to the isolated EPUB reader", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reader-motion-"));
  const book = await createEpubFixture(folder);
  const app = await electron.launch({
    args: [resolve("out/main/index.js")],
    env: { ...process.env, READER_DATA_ROOT: join(folder, "profile"), READER_E2E: "1", READER_E2E_IMPORT_PATH: book },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "减弱动态效果" });
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect.poll(() => page.evaluate(() => window.readerApi.settings.getReducedMotion?.())).toBe(true);
    await page.reload();
    await expect(page.locator(".app")).toHaveAttribute("data-reduced-motion", "true");
    await page.getByRole("button", { name: "打开《EPUB 验收书》" }).click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    const document = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    await expect(document).toHaveAttribute("data-reduced-motion", "");
    await expect(document).toHaveAttribute("data-ready", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "suspended");
  } finally {
    await app.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
