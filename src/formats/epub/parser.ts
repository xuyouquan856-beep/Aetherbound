import JSZip from "jszip";
import { DOMParser } from "linkedom";
import type { PublicationView, TocNode } from "../../shared/contracts.js";
import { EpubPolicyError } from "./errors.js";
import { enforceEpubCoverBudget, MAX_EPUB_COVER_BYTES } from "./cover.js";
import { DEFAULT_EPUB_BUDGET, readArchiveEntry, readArchiveText } from "./archive-policy.js";
import { normalizePublicationPath, publicationHref, resolvePublicationReference } from "./resource-path.js";
import { decodePublicationText } from "./publication-text.js";

type ManifestItem = { id: string; path: string; mediaType: string; properties: string };
export type EpubTextUnit = { spineIndex: number; spineHref: string; text: string };
export type EpubCover = {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  bytes: Uint8Array;
};
export type ParsedEpub = {
  metadata: PublicationView["metadata"];
  toc: TocNode[];
  spine: PublicationView["spine"];
  resources: { href: string; mediaType: string }[];
  extractTextUnits(signal?: AbortSignal): AsyncIterable<EpubTextUnit>;
  readCover(): Promise<EpubCover | null>;
};

const COVER_MEDIA_TYPES = new Set<EpubCover["mediaType"]>(["image/jpeg", "image/png", "image/webp"]);
type SizedZipEntry = JSZip.JSZipObject & {
  _data?: { uncompressedSize?: number } | Promise<unknown>;
};
const MAX_METADATA_BYTES = 5 * 1024 * 1024;

function xml(input: string) {
  const document = new DOMParser().parseFromString(input, "text/xml");
  if (!document?.documentElement) throw new EpubPolicyError("INVALID_PACKAGE", "Invalid publication XML");
  return document;
}

function childElements(node: Element, name: string) {
  return [...node.children].filter((child) => child.localName.split(":").at(-1) === name);
}

function firstByLocalName(root: { querySelectorAll(selector: string): Iterable<Element> }, name: string) {
  return [...root.querySelectorAll("*")].find((node) => node.localName.split(":").at(-1) === name);
}

export async function readPublicationManifest(zip: JSZip, limit = MAX_METADATA_BYTES, signal?: AbortSignal) {
  const containerFile = zip.file("META-INF/container.xml");
  if (!containerFile) throw new EpubPolicyError("INVALID_PACKAGE", "Missing container.xml");
  const container = xml(decodePublicationText(await readArchiveEntry(containerFile, limit, signal)));
  const path = normalizePublicationPath(container.querySelector("rootfile")?.getAttribute("full-path") ?? "");
  const opfFile = zip.file(path);
  if (!opfFile) throw new EpubPolicyError("INVALID_PACKAGE", "Missing package document");
  const opf = xml(decodePublicationText(await readArchiveEntry(opfFile, limit, signal)));
  const manifest = [...opf.querySelectorAll("manifest item")].map((item): ManifestItem => ({
    id: item.getAttribute("id") ?? "",
    path: resolvePublicationReference(path, item.getAttribute("href") ?? "").path,
    mediaType: item.getAttribute("media-type") ?? "application/octet-stream",
    properties: item.getAttribute("properties") ?? "",
  }));
  return { opf, manifest };
}

function navNodes(list: Element, navPath: string): TocNode[] {
  return childElements(list, "li").flatMap((li, index) => {
    const anchor = childElements(li, "a")[0];
    const nested = childElements(li, "ol")[0];
    const children = nested ? navNodes(nested, navPath) : [];
    const reference = anchor?.getAttribute("href");
    if (!reference) return children;
    const { path, fragment } = resolvePublicationReference(navPath, reference);
    const href = publicationHref(path, fragment);
    return [{ id: `toc-${href}-${index}`, label: anchor.textContent?.trim() || href, href, children }];
  });
}

function ncxNodes(parent: Element, ncxPath: string): TocNode[] {
  return childElements(parent, "navPoint").flatMap((point, index) => {
    const hrefValue = point.querySelector("content")?.getAttribute("src");
    const children = ncxNodes(point, ncxPath);
    if (!hrefValue) return children;
    const { path, fragment } = resolvePublicationReference(ncxPath, hrefValue);
    const href = publicationHref(path, fragment);
    return [{ id: point.getAttribute("id") || `toc-${href}-${index}`, label: point.querySelector("navLabel text")?.textContent?.trim() || href, href, children }];
  });
}

export async function parseEpub(bytes: Uint8Array): Promise<ParsedEpub> {
  if (bytes.byteLength > DEFAULT_EPUB_BUDGET.maxSourceBytes) {
    throw new EpubPolicyError("ARCHIVE_LIMIT", "EPUB source exceeds its budget");
  }
  const zip = await JSZip.loadAsync(bytes, { createFolders: false });
  const { opf, manifest } = await readPublicationManifest(zip);
  const metadataElement = firstByLocalName(opf, "metadata");
  const title = metadataElement && firstByLocalName(metadataElement, "title")?.textContent?.trim();
  if (!title) throw new EpubPolicyError("INVALID_PACKAGE", "Missing publication title");
  const metadata = {
    title,
    author: metadataElement && firstByLocalName(metadataElement, "creator")?.textContent?.trim() || null,
    language: metadataElement && firstByLocalName(metadataElement, "language")?.textContent?.trim() || null,
  };
  if (manifest.some((item) => !item.id)) throw new EpubPolicyError("INVALID_PACKAGE", "Manifest item is missing an id");
  const byId = new Map(manifest.map((item) => [item.id, item]));
  const spineFiles = [...opf.querySelectorAll("spine itemref")].map((item, index) => {
    const resource = byId.get(item.getAttribute("idref") ?? "");
    if (!resource) throw new EpubPolicyError("INVALID_PACKAGE", "Spine references a missing resource");
    return { index, href: publicationHref(resource.path), path: resource.path, linear: item.getAttribute("linear") !== "no" };
  });
  if (!spineFiles.length) throw new EpubPolicyError("INVALID_PACKAGE", "Publication spine is empty");
  for (const item of spineFiles) {
    if (!zip.file(item.path)) throw new EpubPolicyError("INVALID_PACKAGE", "Spine resource is missing");
  }
  const spine = spineFiles.map(({ index, href, linear }) => ({ index, href, linear }));

  let toc: TocNode[] = [];
  const nav = manifest.find((item) => item.properties.split(/\s+/).includes("nav"));
  if (nav) {
    const navFile = zip.file(nav.path);
    if (!navFile) throw new EpubPolicyError("INVALID_PACKAGE", "Navigation resource is missing");
    const document = xml(await readArchiveText(navFile, MAX_METADATA_BYTES));
    const tocNav = [...document.querySelectorAll("nav")].find((node) => (node.getAttribute("epub:type") ?? node.getAttribute("type") ?? "").split(/\s+/).includes("toc"));
    const list = tocNav?.querySelector("ol");
    if (list) toc = navNodes(list, nav.path);
  } else {
    const tocId = opf.querySelector("spine")?.getAttribute("toc");
    const ncx = tocId ? byId.get(tocId) : manifest.find((item) => item.mediaType === "application/x-dtbncx+xml");
    if (ncx) {
      const ncxFile = zip.file(ncx.path);
      if (!ncxFile) throw new EpubPolicyError("INVALID_PACKAGE", "NCX resource is missing");
      const document = xml(await readArchiveText(ncxFile, MAX_METADATA_BYTES));
      const map = document.querySelector("navMap");
      if (map) toc = ncxNodes(map, ncx.path);
    }
  }

  const epub3Cover = manifest.find((item) => item.properties.split(/\s+/).includes("cover-image"));
  const epub2CoverId = metadataElement
    ? [...metadataElement.querySelectorAll("*")].find((node) =>
        node.localName.split(":").at(-1) === "meta" && node.getAttribute("name")?.toLowerCase() === "cover",
      )?.getAttribute("content")
    : null;
  const coverResource = epub3Cover ?? (epub2CoverId ? byId.get(epub2CoverId) : undefined);

  async function* extractTextUnits(signal?: AbortSignal): AsyncIterable<EpubTextUnit> {
    let remaining = DEFAULT_EPUB_BUDGET.maxTotalUncompressedBytes;
    for (const item of spineFiles) {
      if (signal?.aborted) return;
      const file = zip.file(item.path);
      if (!file) throw new EpubPolicyError("INVALID_PACKAGE", "Spine resource is missing");
      const data = await readArchiveEntry(file, Math.min(remaining, DEFAULT_EPUB_BUDGET.maxEntryUncompressedBytes), signal);
      remaining -= data.byteLength;
      const document = xml(decodePublicationText(data));
      yield {
        spineIndex: item.index,
        spineHref: item.href,
        text: (document.querySelector("body")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      };
    }
  }

  async function readCover(): Promise<EpubCover | null> {
    if (!coverResource || !COVER_MEDIA_TYPES.has(coverResource.mediaType as EpubCover["mediaType"])) return null;
    const file = zip.file(coverResource.path);
    if (!file) return null;
    const sizeMetadata = (file as SizedZipEntry)._data;
    if (!(sizeMetadata instanceof Promise) && typeof sizeMetadata?.uncompressedSize === "number") {
      enforceEpubCoverBudget(sizeMetadata.uncompressedSize);
    }
    const bytes = await readArchiveEntry(file, MAX_EPUB_COVER_BYTES);
    return { mediaType: coverResource.mediaType as EpubCover["mediaType"], bytes };
  }

  return {
    metadata,
    toc,
    spine,
    resources: manifest.map(({ path, mediaType }) => ({ href: publicationHref(path), mediaType })),
    extractTextUnits,
    readCover,
  };
}
