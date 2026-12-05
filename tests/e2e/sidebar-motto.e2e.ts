import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("the sidebar motto and butterfly catch the light only while motion is enabled", async () => {
  const profile = await mkdtemp(join(tmpdir(), "reader-sidebar-"));
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    const resizeWindow = (width: number, height: number) => app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height);
    }, { width, height });
    await resizeWindow(1280, 800);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.reload();
    const motto = page.locator(".app-sidebar__poem");
    const inscription = motto.getByText("Between", { exact: false });
    const activeAnimations = () => motto.evaluate(element => element.getAnimations({ subtree: true }).length);

    await expect(motto).toBeVisible();
    await expect(motto).toContainText("another world.");
    await expect(inscription).toHaveCSS("background-clip", "text", { timeout: 2000 });
    const positions = await inscription.evaluate(element => {
      const [sweep] = element.getAnimations();
      sweep.pause();
      const duration = Number(sweep.effect!.getTiming().duration);
      sweep.currentTime = 0;
      const start = getComputedStyle(element).backgroundPosition;
      sweep.currentTime = duration * 0.4;
      const middle = getComputedStyle(element).backgroundPosition;
      sweep.play();
      return { start, middle };
    });
    expect(positions.start).not.toBe(positions.middle);

    const mark = motto.locator(":scope > :has(svg)");
    await expect(mark).toBeVisible();
    expect(await mark.evaluate(element => getComputedStyle(element, "::before").backgroundImage)).toContain("radial-gradient");

    await page.getByRole("button", { name: "设置", exact: true }).click();
    const motion = page.getByRole("switch", { name: "流光动效" });
    await expect(motion).toHaveAttribute("aria-checked", "true");
    await motion.click();
    await expect.poll(activeAnimations).toBe(0);
    await expect(inscription).not.toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
    await expect(mark.locator("svg")).toBeVisible();

    await motion.click();
    await expect(inscription).toHaveCSS("background-clip", "text");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(activeAnimations).toBe(0);
    await expect(inscription).not.toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
    await page.emulateMedia({ reducedMotion: "no-preference", forcedColors: "active" });
    await expect.poll(activeAnimations).toBe(0);
    await expect(inscription).not.toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
    await page.emulateMedia({ forcedColors: "none" });
    await expect(inscription).toHaveCSS("background-clip", "text");

    const collapse = page.getByRole("switch", { name: "收起侧栏" });
    await collapse.click();
    await expect(motto).toBeHidden();
    await expect.poll(activeAnimations).toBe(0);
    await collapse.click();
    await expect(motto).toBeVisible();
    const settings = page.getByRole("button", { name: "设置", exact: true });
    for (const [width, height] of [[1280, 800], [960, 640]]) {
      await resizeWindow(width, height);
      // The native minimum window size can round the content area by a few pixels.
      await expect.poll(() => page.evaluate(size => Math.max(
        Math.abs(innerWidth - size.width), Math.abs(innerHeight - size.height),
      ), { width, height })).toBeLessThanOrEqual(8);
      await expect(motto).toBeInViewport({ ratio: 1, timeout: 2000 });
      await expect(mark).toBeInViewport({ ratio: 1, timeout: 2000 });
      await expect(settings).toBeInViewport({ ratio: 1, timeout: 2000 });
    }

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(800);
    await expect(motto).toBeHidden();
    await expect.poll(activeAnimations).toBe(0);
    await settings.focus();
    await expect(settings).toBeFocused();
    await expect(settings).toBeInViewport({ ratio: 1 });
  } finally {
    await app.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
