import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createEpubFixture } from "./fixtures/epub-fixture.js";

test("plays a branded opening before the library and skips it on reload", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reader-startup-"));
  const executable = process.env.READER_E2E_EXECUTABLE;
  const app = await electron.launch({
    ...(executable ? { executablePath: resolve(executable), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: folder },
  });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const played = () => page.evaluate(() => performance.getEntriesByName("aetherbound-startup-reveal").length);
    await expect.poll(played).toBe(1);
    const brand = page.locator(".app-sidebar__brand");
    await expect(brand.locator(".butterfly-wing--left")).toHaveCount(1);
    await expect(brand.locator(".butterfly-wing--right")).toHaveCount(1);
    expect(await page.evaluate(() => sessionStorage.getItem("aetherbound:startup-reveal-done"))).toBe("1");
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(true);
    await expect(page.locator("[data-startup-reveal]")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: "书房", exact: true })).toBeVisible();
    expect(await played()).toBe(0);
    await expect(page.locator(".startup-intro")).toHaveCount(0);

    await page.addInitScript(() => {
      sessionStorage.removeItem("aetherbound:startup-reveal-done");
      const request = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const pending = new Map<number, FrameRequestCallback>();
      let next = 0;
      window.requestAnimationFrame = callback => {
        pending.set(--next, callback);
        return next;
      };
      window.cancelAnimationFrame = id => { pending.delete(id); };
      window.addEventListener("test:resume-startup-frames", () => {
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        for (const callback of pending.values()) request(callback);
        pending.clear();
      }, { once: true });
    });
    await page.reload();
    const opening = page.locator(".startup-intro");
    await expect(opening.getByText("Aetherbound")).toBeVisible();
    const openingWing = opening.locator(".butterfly-wing--left");
    await expect(openingWing).toHaveCount(1);
    await page.waitForTimeout(850);
    expect(await played()).toBe(0);
    await expect(page.locator(".app-shell")).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event("test:resume-startup-frames")));
    await expect.poll(() => openingWing.evaluate(wing =>
      new DOMMatrix(getComputedStyle(wing).transform).a
    ), { intervals: [25], timeout: 1000 }).toBeLessThan(0.95);
    await expect.poll(() => page.evaluate(() => {
      const overlay = document.querySelector('.startup-intro[data-exiting="true"]');
      if (!overlay || !document.querySelector(".app-shell")) return false;
      const style = getComputedStyle(overlay);
      const opacity = Number(style.opacity);
      return opacity > 0 && opacity < 1 && style.pointerEvents === "none";
    }), { intervals: [20], timeout: 1600 }).toBe(true);
    await expect.poll(played).toBe(1);
    await expect(page.getByRole("heading", { name: "书房", exact: true })).toBeVisible();
    await expect(opening).toHaveCount(0);
    expect(errors).toEqual([]);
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
    const wing = page.locator(".app-sidebar__brand .butterfly-wing--left");
    await page.locator(".app-sidebar__brand").hover();
    await expect(wing).toHaveCSS("animation-duration", "0s");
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
