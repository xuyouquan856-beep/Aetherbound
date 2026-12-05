import { appearanceTab, chooseReaderOption, openReaderTool } from "./fixtures/reader-controls.js";
import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import JSZip from "jszip";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";

test("full-library search opens the matching chapter and automatic scrolling pauses on input", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-extras-"));
  const profile = join(root, "profile");
  const file = join(root, "检索样本.txt");
  await writeFile(file, "检索样本\n\n第一章 开始\n" + "第一章的内容。\n".repeat(120) + "\n第二章 星海\n星海词条是本章的特殊关键词。\n" + "这段文字用于自动滚动验证。\n".repeat(600));
  const db = openDatabase(profile);
  try { await new LibraryService(db.db).importTxt(file); } finally { db.close(); }
  const app = await electron.launch({ ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve("out/main/index.js")] }), env: { ...process.env, READER_DATA_ROOT: profile } });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]!; window.unmaximize(); window.setSize(1200, 800); });
    await page.getByRole("button", { name: "全库搜索", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.extras!.indexOverview()).ready)).toBe(1);
    await page.getByRole("searchbox", { name: "全文搜索关键词" }).fill("星海词条");
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(page.locator(".search-result-link").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const active = document.querySelector('.app-sidebar__nav [aria-current="page"]')!;
      const indicator = document.querySelector('.sidebar-selection')!;
      return Math.abs(active.getBoundingClientRect().y - indicator.getBoundingClientRect().y);
    })).toBeLessThan(2);
    await test.info().attach("search-button-style", { body: JSON.stringify(await page.getByRole("button", { name: "搜索", exact: true }).evaluate(button => {
      const style = getComputedStyle(button);
      return { background: style.background, color: style.color, disabled: (button as HTMLButtonElement).disabled, classes: button.className };
    })), contentType: "application/json" });
    await page.screenshot({ path: test.info().outputPath("search-results.png") });
    await page.locator(".search-result-link").first().click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    await expect(page.getByTestId("reading-scroller")).toContainText("星海词条");
    if (!await page.getByRole("button", { name: "阅读外观设置", exact: true }).isVisible()) await page.getByRole("button", { name: "阅读工具", exact: true }).click();
    await page.getByRole("button", { name: "阅读外观设置", exact: true }).click();
    await page.getByRole("button", { name: "滚动阅读", exact: true }).click();
    await page.getByRole("button", { name: "收起阅读外观", exact: true }).click();
    const scroller = page.getByTestId("reading-scroller");
    const before = await scroller.evaluate(node => node.scrollTop);
    await openReaderTool(page,"自动滚动");
    await expect(page.getByRole("group", { name: "自动滚动控制" })).toBeVisible();
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(before);
    await scroller.hover({ position: { x: 400, y: 300 } });
    await page.mouse.wheel(0, 120);
    await expect(page.getByRole("group", { name: "自动滚动控制" })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("search-reading.png") });
  } finally {
    await app.close();
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error("Unexpected test path");
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("EPUB footnotes, imported fonts, publisher layout, presets and local dictionary work through the UI", async () => {
  test.setTimeout(150_000);
  const root = await mkdtemp(join(tmpdir(), "reader-extras-"));
  const profile = join(root, "profile");
  const file = join(root, "扩展验收.epub");
  const dictionary = join(root, "词库.json");
  await writeFile(dictionary, JSON.stringify({ "星海": ["用于离线查词验证的本地释义。"] }));
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file("book.opf", '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>扩展验收</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="n" href="notes.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/><itemref idref="n"/></spine></package>');
  zip.file("chapter.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><style>body{font-family:serif;color:rgb(30,40,50)}p{font-size:18px}</style></head><body><h1>第一章</h1><p id="words">星海里的阅读故事。<a id="note-link" epub:type="noteref" role="doc-noteref" href="notes.xhtml#note">[1]</a></p>' + '<p>自动滚动时应能保持顺畅，并在手动操作时立即暂停。</p>'.repeat(120) + '</body></html>');
  zip.file("notes.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><aside id="note" epub:type="footnote" role="doc-footnote"><p>这里是独立脚注的解释内容。</p></aside></body></html>');
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  const db = openDatabase(profile);
  try { await new LibraryService(db.db, profile).importEpub(file); } finally { db.close(); }
  const app = await electron.launch({ ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve("out/main/index.js")] }), env: { ...process.env, READER_DATA_ROOT: profile } });
  try {
    const page = await app.firstWindow();
    await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: "打开《扩展验收》", exact: true }).click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    const runner = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    const before = await runner.getAttribute("data-cfi");
    await runner.evaluate(() => {
      const view = document.querySelector("foliate-view") as any;
      view.renderer.getContents()[0].doc.querySelector("#note-link").click();
    });
    const noteDialog = page.frameLocator('iframe[title="EPUB 正文"]').getByRole("dialog", { name: "脚注", exact: true });
    await expect(noteDialog).toBeVisible();
    await expect.poll(() => runner.evaluate(() => {
      const view = document.querySelector('dialog[open] foliate-view') as any;
      return view?.renderer.getContents()[0]?.doc.body.textContent;
    })).toContain("独立脚注");
    await expect.poll(async () => (await noteDialog.boundingBox())!.height).toBeLessThan(350);
    await page.screenshot({ path: test.info().outputPath("footnote.png") });
    await noteDialog.getByRole("button", { name: "返回阅读", exact: true }).click();
    await expect(runner).toHaveAttribute("data-cfi", before!);
    await page.keyboard.press("KeyV");
    await page.getByRole("button", { name: "星海主题", exact: true }).click();
    await appearanceTab(page,"字体");
    await expect(page.getByRole("combobox",{name:"具体字体",exact:true})).toBeEnabled();
    await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ["C:\\Windows\\Fonts\\arial.ttf"] }); });
    await page.getByRole("button", { name: "导入字体", exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.extras!.fonts()).custom.length)).toBe(1);
    await expect.poll(() => runner.evaluate(async () => {
      const view = document.querySelector("foliate-view") as any;
      const doc = view.renderer.getContents()[0].doc;
      const family = doc.defaultView.getComputedStyle(doc.querySelector("p")).fontFamily;
      const name = family.match(/Aetherbound-[0-9a-f-]+/)?.[0];
      if (!name) return false;
      return (await doc.fonts.load(`16px "${name}"`)).length > 0;
    })).toBe(true);
    await appearanceTab(page,"常用");
    await page.getByText("保存与管理预设",{exact:true}).click();
    await page.getByRole("textbox", { name: "阅读预设名称", exact: true }).fill("我的正文");
    await page.getByRole("button", { name: "保存当前排版", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "应用阅读预设", exact: true })).toBeEnabled();
    await appearanceTab(page,"更多");
    await page.getByRole("button", { name: "原书排版", exact: true }).click();
    await appearanceTab(page,"常用");
    await expect(page.getByRole("spinbutton", { name: "字号数值", exact: true })).toBeDisabled();
    await expect(runner).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect.poll(() => runner.evaluate(() => {
      const doc = (document.querySelector("foliate-view") as any).renderer.getContents()[0].doc;
      return doc.defaultView.getComputedStyle(doc.querySelector("p")).color;
    })).toBe("rgb(30, 40, 50)");
    await chooseReaderOption(page,"应用阅读预设","我的正文");
    await expect(page.getByRole("spinbutton", { name: "字号数值", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "收起阅读外观", exact: true }).click();
    await openReaderTool(page,"词典");
    const dictDialog = page.getByRole("dialog", { name: "词典", exact: true });
    await dictDialog.getByRole("textbox", { name: "查询词语", exact: true }).fill("星海");
    await dictDialog.getByText("管理本地词库", { exact: true }).click();
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, dictionary);
    await dictDialog.getByRole("button", { name: "导入本地词库", exact: true }).click();
    await expect(dictDialog).toContainText("已导入 1 个词条");
    await dictDialog.getByRole("button", { name: "查本地词库", exact: true }).click();
    await expect(dictDialog).toContainText("用于离线查词验证的本地释义");
    await page.screenshot({ path: test.info().outputPath("dictionary.png") });
    await dictDialog.getByRole("button", { name: "返回阅读", exact: true }).click();
    await openReaderTool(page,"阅读统计");
    await expect(page.getByRole("dialog", { name: "阅读统计", exact: true })).toContainText("累计阅读");
    await page.getByRole("dialog", { name: "阅读统计", exact: true }).getByRole("button", { name: "返回阅读", exact: true }).click();
    await page.getByRole("button", { name: "阅读外观设置", exact: true }).click();
    await page.getByRole("button", { name: "滚动阅读", exact: true }).click();
    await page.getByRole("button", { name: "收起阅读外观", exact: true }).click();
    await expect.poll(() => runner.evaluate(() => (document.querySelector("foliate-view") as any).renderer.scrolled)).toBe(true);
    const position = await runner.getAttribute("data-cfi");
    await openReaderTool(page,"自动滚动");
    await expect.poll(() => runner.getAttribute("data-cfi")).not.toBe(position);
    await runner.evaluate(() => (document.querySelector("foliate-view") as any).renderer.getContents()[0].doc.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    await expect(page.getByRole("group", { name: "自动滚动控制" })).toHaveCount(0);
    await page.reload();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.extras!.fonts()).custom.length)).toBe(1);
    expect(await page.evaluate(async () => (await window.readerApi.extras!.presets())[0]?.name)).toBe("我的正文");
    expect(await page.evaluate(async () => (await window.readerApi.extras!.lookup("星海"))?.source)).toBe("local");
  } finally {
    await app.close();
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error("Unexpected test path");
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
