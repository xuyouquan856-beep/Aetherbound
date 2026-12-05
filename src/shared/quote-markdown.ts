import type { ReadingRecord } from "./reading-records.js";

function markdownText(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/[\\`*_\[\]<>{}()!~]/g, "\\$&");
}

export function formatQuoteMarkdown(record: ReadingRecord) {
  const excerpt = markdownText(record.text).split("\n").map(line => `> ${line}`).join("\n");
  const source = markdownText([record.bookTitle, record.author].filter(Boolean).join(" · ")).replaceAll("\n", " ");
  const note = markdownText(record.note.trim()).split("\n").map(line => `> ${line}`).join("\n");
  const backlink = `[在 Aetherbound 中查看](aetherbound://record/${record.id})`;
  return [excerpt, source, record.note.trim() ? note : "", backlink].filter(Boolean).join("\n\n");
}
