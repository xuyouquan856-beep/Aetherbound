import { RecordPalette, type ReadingRecord } from "./reading-records.js";

const kindLabels: Record<ReadingRecord["kind"], string> = { bookmark: "书签", highlight: "高亮", note: "笔记", quote: "摘录" };
const backlinkFor = (id: string) => `aetherbound://record/${id}`;

function markdownText(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/[\\`*_\[\]<>{}()!~]/g, "\\$&");
}

export function formatQuoteMarkdown(record: ReadingRecord) {
  const excerpt = markdownText(record.text).split("\n").map(line => `> ${line}`).join("\n");
  const source = markdownText([record.bookTitle, record.author].filter(Boolean).join(" · ")).replaceAll("\n", " ");
  const note = markdownText(record.note.trim()).split("\n").map(line => `> ${line}`).join("\n");
  const tags = record.tags?.length ? `标签：${record.tags.map(markdownText).join("、")}` : "";
  const backlink = `[在 Aetherbound 中查看](${backlinkFor(record.id)})`;
  return [excerpt, source, record.note.trim() ? note : "", tags, backlink].filter(Boolean).join("\n\n");
}

export function formatRecordsMarkdown(records: readonly ReadingRecord[], title: string, author?: string | null) {
  const header = [`# ${markdownText(title).replaceAll("\n", " ")}`];
  if (author?.trim()) header.push(`> 作者：${markdownText(author.trim()).replaceAll("\n", " ")}`);
  const entries = records.map(record => [
    `## ${kindLabels[record.kind]} · ${RecordPalette[record.color].label} · ${record.createdAt.slice(0, 10)}`,
    formatQuoteMarkdown(record),
    record.sourceUrl ? `[查看出处](<${new URL(record.sourceUrl).href}>)` : "",
  ].filter(Boolean).join("\n\n"));
  return `${[header.join("\n"), ...entries].join("\n\n")}\n`;
}

type PortableRecord =
  Pick<ReadingRecord, "kind" | "text" | "author" | "bookTitle" | "excerpt" | "sourceUrl" | "note" | "color" | "enabled">
  & Partial<Pick<ReadingRecord, "id" | "bookId" | "tags" | "location" | "endLocation" | "createdAt" | "updatedAt">>;

export function formatRecordsJson(records: readonly PortableRecord[]) {
  const items = records.map(({ id, kind, text, author, bookTitle, excerpt, sourceUrl, note, color, enabled,
    bookId, tags, location, endLocation, createdAt, updatedAt }) => ({
    kind, text, author, bookTitle, work: bookTitle, excerpt, sourceUrl, url: sourceUrl, note, color, enabled,
    tags, bookId, location, endLocation, createdAt, updatedAt, ...(id && { backlink: backlinkFor(id) }),
  }));
  return JSON.stringify({ version: 1, items }, null, 2);
}
