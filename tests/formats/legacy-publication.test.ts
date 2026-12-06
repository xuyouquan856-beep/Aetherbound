import { expect, it } from "vitest";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import { convertLegacyPublication } from "../../src/formats/legacy/convert.js";
import { EpubBookFormatAdapter } from "../../src/formats/epub/adapter.js";

const fixture = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><author><first-name>林舟</first-name></author><book-title>旧日之书</book-title>
    <coverpage><image l:href="#cover"/></coverpage><lang>zh</lang>
  </title-info></description>
  <body><section id="first"><title><p>第一章</p></title><p>风声入夜。<a l:href="#second">继续</a></p></section>
    <section id="second"><title><p>第二章</p></title><p>夜雨过桥。<a l:href="https://example.invalid/">外链</a></p></section></body>
  <binary id="cover" content-type="image/png">iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1sAAAAASUVORK5CYII=</binary>
</FictionBook>`;

it("converts FB2 metadata, cover, chapters and safe links into the existing EPUB pipeline", async () => {
  const result = await convertLegacyPublication(new TextEncoder().encode(fixture), "fb2");
  const adapter = new EpubBookFormatAdapter(async () => result.bytes);
  try {
    const opened = await adapter.openSource({ bookId: "book", sourceRevision: "rev" });
    expect(opened).toMatchObject({ ok: true, value: {
      metadata: { title: "旧日之书", author: "林舟", language: "zh" },
      toc: [{ label: "第一章" }, { label: "第二章" }],
    } });
    expect(await adapter.readCover()).toMatchObject({ ok: true, value: { mediaType: "image/png" } });
    const archive = await JSZip.loadAsync(result.bytes);
    const chapters = await Promise.all(archive.file(/chapter-\d+\.xhtml$/).map(file => file.async("string")));
    expect(chapters[0]).toContain('href="chapter-1.xhtml#second"');
    expect(chapters[1]).toContain("夜雨过桥");
    expect(chapters[1]).not.toContain("https://example.invalid");
  } finally {
    await adapter.close();
  }
});

function createMobi() {
  const title = Buffer.from("旧版 Kindle 测试");
  const content = Buffer.from("<html><body><h1>第一章</h1><p>风声入夜。</p><mbp:pagebreak/><h1>第二章</h1><p>夜雨过桥。</p></body></html>");
  const container = Buffer.alloc(96);
  container.write("BOOKMOBI", 60);
  container.writeUInt16BE(2, 76);
  container.writeUInt32BE(container.length, 78);
  const header = Buffer.alloc(264 + title.length);
  container.writeUInt32BE(container.length + header.length, 86);
  header.writeUInt16BE(1, 0);
  header.writeUInt32BE(content.length, 4);
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(4096, 10);
  header.write("MOBI", 16);
  header.writeUInt32BE(248, 20);
  header.writeUInt32BE(65001, 28);
  header.writeUInt32BE(6, 36);
  header.writeUInt32BE(264, 84);
  header.writeUInt32BE(title.length, 88);
  header.writeUInt32BE(0xffffffff, 108);
  header.writeUInt32BE(0xffffffff, 244);
  title.copy(header, 264);
  return Buffer.concat([container, header, content]);
}

it("decodes uncompressed MOBI text records and derives chapter navigation", async () => {
  const result = await convertLegacyPublication(createMobi(), "mobi");
  const adapter = new EpubBookFormatAdapter(async () => result.bytes);
  try {
    expect(await adapter.openSource({ bookId: "mobi", sourceRevision: "rev" })).toMatchObject({
      ok: true, value: { metadata: { title: "旧版 Kindle 测试" }, toc: [{ label: "第一章" }, { label: "第二章" }] },
    });
  } finally {
    await adapter.close();
  }
});

it("reads UTF-16 FB2 and preserves embedded GIF illustrations", async () => {
  const content = fixture.replace('encoding="UTF-8"', 'encoding="UTF-16"')
    .replace("风声入夜。", '风声入夜。<image l:href="#animated"/>')
    .replace("</FictionBook>", '<binary id="animated" content-type="image/gif">R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7</binary></FictionBook>');
  const { bytes } = await convertLegacyPublication(Buffer.from(`\ufeff${content}`, "utf16le"), "fb2");
  const archive = await JSZip.loadAsync(bytes);
  expect(await archive.file("chapter-0.xhtml")?.async("string")).toContain('src="asset-');
  expect(archive.file(/\.gif$/)).toHaveLength(1);
});

it("rejects DRM and invalid record offsets before parsing the publication", async () => {
  const encrypted = createMobi();
  encrypted.writeUInt16BE(1, encrypted.readUInt32BE(78) + 12);
  await expect(convertLegacyPublication(encrypted, "mobi")).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
  const damaged = createMobi();
  damaged.writeUInt32BE(damaged.length + 1, 86);
  await expect(convertLegacyPublication(damaged, "azw3")).rejects.toMatchObject({ code: "INVALID_PACKAGE" });
});

it("converts a KF8 AZW3 with externalized style and chapter resources", async () => {
  const source = await readFile(new URL("./fixtures/epictetus.azw3", import.meta.url));
  const { bytes } = await convertLegacyPublication(source, "azw3");
  const adapter = new EpubBookFormatAdapter(async () => bytes);
  try {
    const opened = await adapter.openSource({ bookId: "azw3", sourceRevision: "rev" });
    expect(opened).toMatchObject({ ok: true, value: { metadata: { title: "Short Works", language: "en" } } });
    if (opened.ok) {
      expect(opened.value.spine).toHaveLength(7);
      expect(opened.value.toc).toHaveLength(7);
      expect(opened.value.toc[2]).toMatchObject({
        label: "The Enchiridion",
        children: expect.arrayContaining([{ id: expect.any(String), label: "I", href: "chapter-2.xhtml#the-enchiridion-1", children: [] }]),
      });
    }
  } finally {
    await adapter.close();
  }
});
