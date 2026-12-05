import { ReadingRecordKindSchema, SaveReadingRecordSchema, type ReadingRecord } from "../../../../shared/reading-records.js";

const QuoteFileVersion = 1;
type PortableRecord = Pick<ReadingRecord, "kind" | "text" | "author" | "bookTitle" | "excerpt" | "sourceUrl" | "note" | "color" | "enabled">;

export function formatQuoteExport(records: readonly PortableRecord[]) {
  const items = records.map(({ kind, text, author, bookTitle, excerpt, sourceUrl, note, color, enabled }) => ({
    kind, text, author, bookTitle, work: bookTitle, excerpt, sourceUrl, url: sourceUrl, note, color, enabled,
  }));
  return JSON.stringify({ version: QuoteFileVersion, items }, null, 2);
}

export type ImportedQuote = {
  kind?: ReadingRecord["kind"];
  text: string;
  author: string;
  bookTitle: string;
  note?: string;
  color?: "cyan" | "yellow" | "pink";
  excerpt?: string;
  sourceUrl?: string;
  enabled: boolean;
};

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return undefined;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
  } catch { return undefined; }
}

export function parseQuoteImport(raw: string, existingTexts: string[]): { items: ImportedQuote[]; skipped: number } {
  if (new TextEncoder().encode(raw).length > 2 * 1024 * 1024) throw new Error("每次最多读取 2 MB。 ");
  const parsed: unknown = JSON.parse(raw);
  const envelope = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as { version?: unknown; items?: unknown } : undefined;
  if (envelope?.version !== undefined && envelope.version !== QuoteFileVersion) throw new Error("当前版本无法读取这种 JSON 版本。");
  const entries = Array.isArray(parsed) ? parsed : envelope?.items;
  if (!Array.isArray(entries)) throw new Error("JSON 需要是摘录数组，或包含 items 数组。");
  if (entries.length > 500) throw new Error("每次最多导入 500 条。");
  const seenQuotes = new Set(existingTexts.map(value => value.trim()).filter(Boolean));
  const seenRecords = new Set<string>();
  const items: ImportedQuote[] = [];
  let skipped = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || typeof entry.text !== "string") { skipped++; continue; }
    const kind = ReadingRecordKindSchema.safeParse(entry.kind ?? "quote");
    if (!kind.success) { skipped++; continue; }
    const text = entry.kind === undefined ? entry.text.trim() : entry.text;
    if (kind.data !== "bookmark" && !text.trim()) { skipped++; continue; }
    const author = typeof entry.author === "string" ? (entry.kind === undefined ? entry.author.trim() : entry.author) : "";
    const bookTitle = typeof entry.bookTitle === "string" ? entry.bookTitle
      : typeof entry.work === "string" ? entry.work.trim() : "";
    const note = typeof entry.note === "string" ? entry.note : undefined;
    const color = entry.color === "cyan" || entry.color === "yellow" || entry.color === "pink" ? entry.color : undefined;
    const excerpt = typeof entry.excerpt === "string" ? entry.excerpt : undefined;
    const sourceUrl = typeof entry.sourceUrl === "string" && entry.kind !== undefined
      ? entry.sourceUrl : safeHttpUrl(entry.sourceUrl ?? entry.url);
    const enabled = kind.data === "quote" && entry.enabled !== false && (excerpt || text).length <= 220;
    const valid = SaveReadingRecordSchema.safeParse({ kind: kind.data, text, author, bookTitle, note: note ?? "",
      excerpt, sourceUrl, color: color ?? "cyan", enabled, pinned: false, bookId: null, location: null });
    const key = kind.data === "quote" ? text.trim() : JSON.stringify([kind.data, bookTitle, author, text, note ?? ""]);
    const seen = kind.data === "quote" ? seenQuotes : seenRecords;
    if (!valid.success || seen.has(key)) { skipped++; continue; }
    seen.add(key);
    items.push({ text, author, bookTitle, ...(kind.data === "quote" ? {} : { kind: kind.data }),
      ...(note !== undefined ? { note } : {}), ...(color ? { color } : {}),
      ...(excerpt ? { excerpt } : {}), ...(sourceUrl ? { sourceUrl } : {}),
      enabled });
  }
  return { items, skipped };
}
