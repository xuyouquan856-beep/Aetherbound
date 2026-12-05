import { navigationTab } from "./fixtures/reader-controls.js";
import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createEpubFixture } from "./fixtures/epub-fixture.js";
import JSZip from "jszip";

test("EPUB image directory opens the cover and pointer page turns leave no centre focus frame", async () => {
  test.setTimeout(60_000);
  const fixtureRoot = await mkdtemp(join(tmpdir(), "reader-gallery-book-"));
  const dataRoot = await mkdtemp(join(tmpdir(), "reader-gallery-data-"));
  const epubPath = await createEpubFixture(fixtureRoot);
  const zip = await JSZip.loadAsync(await readFile(epubPath));
  const opf = await zip.file("EPUB/package.opf")!.async("string");
  zip.file("EPUB/package.opf", opf.replace("</manifest>", '<item id="illustration" href="illustration.png" media-type="image/png"/></manifest>'));
  zip.file("EPUB/illustration.png", await readFile(resolve("build/reader-icon-v2-transparent.png")));
  const second = await zip.file("EPUB/chapter-2.xhtml")!.async("string");
  zip.file("EPUB/chapter-2.xhtml", second.replace("</body>", '<img id="插图段" src="illustration.png" alt="青色蝴蝶"/></body>'));
  const navigation = await zip.file("EPUB/nav.xhtml")!.async("string");
  zip.file("EPUB/nav.xhtml", navigation.replace("第二章</a></li>", '第二章</a><ol><li><a href="chapter-2.xhtml#插图段">插图页</a></li></ol></li>'));
  await writeFile(epubPath, await zip.generateAsync({ type: "nodebuffer" }));
  const packaged = Boolean(process.env.READER_E2E_EXECUTABLE) || process.env.READER_GALLERY_PACKAGED === "1";
  const application = await electron.launch({
    ...(packaged
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE ?? "release/distribution/win-unpacked/Aetherbound.exe") }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: dataRoot, READER_E2E: "1", READER_E2E_IMPORT_PATH: epubPath },
  });
  try {
    const page = await application.firstWindow();
    await page.waitForURL((url) => url.protocol === "reader-app:");
    if (packaged) {
      await application.evaluate(({ dialog }, sourcePath) => {
        Object.assign(dialog, {
          showOpenDialog: async () => ({ canceled: false, filePaths: [sourcePath], bookmarks: [] }),
        });
      }, epubPath);
      await page.getByRole("button", { name: "导入", exact: true }).click();
      await page.getByRole("menuitem", { name: "导入书籍文件" }).click();
    }
    await page.getByRole("button", { name: "打开《EPUB 验收书》" }).click();
    await expect(page.frameLocator('iframe[title="EPUB 正文"]').locator("html"))
      .toHaveAttribute("data-ready", "true");
    await expect(page.locator(".reader-transition-stage")).toHaveAttribute("data-reader-phase", "active");

    await expect(page.getByTestId("reader-center-hit")).toHaveCount(0);
    await page.getByRole("button", { name: "阅读工具", exact: true }).click();
    const chapters = page.getByRole("button", { name: "阅读导航", exact: true });
    await chapters.click();
    await expect(page.getByRole("complementary", { name: "目录" })).toHaveAttribute("data-open", "true");
    await chapters.click();
    await expect(page.locator('aside[aria-label="目录"]')).toHaveAttribute("data-open", "false");
    const next = page.getByRole("button", { name: "下一页", exact: true });
    await next.click();
    await expect(next).not.toBeFocused();

    await navigationTab(page,"插图");
    const gallery = page.getByRole("complementary", { name: "图片目录" });
    await expect(gallery).toHaveAttribute("data-open", "true");
    const rasterTile=gallery.getByRole("button",{name:"查看插图 1",exact:true});
    await expect.poll(()=>rasterTile.locator("img").evaluate(element=>(element as HTMLImageElement).naturalWidth)).toBe(280);
    const thumbnail = gallery.getByRole("button", { name: "查看封面" });
    await thumbnail.click();
    const preview = page.getByRole("dialog", { name: "封面大图" });
    await expect(preview.getByRole("img", { name: "封面" })).toBeVisible();
    await expect.poll(() => preview.getByRole("img", { name: "封面" })
      .evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await preview.evaluate(el => el.matches("dialog:modal"))).toBe(true);
    await preview.getByRole("button", { name: "原始尺寸" }).click();
    await expect(preview.getByRole("button", { name: "原始尺寸" })).toHaveAttribute("aria-pressed", "true");
    await preview.getByRole("button", { name: "放大" }).click();
    await expect(preview.getByLabel("图片缩放比例")).toContainText("125%");
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(thumbnail).toBeFocused();

    await thumbnail.press("Enter");
    await page.keyboard.press("ArrowRight");
    const illustration = page.getByRole("dialog", { name: "插图 1大图" });
    await expect(illustration.getByRole("img", { name: "插图 1" })).toBeVisible();
    await expect(illustration.getByRole("button", { name: "适合窗口" })).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: test.info().outputPath("illustration-preview.png") });
    await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.setContentSize(960, 640);
      window.webContents.setZoomFactor(2);
    });
    await expect(illustration.getByRole("button", { name: "关闭图片预览" })).toBeInViewport();
    await expect(illustration.getByRole("button", { name: "跳到正文" })).toBeInViewport();
    await illustration.getByRole("button", { name: "缩小" }).click();
    expect(Number((await illustration.getByLabel("图片缩放比例").innerText()).replace("%", ""))).toBeLessThan(50);
    await illustration.getByRole("button", { name: "原始尺寸" }).click();
    const canvas = illustration.getByLabel("图片浏览区域");
    await expect.poll(() => canvas.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    await illustration.getByRole("button", { name: "跳到正文" }).click();
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    const runner = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    await expect(runner).toHaveAttribute("data-spine-index", "1");
    await expect(illustration).toHaveCount(0);
    await navigationTab(page,"目录");
    const toc = page.getByRole("complementary", { name: "目录" });
    await toc.getByRole("textbox", { name: "查找章节" }).fill("无结果");
    await toc.getByRole("button", { name: "定位当前章节" }).click();
    await expect(toc.locator('[aria-current="location"]')).toContainText("插图页");
    await expect(toc.locator('[aria-current="location"]')).toBeFocused();
    await page.getByRole("button", { name: "关闭阅读导航" }).click();
    await page.getByRole("button", { name: "返回刚才的位置" }).click();
    await expect(runner).toHaveAttribute("data-spine-index", "0");

    const progress = page.getByRole("slider", { name: "跳转阅读进度" });
    const bar = (await progress.boundingBox())!;
    await progress.click({ position: { x: bar.width * .65, y: bar.height / 2 } });
    await expect(runner).toHaveAttribute("data-spine-index", "0");
    await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeGreaterThan(45);
    const beforeLeft = Number(await progress.getAttribute("aria-valuenow"));
    await progress.press("ArrowLeft");
    await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeLessThan(beforeLeft);
    await progress.press("End");
    await expect(runner).toHaveAttribute("data-spine-index", "1");
  } finally {
    await application.close().catch(() => undefined);
    await rm(fixtureRoot, { recursive: true, force: true });
    await rm(dataRoot, { recursive: true, force: true });
  }
});
