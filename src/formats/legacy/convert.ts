import { inflateSync } from "node:zlib";
import JSZip from "jszip";
// @ts-expect-error The pinned jsdom version ships without TypeScript declarations.
import { JSDOM } from "jsdom";
import { MAX_LEGACY_SOURCE_BYTES, type LegacyPublicationFormat } from "../../shared/book-formats.js";
import { DEFAULT_EPUB_BUDGET } from "../epub/archive-policy.js";
import { detectRasterCoverMediaType, MAX_EPUB_COVER_BYTES } from "../epub/cover.js";
import { EpubPolicyError } from "../epub/errors.js";
import { decodePublicationText } from "../epub/publication-text.js";
import { sanitizePublicationDocument, sanitizePublicationStylesheet } from "../epub/sanitize.js";

const maxSectionBytes = 16 * 1024 * 1024;
const maxPreparedBytes = 128 * 1024 * 1024;
const XHTML = "http://www.w3.org/1999/xhtml";
const EPUB = "http://www.idpf.org/2007/ops";
const ZIP_DATE = new Date("2000-01-01T00:00:00Z");

type TocItem = { href?: string; label?: string; subitems?: TocItem[] };
type FoliateBook = {
  metadata: { title?: string; author?: Array<string | { name: string }> | string; language?: string | string[] };
  sections: Array<{ load?(): string | Promise<string>; linear?: string }>;
  toc?: TocItem[];
  getCover?(): Blob | null | Promise<Blob | null>;
  resolveHref(href: string): FoliateDestination | undefined | Promise<FoliateDestination | undefined>;
  destroy?(): void;
};
type FoliateDestination = { index?: number; anchor?(doc: Document): Element | null };

function xml(text: string) {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, char => entities[char]!);
}

async function localBlob(url: string, maxBytes: number): Promise<Pick<Blob, "text" | "arrayBuffer" | "size" | "type">> {
  if (url.startsWith("data:")) {
    const data = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=\r\n\t ]+)$/i.exec(url);
    if (!data) throw new EpubPolicyError("RESOURCE_BLOCKED", "Unsupported embedded resource");
    if (data[2]!.length > Math.ceil(maxBytes / 3) * 4 + 8192) throw new EpubPolicyError("ARCHIVE_LIMIT", "Embedded resource is too large");
    const bytes = new Uint8Array(Buffer.from(data[2]!, "base64"));
    if (bytes.byteLength > maxBytes) throw new EpubPolicyError("ARCHIVE_LIMIT", "Embedded resource is too large");
    return new Blob([bytes], { type: data[1] });
  }
  if (!url.startsWith("blob:nodedata:")) throw new EpubPolicyError("RESOURCE_BLOCKED", "Publication resource must be embedded");
  const { resolveObjectURL } = await import("node:buffer");
  const blob = resolveObjectURL(url);
  if (!blob) throw new EpubPolicyError("INVALID_PACKAGE", "Embedded resource is missing");
  if (blob.size > maxBytes) throw new EpubPolicyError("ARCHIVE_LIMIT", "Embedded resource is too large");
  return blob;
}

function validatePalmDatabase(bytes: Uint8Array) {
  if (bytes.length < 86 || Buffer.from(bytes.subarray(60, 68)).toString() !== "BOOKMOBI") {
    throw new EpubPolicyError("INVALID_PACKAGE", "Missing MOBI signature");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(76);
  const tableEnd = 78 + count * 8;
  if (!count || count > DEFAULT_EPUB_BUDGET.maxEntries || tableEnd > bytes.length) {
    throw new EpubPolicyError("INVALID_PACKAGE", "Invalid MOBI record table");
  }
  let previous = tableEnd - 1;
  for (let index = 0; index < count; index++) {
    const offset = view.getUint32(78 + index * 8);
    if (offset <= previous || offset >= bytes.length) throw new EpubPolicyError("INVALID_PACKAGE", "Invalid MOBI record offset");
    previous = offset;
  }
  const header = view.getUint32(78);
  if (header + 16 > bytes.length) throw new EpubPolicyError("INVALID_PACKAGE", "Truncated MOBI header");
  if (view.getUint16(header + 12)) throw new EpubPolicyError("UNSUPPORTED_FORMAT", "DRM-protected MOBI is unsupported");
  if (view.getUint32(header + 4) > MAX_LEGACY_SOURCE_BYTES) throw new EpubPolicyError("ARCHIVE_LIMIT", "MOBI text is too large");
}

/** Run only in the conversion worker. Foliate's browser globals are local to it. */
export async function convertLegacyPublication(bytes: Uint8Array, format: LegacyPublicationFormat, fallbackTitle = "未命名书籍") {
  if (!bytes.length || bytes.length > MAX_LEGACY_SOURCE_BYTES) throw new EpubPolicyError("ARCHIVE_LIMIT", "Publication exceeds the conversion budget");
  if (format !== "fb2") validatePalmDatabase(bytes);
  const { window } = new JSDOM();
  const originalFetch = globalThis.fetch;
  const previousGlobals = Object.fromEntries(["document", "DOMParser", "XMLSerializer", "CSS"].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, {
    document: window.document,
    DOMParser: window.DOMParser,
    XMLSerializer: window.XMLSerializer,
    CSS: { escape: (value: string) => Array.from(value, char => `\\${(char.codePointAt(0) || 0xfffd).toString(16)} `).join("") },
  });
  globalThis.fetch = async input => {
    const blob = await localBlob(String(input), MAX_EPUB_COVER_BYTES);
    return new Response(await blob.arrayBuffer(), { headers: { "Content-Type": blob.type } });
  };
  let book: FoliateBook | undefined;
  try {
    if (format === "fb2") {
      // @ts-expect-error Pinned browser module has no declarations.
      const { makeFB2 } = await import("foliate-js/fb2.js");
      book = await makeFB2(new Blob([decodePublicationText(bytes)])) as FoliateBook;
    } else {
      // @ts-expect-error Pinned browser module has no declarations.
      const { MOBI } = await import("foliate-js/mobi.js");
      const mobi = new MOBI({ unzlib: (buffer: Uint8Array) => inflateSync(buffer, { maxOutputLength: maxSectionBytes }) });
      book = await mobi.open(new Blob([new Uint8Array(bytes)])) as FoliateBook;
      if (mobi.headers.palmdoc.encryption) throw new EpubPolicyError("UNSUPPORTED_FORMAT", "DRM-protected MOBI is unsupported");
    }
    return { bytes: await toEpub(book, fallbackTitle) };
  } catch (error) {
    if (error instanceof EpubPolicyError) throw error;
    throw new EpubPolicyError("INVALID_PACKAGE", "Could not parse the publication", { cause: error });
  } finally {
    book?.destroy?.();
    window.close();
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of Object.entries(previousGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

async function toEpub(book: FoliateBook, fallbackTitle: string) {
  if (!book.sections.length || book.sections.length > 4096) throw new EpubPolicyError("ARCHIVE_LIMIT", "Invalid section count");
  const zip = new JSZip();
  const manifest: string[] = [];
  const spine: string[] = [];
  const assetPaths = new Map<string, string>();
  let totalBytes = 0;
  let entryCount = 0;
  function add(path: string, data: string | Uint8Array) {
    totalBytes += typeof data === "string" ? Buffer.byteLength(data) : data.length;
    if (totalBytes > maxPreparedBytes || ++entryCount > DEFAULT_EPUB_BUDGET.maxEntries) {
      throw new EpubPolicyError("ARCHIVE_LIMIT", "Converted publication is too large");
    }
    zip.file(path, data, { date: ZIP_DATE, createFolders: false });
  }
  add("mimetype", "application/epub+zip");
  add("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const serializer = new XMLSerializer();
  const parser = new DOMParser();
  const sections: Document[] = [];
  let unpackedBytes = 0;
  for (const section of book.sections) {
    if (!section.load) {
      sections.push(parser.parseFromString(`<html xmlns="${XHTML}"><head/><body/></html>`, "application/xhtml+xml"));
      continue;
    }
    const blob = await localBlob(await section.load(), maxSectionBytes);
    unpackedBytes += blob.size;
    if (unpackedBytes > maxPreparedBytes) throw new EpubPolicyError("ARCHIVE_LIMIT", "Publication content is too large");
    const content = await blob.text();
    const document = parser.parseFromString(content, blob.type === "text/html" ? "text/html" : "application/xhtml+xml");
    if (document.querySelector("parsererror")) throw new EpubPolicyError("INVALID_PACKAGE", "Invalid publication section");
    sections.push(document);
  }
  const hrefFor = (index: number) => `chapter-${index}.xhtml`;
  let anchorSequence = 0;
  const resolve = async (href: string) => {
    if (!/^(?:\d+(?:#.*)?$|#|filepos:|kindle:pos:)/i.test(href)) return null;
    let target: FoliateDestination | undefined;
    try { target = await book.resolveHref(href); } catch { return null; }
    if (target?.index === undefined || !sections[target.index]) return null;
    const document = sections[target.index]!;
    let element: Element | null | undefined;
    try { element = target.anchor?.(document); } catch { return hrefFor(target.index); }
    if (element && !element.id) {
      let id: string;
      do { id = `aetherbound-anchor-${anchorSequence++}`; } while (document.getElementById(id));
      element.id = id;
    }
    return hrefFor(target.index) + (element?.id ? `#${encodeURIComponent(element.id)}` : "");
  };
  let tocItemsRemaining = 4096;
  async function tocMarkup(items: TocItem[], depth = 0): Promise<string> {
    if (depth > 16) return "";
    const links: string[] = [];
    for (const item of items) {
      if (tocItemsRemaining-- <= 0) break;
      const href = item.href ? await resolve(item.href) : null;
      const children = await tocMarkup(item.subitems ?? [], depth + 1);
      if (href) links.push(`<li><a href="${xml(href)}">${xml(item.label?.trim() || "正文")}</a>${children}</li>`);
      else if (children) links.push(`<li><span>${xml(item.label?.trim() || "正文")}</span>${children}</li>`);
    }
    return links.length ? `<ol>${links.join("")}</ol>` : "";
  }
  const toc = await tocMarkup(book.toc ?? []) || `<ol>${sections.map((section, index) =>
    `<li><a href="${hrefFor(index)}">${xml(section.querySelector("h1, h2")?.textContent?.trim() || `第 ${index + 1} 节`)}</a></li>`).join("")}</ol>`;

  for (const document of sections) {
    for (const link of document.querySelectorAll("a[href]")) {
      const original = link.getAttribute("href")!;
      const href = await resolve(original);
      if (href) link.setAttribute("href", href);
      else if (!original.startsWith("#")) link.removeAttribute("href");
    }
  }
  for (const [index, document] of sections.entries()) {
    for (const asset of document.querySelectorAll("img[src],link[rel~='stylesheet'][href]")) {
      const attribute = asset.localName === "img" ? "src" : "href";
      const url = asset.getAttribute(attribute)!;
      if (!/^(?:blob:nodedata:|data:)/.test(url)) {
        asset.remove();
        continue;
      }
      let path = assetPaths.get(url);
      if (!path) {
        let blob: Awaited<ReturnType<typeof localBlob>>;
        try { blob = await localBlob(url, MAX_EPUB_COVER_BYTES); }
        catch (error) {
          if (!(error instanceof EpubPolicyError)) throw error;
          asset.remove();
          continue;
        }
        const raw = new Uint8Array(await blob.arrayBuffer());
        const signature = Buffer.from(raw.subarray(0, 6)).toString();
        const mediaType = attribute === "href"
          ? (blob.type === "text/css" ? "text/css" : null)
          : detectRasterCoverMediaType(raw) ?? (signature === "GIF87a" || signature === "GIF89a" ? "image/gif" : null);
        if (!mediaType) { asset.remove(); continue; }
        const id = `asset-${assetPaths.size}`;
        path = `${id}.${mediaType.split("/")[1]}`;
        assetPaths.set(url, path);
        add(path, mediaType === "text/css" ? sanitizePublicationStylesheet(await blob.text()).css : raw);
        manifest.push(`<item id="${id}" href="${path}" media-type="${mediaType}"/>`);
      }
      asset.setAttribute(attribute, path);
    }
    const href = hrefFor(index);
    const safe = sanitizePublicationDocument(serializer.serializeToString(document.documentElement), true);
    add(href, safe.html);
    manifest.push(`<item id="c${index}" href="${href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${index}"${book.sections[index]!.linear === "no" ? ' linear="no"' : ""}/>`);
  }

  try {
    const cover = await book.getCover?.();
    if (cover && cover.size <= MAX_EPUB_COVER_BYTES) {
      const raw = new Uint8Array(await cover.arrayBuffer());
      const mediaType = detectRasterCoverMediaType(raw);
      if (mediaType) {
        const path = `cover.${mediaType.split("/")[1]}`;
        add(path, raw);
        manifest.push(`<item id="cover" href="${path}" media-type="${mediaType}" properties="cover-image"/>`);
      }
    }
  } catch (error) {
    if (!(error instanceof EpubPolicyError)) throw error;
  }
  const title = xml(book.metadata.title?.trim() || fallbackTitle);
  const language = Array.isArray(book.metadata.language) ? book.metadata.language[0] : book.metadata.language;
  const authors = Array.isArray(book.metadata.author) ? book.metadata.author : [book.metadata.author];
  const author = authors.map(entry => typeof entry === "string" ? entry : entry?.name).filter(Boolean).join("、");
  add("nav.xhtml", `<html xmlns="${XHTML}" xmlns:epub="${EPUB}"><head><title>${title}</title></head><body><nav epub:type="toc">${toc}</nav></body></html>`);
  add("book.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
    <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">normalized-publication</dc:identifier>
    <dc:title>${title}</dc:title>${author ? `<dc:creator>${xml(author)}</dc:creator>` : ""}
    <dc:language>${xml(language || "und")}</dc:language></metadata>
    <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest.join("")}</manifest>
    <spine>${spine.join("")}</spine></package>`);
  return zip.generateAsync({ type: "uint8array", compression: "STORE", platform: "UNIX" });
}
