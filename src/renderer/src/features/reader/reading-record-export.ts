import { formatRecordsJson, formatRecordsMarkdown } from "../../../../shared/quote-markdown.js";
import type { ReadingRecord } from "../../../../shared/reading-records.js";

export { formatRecordsMarkdown };

export function downloadRecordFile(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportNotes(
  records: readonly ReadingRecord[],
  title: string,
  author?: string | null,
  format: "md" | "json" = "md",
) {
  const filename = `${title.replace(/[\\/:*?"<>|]/g, "_")}-阅读摘录.${format}`;
  if (format === "json") downloadRecordFile(filename, formatRecordsJson(records), "application/json");
  else downloadRecordFile(filename, formatRecordsMarkdown(records, title, author), "text/markdown;charset=utf-8");
}
