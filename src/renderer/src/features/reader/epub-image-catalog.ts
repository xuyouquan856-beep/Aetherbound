import JSZip from "jszip";
import { enforceArchiveBudget, readArchiveEntry, readArchiveText } from "../../../../formats/epub/archive-policy.js";
import { normalizePublicationPath, publicationHref, resolvePublicationReference } from "../../../../formats/epub/resource-path.js";
import { decodePublicationText } from "../../../../formats/epub/publication-text.js";

export type EpubGalleryImage = {
  href: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  label: string;
};

export type ImageLocation = { href: string; chapter: string };

export type EpubImageCatalog = {
  images: EpubGalleryImage[];
  readImage(image: EpubGalleryImage, signal?: AbortSignal): Promise<Uint8Array>;
  indexImageLocations(signal: AbortSignal): Promise<ReadonlyMap<string, ImageLocation[]>>;
};

const IMAGE_TYPES = new Set<EpubGalleryImage["mediaType"]>([
  "image/jpeg", "image/png", "image/webp", "image/gif",
]);
const MAX_GALLERY_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_LOCATION_DOCUMENTS = 512;

function parseXml(value: string): Document {
  const document = new DOMParser().parseFromString(value, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("EPUB 图片目录格式无效");
  return document;
}

function localName(element: Element, name: string): boolean {
  return element.localName.split(":").at(-1) === name;
}

function descendants(document: Document | Element, name: string): Element[] {
  return [...document.getElementsByTagName("*")].filter((element) => localName(element, name));
}

export async function openEpubImageCatalog(bytes: Uint8Array): Promise<EpubImageCatalog> {
  const zip = await JSZip.loadAsync(bytes, { createFolders: false });
  enforceArchiveBudget(zip);
  const container = zip.file("META-INF/container.xml");
  if (!container) throw new Error("EPUB 缺少容器目录");
  const containerXml = parseXml(await readArchiveText(container, 1024 * 1024));
  const packagePath = normalizePublicationPath(descendants(containerXml, "rootfile")[0]?.getAttribute("full-path") ?? "");
  const packageFile = zip.file(packagePath);
  if (!packageFile) throw new Error("EPUB 缺少资源清单");
  const packageXml = parseXml(await readArchiveText(packageFile, 5 * 1024 * 1024));
  const manifest = descendants(packageXml, "item").flatMap((item) => {
    try {
      return [{
        id: item.getAttribute("id") ?? "",
        href: resolvePublicationReference(packagePath, item.getAttribute("href") ?? "").path,
        mediaType: item.getAttribute("media-type") ?? "",
        properties: item.getAttribute("properties") ?? "",
      }];
    } catch {
      return [];
    }
  });
  const coverId = descendants(packageXml, "meta")
    .find((item) => item.getAttribute("name")?.toLowerCase() === "cover")
    ?.getAttribute("content");
  const cover = manifest.find((item) => item.properties.split(/\s+/).includes("cover-image"))
    ?? manifest.find((item) => item.id === coverId)
    ?? manifest.find((item) => /(?:^|\/)cover(?:[._-]|$)/i.test(item.href));
  const ordered = cover ? [cover, ...manifest] : manifest;
  const seen = new Set<string>();
  let illustrationNumber = 0;
  const images: EpubGalleryImage[] = [];
  for (const item of ordered) {
    if (!IMAGE_TYPES.has(item.mediaType as EpubGalleryImage["mediaType"]) || seen.has(item.href)) continue;
    if (!zip.file(item.href)) continue;
    seen.add(item.href);
    const isCover = item.href === cover?.href;
    if (!isCover) illustrationNumber += 1;
    images.push({
      href: item.href,
      mediaType: item.mediaType as EpubGalleryImage["mediaType"],
      label: isCover ? "封面" : `插图 ${illustrationNumber}`,
    });
  }
  const allowed = new Map(images.map((image) => [image.href, image]));
  const documentsById = new Map(manifest.filter(item => item.mediaType === "application/xhtml+xml").map(item => [item.id, item.href]));
  const spine = descendants(packageXml, "itemref").map(item => documentsById.get(item.getAttribute("idref") ?? "")).filter(href => href !== undefined);
  return {
    images,
    async readImage(image, signal) {
      if (allowed.get(image.href) !== image) throw new Error("图片不在当前书籍中");
      const file = zip.file(image.href);
      if (!file) throw new Error("图片文件已丢失");
      return readArchiveEntry(file, MAX_GALLERY_IMAGE_BYTES, signal);
    },
    async indexImageLocations(signal) {
      const locations = new Map<string, ImageLocation[]>();
      if (!allowed.size) return locations;
      let remainingBytes = 32 * 1024 * 1024;
      for (const href of [...new Set(spine)].slice(0, MAX_LOCATION_DOCUMENTS)) {
        if (signal.aborted || remainingBytes <= 0) break;
        const file = zip.file(href);
        if (!file) continue;
        const limit = Math.min(2 * 1024 * 1024, remainingBytes);
        let bytes: Uint8Array;
        try {
          bytes = await readArchiveEntry(file, limit, signal);
          remainingBytes -= bytes.byteLength;
        } catch {
          // Charge failed reads by their limit too. A long spine must have a bounded cost.
          remainingBytes -= limit;
          continue;
        }
        try {
          const document = parseXml(decodePublicationText(bytes));
          const chapter = document.querySelector("h1, h2")?.textContent?.trim() || document.querySelector("title")?.textContent?.trim() || href.split("/").pop()!;
          for (const element of document.querySelectorAll("img, image")) {
            const source = element.getAttribute("src") ?? element.getAttribute("href") ?? element.getAttribute("xlink:href");
            if (!source) continue;
            let path: string;
            try { path = resolvePublicationReference(href, source).path; } catch { continue; }
            if (!allowed.has(path)) continue;
            const id = element.closest("[id]")?.getAttribute("id");
            const target = publicationHref(href, id ? `#${encodeURIComponent(id)}` : "");
            const entries = locations.get(path) ?? [];
            if (entries.length < 512 && !entries.some(entry => entry.href === target)) entries.push({ href: target, chapter });
            locations.set(path, entries);
          }
        } catch {
          // A malformed chapter does not prevent browsing its embedded images.
        }
      }
      return locations;
    },
  };
}
