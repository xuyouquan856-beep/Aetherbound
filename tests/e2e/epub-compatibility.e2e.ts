import { navigationTab } from "./fixtures/reader-controls.js";
import { expect, test, _electron as electron } from "@playwright/test";
import { access, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ProgressRepository } from "../../src/backend/storage/progress-repository.js";

test("old EPUB caches rebuild, invalid CFIs fall back within the chapter, and detached chapters release listeners", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-epub-compatibility-"));
  const profile = join(root, "profile");
  const file = join(root, "encoded.epub");
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const specialPaths = [
    { file: "chapter#x.html", href: "chapter%23x.html", title: "井号章" },
    { file: "chapter;x.htm", href: "chapter%3Bx.htm", title: "分号章" },
    { file: "chapter%20.xhtml", href: "chapter%2520.xhtml", title: "字面百分号章" },
    { file: "chapter .xhtml", href: "chapter%20.xhtml", title: "空格章" },
  ];
  const extraManifest = specialPaths.map((item, index) => `<item id="extra${index}" href="${item.href}" media-type="application/xhtml+xml"/>`).join("");
  const extraSpine = specialPaths.map((_, index) => `<itemref idref="extra${index}"/>`).join("");
  const extraNav = specialPaths.map(item => `<li><a href="${item.href}">${item.title}</a></li>`).join("");
  zip.file("EPUB/package.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>编码测试书</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="one" href="first.xhtml" media-type="application/xhtml+xml"/><item id="two" href="%E7%AC%AC%202%25.xhtml" media-type="application/xhtml+xml"/><item id="three" href="third.xhtml" media-type="application/xhtml+xml"/>${extraManifest}</manifest><spine><itemref idref="one"/><itemref idref="two"/><itemref idref="three"/>${extraSpine}</spine></package>`);
  zip.file("EPUB/nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><span>分组</span><ol><li><a href="first.xhtml">首章</a></li><li><a href="%E7%AC%AC%202%25.xhtml#%E5%B0%BE%E6%B3%A8">次章尾注</a></li><li><a href="third.xhtml">第三章</a></li>${extraNav}</ol></li></ol></nav></body></html>`);
  const longText = Array.from({ length: 1000 }, (_, index) => `<p>正文中的稳定内容 ${index + 1}。</p>`).join("");
  const xhtml = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`;
  zip.file("EPUB/first.xhtml", xhtml(longText));
  zip.file("EPUB/第 2%.xhtml", xhtml(`<script/>${longText}<p id="尾注">保留的尾注</p>`));
  zip.file("EPUB/third.xhtml", xhtml(longText));
  for (const item of specialPaths) zip.file(`EPUB/${item.file}`, xhtml(`<script/><p>${item.title}的正文</p>`));
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));

  const opened = openDatabase(profile);
  let cacheFormatMarker: string;
  try {
    const library = new LibraryService(opened.db, profile);
    const book = await library.importEpub(file);
    const { sourceRevision } = library.getSourceForBook(book.id);
    cacheFormatMarker = join(profile, "publications", book.id, sourceRevision, "prepared-epub-v4");
    await unlink(cacheFormatMarker);
    opened.db.prepare("INSERT INTO book_index_state(book_id,source_revision,state,indexed_units,total_units,updated_at) VALUES (?,?,'ready',0,0,'now')")
      .run(book.id, sourceRevision);
    new ProgressRepository(opened.db).save(book.id, {
      format: "epub", locatorVersion: 1, sourceRevision,
      primary: { kind: "epub", spineIndex: 1, spineHref: "EPUB/第 2%25.xhtml", engineLocator: { kind: "epub-cfi", value: "epubcfi(/6/999!/4/2:0)" } },
      progression: { resource: 0.5 },
      text: { exact: "", prefix: "", suffix: "" },
    }, new Date().toISOString());
  } finally { opened.close(); }

  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    const runner = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    const activeFrame = page.locator("[data-reader-phase]");
    await page.evaluate(() => {
      const observed = { resource: -1, keys: [] as string[] };
      Object.assign(window, { epubAuditObserved: observed });
      window.addEventListener("message", event => {
        if (event.origin !== "reader-rendition://epub") return;
        if (event.data?.event === "relocated") observed.resource = event.data.location.progression.resource;
        if (event.data?.event === "keystroke") observed.keys.push(event.data.binding.code);
      });
    });
    await page.getByRole("button", { name: "打开《编码测试书》" }).first().click();
    await expect(activeFrame).toHaveAttribute("data-reader-phase", "active");
    await access(cacheFormatMarker);
    await expect.poll(() => page.evaluate(async () =>
      (await window.readerApi.search.fulltext({ query: "井号章的正文", limit: 5, offset: 0 })).length),
    ).toBeGreaterThan(0);
    await expect(runner).toHaveAttribute("data-spine-index", "1");
    const readObservation = () => page.evaluate(() => (window as unknown as { epubAuditObserved: { resource: number; keys: string[] } }).epubAuditObserved);
    expect((await readObservation()).resource).toBeGreaterThan(0.25);
    expect((await readObservation()).resource).toBeLessThan(0.75);
    await runner.evaluate(() => {
      const view = document.querySelector("foliate-view") as HTMLElement & { renderer: { getContents(): Array<{ doc: Document }> } };
      Object.assign(window, { epubAuditPrevious: view.renderer.getContents()[0]?.doc });
    });
    async function goTo(label: string, index: number) {
      await navigationTab(page,"目录");
      await page.getByRole("complementary", { name: "目录" }).getByRole("button", { name: new RegExp(`(?:^| )${label}$`) }).click();
      await expect(runner).toHaveAttribute("data-spine-index", String(index));
    }
    for (let iteration = 0; iteration < 8; iteration++) {
      await goTo(iteration % 2 ? "次章尾注" : "首章", iteration % 2);
    }
    const externalBlocked = await runner.evaluate(() => {
      const previous = (window as unknown as { epubAuditPrevious: Document }).epubAuditPrevious;
      const view = document.querySelector("foliate-view") as HTMLElement & { renderer: { getContents(): Array<{ doc: Document }> } };
      const live = view.renderer.getContents()[0]?.doc;
      if (!live || live === previous || !live.getElementById("尾注")) throw new Error("Expected a newly loaded anchored chapter");
      previous.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyY", bubbles: true }));
      live.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK" }));
      return !view.dispatchEvent(new CustomEvent("external-link", {
        cancelable: true,
        detail: { href: "https://example.invalid/" },
      }));
    });
    expect(externalBlocked).toBe(true);
    await expect.poll(async () => (await readObservation()).keys).toContain("KeyJ");
    await expect.poll(async () => (await readObservation()).keys).toContain("KeyK");
    expect((await readObservation()).keys).not.toContain("KeyY");
    for (const [index, item] of specialPaths.entries()) {
      await goTo(item.title, index + 3);
      await expect.poll(() => runner.evaluate(() => {
        const view = document.querySelector("foliate-view") as HTMLElement & { renderer: { getContents(): Array<{ doc: Document }> } };
        return view.renderer.getContents().some(entry => entry.doc.body?.textContent?.trim()) ?
          view.renderer.getContents()[0].doc.body?.textContent?.trim() : null;
      })).toBe(`${item.title}的正文`);
    }
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("changing appearance keeps a fixed-layout EPUB on the same page", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-epub-fixed-"));
  const profile = join(root, "profile");
  const source = join(root, "fixed.epub");
  const zip = new JSZip();
  zip.file("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const pages = Array.from({ length: 10 }, (_, index) => index + 1);
  zip.file("book.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>固定页测试</dc:title><dc:language>zh-CN</dc:language><meta property="rendition:layout">pre-paginated</meta><meta property="rendition:spread">none</meta></metadata><manifest>${pages.map(index => `<item id="p${index}" href="p${index}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${pages.map(index => `<itemref idref="p${index}"/>`).join("")}</spine></package>`);
  for (const index of pages) zip.file(`p${index}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="viewport" content="width=600,height=800"/></head><body><p>固定页面 ${index}</p></body></html>`);
  await writeFile(source, await zip.generateAsync({ type: "uint8array" }));
  const opened = openDatabase(profile);
  try { await new LibraryService(opened.db, profile).importEpub(source); }
  finally { opened.close(); }
  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "打开《固定页测试》" }).first().click();
    await expect(page.locator("[data-reader-phase]")).toHaveAttribute("data-reader-phase", "active");
    const runner = page.frameLocator('iframe[title="EPUB 正文"]').locator("html");
    await expect(runner).toHaveAttribute("data-spine-index", "0");
    const location = await runner.getAttribute("data-cfi");
    await page.locator('iframe[title="EPUB 正文"]').evaluate(async (element: HTMLIFrameElement) => {
      const params = new URL(element.src).searchParams;
      const identity = { bookId: params.get("bookId"), sourceRevision: params.get("sourceRevision"), nonce: params.get("nonce") };
      const appearance = await window.readerApi.settings.getAppearance();
      element.contentWindow!.postMessage({ channel: "reader-epub-command", version: 1,
        ...identity, command: "applyLayout", transactionId: 100, appearance: { ...appearance, fontSize: appearance.fontSize + 2 } }, "reader-rendition://epub");
    });
    await expect(runner).toHaveAttribute("data-layout-transaction", "100");
    await expect(runner).toHaveAttribute("data-spine-index", "0");
    await expect(runner).toHaveAttribute("data-cfi", location!);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
