import { appearanceTab, chooseReaderOption } from "./fixtures/reader-controls.js";
import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { createEpubFixture } from "./fixtures/epub-fixture.js";

for (const format of ["txt", "epub"] as const) test(`${format} theme, typography, wheel and persistence`, async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-typography-"));
  const book = format === "epub" ? await createEpubFixture(root) : join(root, "文字排版.txt");
  if (format === "txt") await writeFile(book, "第一章\n\n" + "夜空里的故事，沿着书页继续。\n\n".repeat(400));
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: join(root, "profile"), READER_E2E: "1", READER_E2E_IMPORT_PATH: book },
  });
  try {
    const page = await app.firstWindow();
    if (process.env.READER_E2E_EXECUTABLE) {
      await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, book);
      await page.evaluate(() => window.readerApi.library.importFiles());
      await page.reload();
    }
    await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: /打开《/ }).first().click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await page.keyboard.press("KeyV");
    await page.getByRole("button", { name: "星海主题", exact: true }).click();
    await page.getByRole("button", { name: "分页阅读", exact: true }).click();
    await appearanceTab(page,"字体");
    await chooseReaderOption(page,"正文字体","楷体");
    await appearanceTab(page,"排版");
    await page.getByText("精细间距与粗细",{exact:true}).click();
    await chooseReaderOption(page,"正文粗细","中等");
    await appearanceTab(page,"常用");
    await page.getByRole("spinbutton", { name: "字号数值", exact: true }).fill("24");
    await page.getByRole("spinbutton", { name: "字号数值", exact: true }).blur();
    await appearanceTab(page,"排版");
    await page.getByRole("button", { name: "两端对齐", exact: true }).click();
    await expect(page.locator(".reader-shell")).toHaveCSS("background-color", "rgb(8, 21, 43)");
    await expect(page.locator(".window-titlebar")).toHaveCSS("background-color", "rgb(8, 21, 43)");
    await expect.poll(() => page.evaluate(async () => {
      const a = await window.readerApi.settings.getAppearance();
      return [a.theme, a.fontSize, a.fontWeight, a.textAlign];
    })).toEqual(["library", 24, 500, "justify"]);
    await page.screenshot({ path: test.info().outputPath(`${format}-appearance.png`) });
    await page.getByRole("button", { name: "收起阅读外观", exact: true }).click();
    const frame = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    const scroller = page.getByTestId("reading-scroller");
    const position = async (): Promise<string> => format === "epub" ? String(await frame.getAttribute("data-cfi")) : String(await scroller.evaluate(node => node.scrollLeft));
    const before = await position();
    const stage = format === "epub" ? page.locator('iframe[title="EPUB 正文"]') : scroller;
    await stage.hover({ position: { x: 400, y: 280 } });
    await page.mouse.wheel(0, 120);
    await expect.poll(position).not.toBe(before);
    if (format === "epub") {
      await expect.poll(() => frame.evaluate(() => {
        const view = document.querySelector("foliate-view") as HTMLElement & { renderer: { getContents(): Array<{ doc: Document }> } };
        const p = view.renderer.getContents()[0]?.doc.querySelector("p");
        return p ? { color: getComputedStyle(p).color, weight: getComputedStyle(p).fontWeight } : null;
      })).toEqual({ color: "rgb(237, 247, 255)", weight: "500" });
    }
    await page.reload();
    await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: /打开《/ }).first().click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await page.keyboard.press("KeyV");
    await appearanceTab(page,"字体");
    await expect(page.getByRole("combobox", { name: "正文字体", exact: true })).toHaveText(/楷体/);
    await appearanceTab(page,"常用");
    await expect(page.getByRole("spinbutton", { name: "字号数值", exact: true })).toHaveValue("24");
    await appearanceTab(page,"排版");
    await page.getByText("精细间距与粗细",{exact:true}).click();
    await expect(page.getByRole("combobox", { name: "正文粗细", exact: true })).toHaveText(/中等/);
    await expect(page.locator(".reader-shell")).toHaveAttribute("data-theme", "library");
  } finally {
    await app.close();
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error("Unexpected test cleanup path");
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
