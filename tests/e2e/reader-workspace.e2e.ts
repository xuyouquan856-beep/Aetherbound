import {
  test,
  expect,
  _electron as electron,
  type Page,
} from "@playwright/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import JSZip from "jszip";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ReadingRecordsService } from "../../src/backend/records/reading-records-service.js";

async function launch(format: "txt" | "epub", stress = false) {
  const chapterCount = stress ? 500 : 50;
  const root = await mkdtemp(join(tmpdir(), "reader-workspace-"));
  const profile = join(root, "profile");
  const file = join(root, `工作区试读.${format}`);
  if (format === "txt")
    await writeFile(
      file,
      "第一章\n\n她终于意识到，家乡不是一处地方，而是那些仍然等待她的人。这句话让她久久不能平静。\n\n" +
        "夜色中的山路很长，她决定继续向前。\n\n".repeat(300),
    );
  else {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip");
    zip.file(
      "META-INF/container.xml",
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    );
    zip.file(
      "book.opf",
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>工作区试读</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="image" href="image.png" media-type="image/png"/>' +
        Array.from(
          { length: chapterCount },
          (_, i) =>
            `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`,
        ).join("") +
        (stress
          ? Array.from(
              { length: 99 },
              (_, i) =>
                `<item id="image${i + 1}" href="image${i + 1}.png" media-type="image/png"/>`,
            ).join("")
          : "") +
        "</manifest><spine>" +
        Array.from(
          { length: chapterCount },
          (_, i) => `<itemref idref="c${i}"/>`,
        ).join("") +
        "</spine></package>",
    );
    zip.file(
      "nav.xhtml",
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>' +
        Array.from(
          { length: chapterCount },
          (_, i) =>
            `<li><a href="c${i}.xhtml">第${i + 1}章 旅途与星海</a></li>`,
        ).join("") +
        "</ol></nav></body></html>",
    );
    zip.file(
      "image.png",
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    if (stress)
      for (let i = 1; i < 100; i++)
        zip.file(
          `image${i}.png`,
          await zip.file("image.png")!.async("uint8array"),
        );
    for (let i = 0; i < chapterCount; i++)
      zip.file(
        `c${i}.xhtml`,
        `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第${i + 1}章</h1>${"<p>夜色中的山路很长，她决定继续向前。</p>".repeat(35)}<img src="${stress && i % 100 ? `image${i % 100}.png` : "image.png"}" alt="星海插图"/></body></html>`,
      );
    await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  }
  const db = openDatabase(profile);
  try {
    const library = new LibraryService(db.db, profile);
    const book =
      format === "txt"
        ? await library.importTxt(file)
        : await library.importEpub(file);
    if (stress) {
      const records = new ReadingRecordsService(db.db);
      for (let i = 0; i < 300; i++)
        records.save({
          kind: "note",
          bookId: book.id,
          bookTitle: book.title,
          author: book.author,
          text: `压力样本原文 ${i}`,
          note: `第${i}条个人想法，用于验证大列表浏览、筛选与切换。`,
          location: null,
          color: "cyan",
          enabled: false,
          pinned: false,
        });
    }
  } finally {
    db.close();
  }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    window.unmaximize();
    window.setSize(1200, 800);
  });
  await page
    .getByRole("region", { name: "最近加入" })
    .getByRole("button", { name: /打开《/ })
    .first()
    .click();
  await expect(page.locator("[data-reader-phase]")).toHaveAttribute(
    "data-reader-phase",
    "active",
  );
  return {
    app,
    page,
    cleanup: async () => {
      await app.close();
      if (dirname(resolve(root)) !== resolve(tmpdir()))
        throw Error("Unexpected test path");
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

test("navigation retains its position and images while both sidebars remain usable", async () => {
  test.setTimeout(120_000);
  const { app, page, cleanup } = await launch("epub");
  try {
    await page.keyboard.press("KeyC");
    const toc = page.getByRole("navigation", { name: "章节列表" });
    expect(
      await page
        .getByRole("complementary", { name: "目录", exact: true })
        .evaluate((element) => parseFloat(getComputedStyle(element).top)),
    ).toBe(0);
    await toc.evaluate((element) => {
      element.scrollTop = 700;
    });
    const top = await toc.evaluate((element) => element.scrollTop);
    expect(top).toBeGreaterThan(300);
    const nav = page.getByRole("tablist", { name: "阅读导航页签" });
    await nav.getByRole("tab", { name: "书签", exact: true }).click();
    await nav.getByRole("tab", { name: "目录", exact: true }).click();
    expect(
      Math.abs((await toc.evaluate((element) => element.scrollTop)) - top),
    ).toBeLessThan(3);
    await page
      .getByRole("button", { name: "阅读外观设置", exact: true })
      .click();
    await expect(
      page.getByRole("complementary", { name: "阅读导航", exact: true }),
    ).toHaveAttribute("data-open", "true");
    const appearance = page.getByRole("complementary", {
      name: "阅读外观",
      exact: true,
    });
    await expect(appearance).toBeVisible();
    const density = await appearance
      .locator(".appearance-form")
      .evaluate((element) => ({
        view: element.clientHeight,
        content: element.scrollHeight,
      }));
    expect(density.content / density.view).toBeLessThan(1.8);
    expect(await appearance.locator("select").count()).toBe(0);
    await nav.getByRole("tab", { name: "插图", exact: true }).click();
    await expect(page.locator(".epub-gallery-tile").first()).toBeVisible();
    await page
      .locator(".epub-gallery-tile")
      .first()
      .evaluate((element) => {
        (window as any).__retainedImageTile = element;
      });
    await nav.getByRole("tab", { name: "书签", exact: true }).click();
    await nav.getByRole("tab", { name: "插图", exact: true }).click();
    expect(
      await page
        .locator(".epub-gallery-tile")
        .first()
        .evaluate((element) => element === (window as any).__retainedImageTile),
    ).toBe(true);
    await page.locator(".epub-gallery-tile").first().click();
    const preview = page.getByRole("dialog");
    await preview
      .getByRole("combobox", { name: "选择正文位置", exact: true })
      .click();
    await expect(
      page.getByRole("listbox", { name: "选择正文位置", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toBeVisible();
    await preview
      .getByRole("button", { name: "关闭图片预览", exact: true })
      .click();
    const runner = page
      .frameLocator('iframe[title="EPUB 正文"]')
      .locator("html");
    const before = await runner.getAttribute("data-cfi");
    const transaction = await runner.getAttribute("data-layout-transaction");
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const [label, theme] of [
        ["夜间", "night"],
        ["星海", "library"],
        ["纸张", "paper"],
      ]) {
        await appearance
          .getByRole("button", { name: `${label}主题`, exact: true })
          .click();
        await expect(runner).toHaveAttribute("data-theme", theme);
      }
      for (const name of [
        "目录",
        "插图",
        "书签",
        "批注",
        "搜索",
        "插图",
      ] as const) {
        await nav.getByRole("tab", { name, exact: true }).click();
      }
    }
    expect(
      await page
        .locator(".epub-gallery-tile")
        .first()
        .evaluate((element) => element === (window as any).__retainedImageTile),
    ).toBe(true);
    expect(await runner.getAttribute("data-layout-transaction")).toBe(
      transaction,
    );
    await expect(runner).toHaveAttribute("data-cfi", before!);
    await appearance
      .getByRole("button", { name: "夜间主题", exact: true })
      .click();
    await expect(runner).toHaveAttribute("data-theme", "night");
    await expect(runner).toHaveAttribute("data-cfi", before!);
    expect(await runner.getAttribute("data-layout-transaction")).toBe(
      transaction,
    );
    await appearance.getByRole("tab", { name: "字体", exact: true }).click();
    await appearance
      .getByRole("combobox", { name: "正文字体", exact: true })
      .click();
    await page.getByRole("option", { name: "楷体", exact: true }).click();
    await expect(
      appearance.getByRole("combobox", { name: "正文字体", exact: true }),
    ).toHaveText(/楷体/);
    await appearance
      .getByRole("combobox", { name: "正文字体", exact: true })
      .click();
    await expect
      .poll(() =>
        page
          .locator(".reader-select-popup:popover-open")
          .evaluate((element) => element.contains(document.activeElement)),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".reader-select-popup:popover-open")).toHaveCount(
      0,
    );
    await expect(appearance).toHaveAttribute("data-open", "true");
    await expect
      .poll(() =>
        runner.evaluate(() => {
          const doc = (
            document.querySelector("foliate-view") as any
          ).renderer.getContents()[0].doc;
          return doc.defaultView.getComputedStyle(doc.querySelector("p")).color;
        }),
      )
      .toBe("rgb(230, 225, 216)");
    await appearance.getByRole("tab", { name: "常用", exact: true }).click();
    await page.screenshot({
      path: test.info().outputPath("dual-workspace.png"),
    });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setSize(1600, 950),
    );
    await expect
      .poll(() =>
        page
          .locator(".reader-stage")
          .evaluate((element) => element.getBoundingClientRect().width),
      )
      .toBeGreaterThan(800);
    await expect(appearance).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await appearance
      .getByRole("button", { name: "纸张主题", exact: true })
      .click();
    await expect(runner).toHaveAttribute("data-theme", "paper");
    await expect(
      page.getByRole("complementary", { name: "阅读导航", exact: true }),
    ).toHaveCSS("transition-duration", "0s");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setSize(900, 800),
    );
    const leftBounds = await page
      .getByRole("complementary", { name: "阅读导航", exact: true })
      .boundingBox();
    const rightBounds = await appearance.boundingBox();
    expect(leftBounds!.x + leftBounds!.width).toBeLessThanOrEqual(
      rightBounds!.x,
    );
    await page
      .getByRole("button", { name: "收起阅读外观", exact: true })
      .click();
    await expect(
      page.getByRole("complementary", { name: "阅读导航", exact: true }),
    ).toHaveAttribute("data-open", "true");
  } finally {
    await cleanup();
  }
});

async function selectPhrase(page: Page) {
  await page.getByTestId("reading-scroller").evaluate((scroller) => {
    const p = [...scroller.querySelectorAll("[data-txt-block]")].find(
      (element) => element.textContent?.startsWith("她终于意识到"),
    )!;
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    scroller.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  await expect(page.getByRole("toolbar", { name: "选文操作" })).toBeVisible();
}

test("one highlight becomes one note, while a quote has its own collection workflow", async () => {
  const { page, cleanup } = await launch("txt");
  try {
    await selectPhrase(page);
    await page.getByRole("button", { name: "高亮", exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.readerApi.records!.list()).length,
        ),
      )
      .toBe(1);
    await selectPhrase(page);
    await page.getByRole("button", { name: "笔记", exact: true }).click();
    const editor = page.getByRole("form", {
      name: "写想法",
      exact: true,
    });
    await editor
      .getByRole("textbox", { name: "我的想法", exact: true })
      .fill("她开始重新理解归属感，这才是我想保留的想法。");
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await expect(editor).not.toBeVisible();
    expect(
      await page.evaluate(
        async () => (await window.readerApi.records!.list()).length,
      ),
    ).toBe(1);
    await selectPhrase(page);
    await page
      .getByRole("toolbar", { name: "选文操作" })
      .getByRole("button", { name: "收藏语句", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.readerApi.records!.list()).length,
        ),
      )
      .toBe(2);
    if (
      !(await page
        .getByRole("button", { name: "笔记与摘录", exact: true })
        .isVisible())
    )
      await page.getByRole("button", { name: "阅读工具", exact: true }).click();
    if (
      !(await page
        .getByRole("complementary", { name: "笔记与摘录", exact: true })
        .isVisible())
    )
      await page
        .getByRole("button", { name: "笔记与摘录", exact: true })
        .click();
    const panel = page.getByRole("complementary", {
      name: "笔记与摘录",
      exact: true,
    });
    await expect(panel.locator(".reader-record")).toHaveCount(1);
    await expect(panel.locator(".reader-record-note")).toContainText(
      "重新理解归属感",
    );
    await expect(
      panel.getByRole("button", { name: "编辑想法", exact: true }),
    ).toBeVisible();
    expect(
      (await panel.locator(".reader-record").boundingBox())!.height,
    ).toBeLessThan(300);
    await panel.getByRole("tab", { name: /收藏/ }).click();
    await expect(
      panel.getByRole("button", { name: "整理收藏", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "编辑想法", exact: true }),
    ).toHaveCount(0);
    await panel.getByRole("button", { name: "整理收藏", exact: true }).click();
    const quote = page.getByRole("form", { name: "整理收藏", exact: true });
    await quote.getByText("添加收藏备注", { exact: true }).click();
    await quote
      .getByRole("textbox", { name: "收藏备注", exact: true })
      .fill("适合以后回顾这本书时重读。");
    await quote.getByRole("button", { name: "保存", exact: true }).click();
    await expect(quote).not.toBeVisible();
    await panel
      .getByRole("textbox", { name: "筛选阅读记录" })
      .fill("不存在的筛选词");
    const markedPoint = await page
      .getByTestId("reading-scroller")
      .locator("[data-txt-block]")
      .filter({ hasText: "她终于意识到" })
      .evaluate((paragraph) => {
        const range = document.createRange();
        range.setStart(paragraph.firstChild!, 1);
        range.setEnd(paragraph.firstChild!, 2);
        const rect = range.getClientRects()[0];
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
    await page.mouse.click(markedPoint.x, markedPoint.y);
    await expect(panel.getByRole("tab", { name: /^批注/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      panel.getByRole("textbox", { name: "筛选阅读记录" }),
    ).toHaveValue("");
    await panel.getByRole("checkbox", { name: /只看有想法/ }).check();
    await expect(panel.locator(".reader-record-note")).toContainText(
      "重新理解归属感",
    );
    await page.screenshot({
      path: test.info().outputPath("annotation-workflow.png"),
    });
  } finally {
    await cleanup();
  }
});

test("a large navigation workspace retains 500 chapters, 300 legacy notes and 100 lightweight image entries", async () => {
  test.setTimeout(120_000);
  const { page, cleanup } = await launch("epub", true);
  try {
    await page.keyboard.press("KeyC");
    const nav = page.getByRole("tablist", { name: "阅读导航页签" });
    const toc = page.getByRole("navigation", { name: "章节列表" });
    await expect(toc.locator(".chapter-link")).toHaveCount(500);
    await toc.evaluate((element) => {
      element.scrollTop = 7000;
    });
    const before = await toc.evaluate((element) => element.scrollTop);
    await nav.getByRole("tab", { name: "批注", exact: true }).click();
    const notes = page.getByRole("complementary", {
      name: "笔记与摘录",
      exact: true,
    });
    await notes.getByRole("checkbox", { name: /只看有想法/ }).check();
    await expect(notes.locator(".reader-record")).toHaveCount(300);
    await notes.getByRole("textbox", { name: "筛选阅读记录" }).fill("第299条");
    await expect(notes.locator(".reader-record")).toHaveCount(1);
    await nav.getByRole("tab", { name: "插图", exact: true }).click();
    await expect(page.locator(".epub-gallery-tile")).toHaveCount(24);
    for (let i = 0; i < 4; i++)
      await page.getByRole("button", { name: /显示更多图片/ }).click();
    await expect(page.locator(".epub-gallery-tile")).toHaveCount(100);
    await page
      .locator(".epub-gallery-tile")
      .first()
      .evaluate((element) => {
        (window as any).__stressImage = element;
      });
    for (let i = 0; i < 10; i++) {
      await nav.getByRole("tab", { name: "目录", exact: true }).click();
      expect(
        Math.abs((await toc.evaluate((element) => element.scrollTop)) - before),
      ).toBeLessThan(3);
      await nav.getByRole("tab", { name: "批注", exact: true }).click();
      await expect(
        notes.getByRole("textbox", { name: "筛选阅读记录" }),
      ).toHaveValue("第299条");
      await nav.getByRole("tab", { name: "插图", exact: true }).click();
      expect(
        await page
          .locator(".epub-gallery-tile")
          .first()
          .evaluate((element) => element === (window as any).__stressImage),
      ).toBe(true);
    }
    await expect(page.locator(".epub-gallery-tile")).toHaveCount(100);
  } finally {
    await cleanup();
  }
});

test("toolbar navigation reflects the active task and annotation editing stays beside the source", async () => {
  const { page, cleanup } = await launch("txt");
  try {
    await page.getByRole("button", { name: "阅读工具", exact: true }).click();
    const toolbar = page.getByRole("navigation", { name: "阅读工具栏" });
    const directory = toolbar.getByRole("button", {
      name: "阅读导航",
      exact: true,
    });
    const annotations = toolbar.getByRole("button", {
      name: "笔记与摘录",
      exact: true,
    });
    await directory.click();
    await annotations.click();
    await expect(directory).toHaveAttribute("aria-pressed", "false");
    await expect(annotations).toHaveAttribute("aria-pressed", "true");
    await directory.click();
    await expect(
      page.getByRole("complementary", { name: "目录", exact: true }),
    ).toBeVisible();
    await annotations.click();
    const categories = page.getByRole("tablist", { name: "批注分类" });
    await expect(categories.getByRole("tab")).toHaveCount(2);
    await selectPhrase(page);
    await page.getByRole("button", { name: "笔记", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "原文与我的想法" }),
    ).toHaveCount(0);
    const editor = page.getByRole("form", { name: "写想法", exact: true });
    await expect(editor).toBeVisible();
    await editor
      .getByRole("textbox", { name: "我的想法", exact: true })
      .fill("原文旁保留的未保存想法");
    await page
      .getByRole("tablist", { name: "阅读导航页签" })
      .getByRole("tab", { name: "目录", exact: true })
      .click();
    await annotations.click();
    await expect(
      editor.getByRole("textbox", { name: "我的想法", exact: true }),
    ).toHaveValue("原文旁保留的未保存想法");
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await expect(editor).toHaveCount(0);
    const card = page
      .locator(".reader-record")
      .filter({ hasText: "原文旁保留的未保存想法" });
    await card
      .getByRole("button", { name: "更多批注操作", exact: true })
      .click();
    const menu = page.getByRole("menu", { name: "更多批注操作", exact: true });
    expect((await menu.boundingBox())!.width).toBeLessThan(250);
    const sidebarBounds = (await page
      .getByRole("complementary", { name: "阅读导航", exact: true })
      .boundingBox())!;
    const menuBounds = (await menu.boundingBox())!;
    expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(
      sidebarBounds.x + sidebarBounds.width,
    );
    await expect(menu.getByRole("menuitem").first()).toHaveCSS(
      "text-align",
      "left",
    );
    await menu.getByRole("menuitem", { name: "删除批注", exact: true }).click();
    await expect(menu).not.toBeVisible();
    await expect(
      card.getByRole("button", { name: "更多批注操作", exact: true }),
    ).toHaveCount(0);
    await expect(
      card.getByRole("button", { name: "确认删除", exact: true }),
    ).toBeFocused();
    await page.screenshot({
      path: test.info().outputPath("record-delete-confirm.png"),
    });
    await card.getByRole("button", { name: "保留", exact: true }).click();
    await expect(
      card.getByRole("button", { name: "更多批注操作", exact: true }),
    ).toBeVisible();
  } finally {
    await cleanup();
  }
});

for (const format of ["txt", "epub"] as const)
  test(`${format} inline drafts survive navigation, save failure and a canceled leave`, async () => {
    const { app, page, cleanup } = await launch(format);
    try {
      if (format === "txt") await selectPhrase(page);
      else {
        await page
          .frameLocator('iframe[title="EPUB 正文"]')
          .locator("html")
          .evaluate(() => {
            const doc = (
              document.querySelector("foliate-view") as any
            ).renderer.getContents()[0].doc as Document;
            const p = doc.querySelector("p")!;
            const range = doc.createRange();
            range.selectNodeContents(p);
            doc.defaultView!.getSelection()!.removeAllRanges();
            doc.defaultView!.getSelection()!.addRange(range);
            doc.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
          });
      }
      await page.getByRole("button", { name: "笔记", exact: true }).click();
      const editor = page.getByRole("form", { name: "写想法", exact: true });
      const thought = editor.getByRole("textbox", {
        name: "我的想法",
        exact: true,
      });
      await thought.fill("保存失败也不能丢掉这段想法。");
      await expect(page.locator(".reader-sidebar")).toHaveCSS(
        "transform",
        "none",
      );
      await page.screenshot({
        path: test.info().outputPath(`${format}-inline-draft.png`),
      });
      await page
        .getByRole("navigation", { name: "阅读工具栏" })
        .getByRole("button", { name: "书库", exact: true })
        .click();
      await expect(
        editor.getByText("还有未保存的修改。", { exact: true }),
      ).toBeVisible();
      await editor
        .getByRole("button", { name: "继续编辑", exact: true })
        .click();
      await expect(thought).toBeFocused();
      await expect(thought).toHaveValue("保存失败也不能丢掉这段想法。");
      await app.evaluate(({ ipcMain }) => {
        const channel = "reader:records:save";
        const original = (ipcMain as any)._invokeHandlers.get(channel);
        let fail = true;
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (event, ...args) => {
          if (fail) {
            fail = false;
            throw Error("Injected storage failure");
          }
          return original(event, ...args);
        });
      });
      await editor.getByRole("button", { name: "保存", exact: true }).click();
      await expect(editor.getByRole("alert")).toContainText("保存失败");
      await expect(thought).toHaveValue("保存失败也不能丢掉这段想法。");
      await thought.press("Control+Enter");
      await expect(editor).toHaveCount(0);
      const records = await page.evaluate(() =>
        window.readerApi.records!.list(),
      );
      expect(records).toHaveLength(1);
      expect(records[0].kind).toBe("note");
      const card = page
        .locator(".reader-record")
        .filter({ hasText: "保存失败也不能丢掉这段想法。" });
      await card.getByRole("button", { name: "标记颜色", exact: true }).click();
      await page.getByRole("menuitem", { name: "浅金", exact: true }).click();
      await expect(card).toHaveAttribute("data-color", "yellow");
      await expect(
        page.getByRole("form", { name: "写想法", exact: true }),
      ).toHaveCount(0);
      await card.getByRole("button", { name: "编辑想法", exact: true }).click();
      await editor
        .getByRole("textbox", { name: "我的想法", exact: true })
        .fill("");
      await editor.getByRole("button", { name: "保存", exact: true }).click();
      await expect(editor).toHaveCount(0);
      const cleared = await page.evaluate(() =>
        window.readerApi.records!.list(),
      );
      expect(cleared[0]).toMatchObject({
        kind: "highlight",
        note: "",
        color: "yellow",
      });
      await page.getByRole("checkbox", { name: /只看有想法/ }).check();
      await expect(page.locator(".reader-record")).toHaveCount(0);
      await page.getByRole("checkbox", { name: /只看有想法/ }).uncheck();
      await expect(page.locator(".reader-record")).toHaveCount(1);
      await page.screenshot({
        path: test.info().outputPath(`${format}-annotation-refined.png`),
      });
      await page
        .locator(".reader-record")
        .getByRole("button", { name: "添加想法", exact: true })
        .click();
      await editor
        .getByRole("textbox", { name: "我的想法", exact: true })
        .fill("保存并离开书库");
      await page
        .getByRole("navigation", { name: "阅读工具栏" })
        .getByRole("button", { name: "书库", exact: true })
        .click();
      await editor
        .getByRole("button", { name: "保存并继续", exact: true })
        .click();
      await expect(
        page.getByRole("region", { name: "最近加入" }),
      ).toBeVisible();
      expect(
        (await page.evaluate(() => window.readerApi.records!.list()))[0].note,
      ).toBe("保存并离开书库");
    } finally {
      await cleanup();
    }
  });

test("long quotes use a collection preview and require an excerpt only for home display", async () => {
  const { app, page, cleanup } = await launch("txt");
  try {
    await page.getByTestId("reading-scroller").evaluate((scroller) => {
      const paragraphs = scroller.querySelectorAll("[data-txt-block]");
      const range = document.createRange();
      range.setStart(paragraphs[1].firstChild!, 0);
      range.setEnd(paragraphs[20].firstChild!, 10);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      scroller.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await page.getByRole("button", { name: "收藏语句", exact: true }).click();
    await page.getByRole("button", { name: "阅读工具", exact: true }).click();
    await page.getByRole("button", { name: "笔记与摘录", exact: true }).click();
    await page
      .getByRole("tablist", { name: "批注分类" })
      .getByRole("tab", { name: /收藏/ })
      .click();
    await page.getByRole("button", { name: "整理收藏", exact: true }).click();
    const editor = page.getByRole("form", { name: "整理收藏", exact: true });
    await expect(
      editor.getByRole("textbox", { name: "我的想法", exact: true }),
    ).toHaveCount(0);
    await expect(
      editor.getByRole("button", { name: "仅收藏", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await editor.getByRole("button", { name: "首页展示", exact: true }).click();
    await expect(
      editor.getByRole("button", { name: "保存", exact: true }),
    ).toBeDisabled();
    await editor
      .getByRole("textbox", { name: "首页展示节选", exact: true })
      .fill("家乡是那些仍然等待她的人。");
    await expect(
      editor.getByRole("region", { name: "首页语句预览" }),
    ).toContainText("家乡是那些仍然等待她的人。");
    await expect(page.locator(".reader-sidebar")).toHaveCSS(
      "transform",
      "none",
    );

    expect(
      (await page.locator(".reader-sidebar").boundingBox())!.x,
    ).toBeGreaterThanOrEqual(-0.5);
    await page.screenshot({
      path: test.info().outputPath("quote-editor-refined.png"),
    });
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      win.setContentSize(1200, 900);
      win.webContents.setZoomFactor(2);
    });
    await editor
      .getByRole("button", { name: "保存", exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      editor.getByRole("button", { name: "保存", exact: true }),
    ).toBeInViewport();
    const nativeCapture = await app.evaluate(async ({ BrowserWindow }) =>
      (
        await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()
      ).toDataURL(),
    );
    await writeFile(
      test.info().outputPath("quote-editor-200percent.png"),
      Buffer.from(nativeCapture.split(",")[1], "base64"),
    );
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await expect(editor).toHaveCount(0);
    const record = (
      await page.evaluate(() => window.readerApi.records!.list())
    )[0];
    expect(record.enabled).toBe(true);
    expect(record.excerpt).toBe("家乡是那些仍然等待她的人。");
    expect(record.text.length).toBeGreaterThan(220);
  } finally {
    await cleanup();
  }
});

for (const format of ["txt", "epub"] as const)
  test(`${format} native small windows retain usable reading controls and restore requested zoom`, async () => {
    test.setTimeout(120_000);
    const { app, page, cleanup } = await launch(format);
    try {
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getMinimumSize())).toEqual([480, 360]);
      if (!(await page.getByRole("button", { name: "更多阅读工具", exact: true }).isVisible()))
        await page.getByRole("button", { name: "阅读工具", exact: true }).click();
      for (const [width, height] of [[720, 520], [480, 360], [640, 420]]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size[0]!, size[1]!), [width!, height!]);
        // Windows rounds the invisible resize frame at fractional display scales.
        await expect.poll(() => app.evaluate(({ BrowserWindow }, size) => { const bounds = BrowserWindow.getAllWindows()[0]!.getContentBounds(); return Math.max(Math.abs(bounds.width - size[0]!), Math.abs(bounds.height - size[1]!)); }, [width!, height!])).toBeLessThanOrEqual(3);
        await expect.poll(async () => Math.abs(await page.evaluate(() => innerWidth) - width!)).toBeLessThanOrEqual(3);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const toolbar = page.getByRole("navigation", { name: "阅读工具栏" });
        for (const button of await toolbar.getByRole("button").all()) await expect(button).toBeInViewport();
        await page.getByRole("button", { name: "更多阅读工具", exact: true }).click();
        const menu = page.getByRole("menu", { name: "更多阅读工具", exact: true });
        await expect(menu).toBeInViewport();
        expect(await menu.locator("..").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "阅读外观设置", exact: true }).click();
        const settings = page.getByRole("complementary", { name: "阅读外观", exact: true });
        await expect(settings).toBeInViewport();
        await expect.poll(() => settings.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1; })).toBe(true);
        expect(await settings.locator(".appearance-form").evaluate(element => element.clientHeight)).toBeGreaterThan(60);
        const size = settings.getByRole("spinbutton", { name: "字号数值", exact: true });
        await size.fill("24"); await size.blur();
        await expect(size).toHaveValue("24");
        if (width === 480) {
          const capture = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toDataURL());
          await writeFile(test.info().outputPath(`${format}-480x360-settings.png`), Buffer.from(capture.split(",")[1], "base64"));
        }
        await settings.getByRole("button", { name: "收起阅读外观", exact: true }).click();
        await expect(settings).not.toBeVisible();
        await expect.poll(() => page.locator(".reader-panel--appearance").evaluate(element => element.getAnimations().filter(animation => animation.playState === "running").length)).toBe(0);
        if (width === 480) {
          const capture = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toDataURL());
          await writeFile(test.info().outputPath(`${format}-480x360.png`), Buffer.from(capture.split(",")[1], "base64"));
        }
      }
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        win.setSize(1200, 800);
        for (let i = 0; i < 8; i++) win.webContents.sendInputEvent({ type: "keyDown", keyCode: "=", modifiers: ["control"] });
      });
      const requested = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor());
      expect(requested).toBeGreaterThan(1.9);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(480, 360));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(320);
      await expect.poll(() => page.evaluate(() => innerHeight)).toBeGreaterThanOrEqual(200);
      await page.getByRole("button", { name: "更多阅读工具", exact: true }).click();
      await page.getByRole("menuitem", { name: "词典", exact: true }).click();
      await page.getByRole("dialog", { name: "词典", exact: true }).getByRole("button", { name: "返回阅读", exact: true }).click();
      await page.getByRole("button", { name: "阅读外观设置", exact: true }).click();
      const enlargedSettings = page.getByRole("complementary", { name: "阅读外观", exact: true });
      expect(await enlargedSettings.locator(".appearance-form").evaluate(element => element.clientHeight)).toBeGreaterThan(60);
      await enlargedSettings.getByRole("button", { name: "收起阅读外观", exact: true }).click();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1200, 800));
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor())).toBeCloseTo(requested, 4);
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: "0", modifiers: ["control"] });
        win.setSize(480, 360);
      });
      await expect.poll(async () => Math.abs(await page.evaluate(() => innerWidth) - 480)).toBeLessThanOrEqual(3);
      await page.getByRole("button", { name: "阅读导航", exact: true }).click();
      const navigation = page.getByRole("complementary", { name: "阅读导航", exact: true });
      await expect.poll(() => navigation.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.left >= -1 && rect.right <= innerWidth + 1; })).toBe(true);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "书库", exact: true }).click();
      await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "suspended");
      await page.getByRole("button", { name: "全部书籍", exact: true }).click();
      const library = page.locator(".app-shell__page");
      const capture = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toDataURL());
      await writeFile(test.info().outputPath(`${format}-480x360-library.png`), Buffer.from(capture.split(",")[1], "base64"));
      expect(await library.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      const book = library.getByRole("button", { name: /打开《/ }).first();
      await book.scrollIntoViewIfNeeded();
      await book.click();
      await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
      if (!(await page.getByRole("button", { name: "阅读外观设置", exact: true }).isVisible()))
        await page.getByRole("button", { name: "阅读工具", exact: true }).click();
      await page.getByRole("button", { name: "阅读外观设置", exact: true }).click();
      const paginationSettings = page.getByRole("complementary", { name: "阅读外观", exact: true });
      await paginationSettings.getByRole("button", { name: "分页阅读", exact: true }).click();
      await paginationSettings.getByRole("tab", { name: "排版", exact: true }).click();
      await paginationSettings.getByRole("button", { name: "双栏阅读", exact: true }).click();
      await paginationSettings.getByRole("button", { name: "收起阅读外观", exact: true }).click();
      await expect(paginationSettings).not.toBeVisible();
      if (format === "txt") {
        const scroller = page.getByTestId("reading-scroller");
        await expect(scroller).toHaveAttribute("data-flow", "paginated");
        await expect(scroller).toHaveAttribute("data-columns", "1");
        const position = async () => `${await page.locator(".reader-chapter-sr").innerText()}:${await scroller.evaluate(element => element.scrollLeft)}`;
        const before = await position();
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        // Page turns may scroll within a chapter or cross a chapter boundary.
        await expect.poll(position).not.toBe(before);
      } else {
        const html = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
        await expect(html).toHaveAttribute("data-layout-state", "stable");
        expect(await html.evaluate(() => (document.querySelector("foliate-view") as any).renderer.getAttribute("max-column-count"))).toBe("1");
        const before = await html.getAttribute("data-cfi");
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await expect.poll(() => html.getAttribute("data-cfi")).not.toBe(before);
      }
      const paginated = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toDataURL());
      await writeFile(test.info().outputPath(`${format}-480x360-paginated.png`), Buffer.from(paginated.split(",")[1], "base64"));
    } finally { await cleanup(); }
  });

for (const format of ["txt", "epub"] as const)
  test(`${format} menus and reader layout adapt through window sizes and continued zoom`, async () => {
    test.setTimeout(120_000);
    const { app, page, cleanup } = await launch(format);
    try {
      await page.evaluate(async () =>
        window.readerApi.settings.updateAppearance({
          ...(await window.readerApi.settings.getAppearance()),
          txtColumns: "double",
          epubColumns: "double",
          txtFlow: "paginated",
          epubFlow: "paginated",
        }),
      );
      await page.reload();
      await page
        .getByRole("region", { name: "最近加入" })
        .getByRole("button", { name: /打开《/ })
        .first()
        .click();
      await expect(page.locator("[data-reader-phase]")).toHaveAttribute(
        "data-reader-phase",
        "active",
      );
      const columns = () =>
        format === "txt"
          ? page.getByTestId("reading-scroller").getAttribute("data-columns")
          : page
              .frameLocator('iframe[title="EPUB 正文"]')
              .locator("html")
              .evaluate(() =>
                String(
                  (
                    document.querySelector("foliate-view") as any
                  ).renderer.getAttribute("max-column-count"),
                ),
              );
      for (const zoom of [1, 0.5, 0.75, 1.25, 1.75, 2, 2.5, 3, 0.75]) {
        await app.evaluate(
          ({ BrowserWindow }, factor) =>
            BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(factor),
          zoom,
        );
        await expect
          .poll(() => page.evaluate(() => innerWidth))
          .toBeCloseTo(1200 / zoom, -1);
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        if (
          !(await page
            .getByRole("button", { name: "更多阅读工具", exact: true })
            .isVisible())
        )
          await page
            .getByRole("button", { name: "阅读工具", exact: true })
            .click();
        const toolbar = page.getByRole("navigation", { name: "阅读工具栏" });
        for (const button of await toolbar.getByRole("button").all())
          await expect(button).toBeInViewport();
        await page
          .getByRole("button", { name: "更多阅读工具", exact: true })
          .click();
        const menu = page.getByRole("menu", {
          name: "更多阅读工具",
          exact: true,
        });
        await expect(menu).toBeVisible();
        expect(
          await menu.evaluate(
            (element) => element.scrollWidth <= element.clientWidth + 1,
          ),
        ).toBe(true);
        expect(
          await menu
            .locator("..")
            .evaluate(
              (element) => element.scrollHeight <= element.clientHeight + 1,
            ),
        ).toBe(true);
        if (zoom === 1 || zoom === 2.5) {
          const capture = await app.evaluate(async ({ BrowserWindow }) =>
            (
              await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()
            ).toDataURL(),
          );
          await writeFile(
            test.info().outputPath(`${format}-menu-${zoom}.png`),
            Buffer.from(capture.split(",")[1], "base64"),
          );
        }
        await page.keyboard.press("Escape");
        if (zoom >= 1.75) await expect.poll(columns).toBe("1");
        if (zoom <= 0.75) await expect.poll(columns).toBe("2");
        if (zoom === 2.5) {
          await page
            .getByRole("button", { name: "阅读导航", exact: true })
            .click();
          await page
            .getByRole("button", { name: "阅读外观设置", exact: true })
            .click();
          const settings = page.getByRole("complementary", {
            name: "阅读外观",
            exact: true,
          });
          await expect(settings).toBeVisible();
          expect((await settings.boundingBox())!.width).toBeGreaterThan(280);
          await expect(
            page.getByRole("complementary", { name: "阅读导航", exact: true }),
          ).not.toBeVisible();
          await page
            .getByRole("button", { name: "阅读导航", exact: true })
            .click();
          await expect(
            page.getByRole("complementary", { name: "阅读导航", exact: true }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(settings).toBeVisible();
          await page
            .getByRole("button", { name: "收起阅读外观", exact: true })
            .click();
        }
      }
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1),
      );
      await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0]!;win.setSize(960,640);win.webContents.setZoomFactor(3);});
    await expect.poll(()=>page.evaluate(()=>innerWidth)).toBeLessThanOrEqual(321);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await page.getByRole("button",{name:"更多阅读工具",exact:true}).click();
    const smallMenu=page.getByRole("menu",{name:"更多阅读工具",exact:true});
    await expect(smallMenu).toBeVisible();
    expect(await smallMenu.locator("..").evaluate(element=>element.scrollWidth<=element.clientWidth+1&&element.scrollHeight<=element.clientHeight+1)).toBe(true);
    await smallMenu.getByRole("menuitem",{name:"词典",exact:true}).click();
    await page.getByRole("dialog",{name:"词典",exact:true}).getByRole("button",{name:"返回阅读",exact:true}).click();
    await page.getByRole("button",{name:"阅读外观设置",exact:true}).click();
    const tinySettings=page.getByRole("complementary",{name:"阅读外观",exact:true});
    expect(await tinySettings.locator(".appearance-form").evaluate(element=>element.clientHeight)).toBeGreaterThan(60);
    const sizeField=tinySettings.getByRole("spinbutton",{name:"字号数值",exact:true});
    await sizeField.fill("24");await sizeField.blur();
    await expect(sizeField).toHaveValue("24");
    await tinySettings.getByRole("button",{name:"收起阅读外观",exact:true}).click();
    const nativeKey = async (key: string) =>
        app.evaluate(({ BrowserWindow }, keyCode) => {
          const contents = BrowserWindow.getAllWindows()[0]!.webContents;
          contents.sendInputEvent({
            type: "keyDown",
            keyCode,
            modifiers: ["control"],
          });
          contents.sendInputEvent({
            type: "keyUp",
            keyCode,
            modifiers: ["control"],
          });
        }, key);
      for (let i = 0; i < 10; i++) await nativeKey("=");
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel(),
          ),
        )
        .toBeGreaterThan(3);
      await nativeKey("0");
      for (let i = 0; i < 10; i++) await nativeKey("-");
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel(),
          ),
        )
        .toBeLessThan(-3);
      await nativeKey("0");
      await expect
        .poll(() =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
          ),
        )
        .toBe(1);
    } finally {
      await cleanup();
    }
  });
