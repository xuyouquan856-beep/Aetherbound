import type { ReadingRecord } from "../../../../shared/reading-records.js";
const COLOR_LABELS: Record<ReadingRecord["color"], string> = {
  cyan: "冰蓝",
  yellow: "浅金",
  pink: "樱粉",
};

export function formatRecordsMarkdown(
  records: ReadingRecord[],
  title: string,
  author?: string | null,
): string {
  const headerLines = [`# ${title}`];
  if (author?.trim()) headerLines.push(`> 作者：${author.trim()}`);
  headerLines.push(`> 导出共 ${records.length} 条记录`);
  const body = records
    .map((r) => {
      const kindLabel =
        r.kind === "bookmark"
          ? "书签"
          : r.kind === "note"
            ? "笔记"
            : r.kind === "quote"
              ? "摘录"
              : "高亮";
      const colorTag =
        r.kind === "highlight" || r.kind === "note"
          ? ` [${COLOR_LABELS[r.color]}]`
          : "";
      const dateLabel = new Date(r.createdAt).toLocaleDateString();
      const quoted = r.text
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      const noteSection = r.note.trim() ? `\n\n${r.note.trim()}` : "";
      return `## ${kindLabel}${colorTag} · ${dateLabel}\n\n${quoted}${noteSection}\n`;
    })
    .join("\n---\n\n");
  return `${headerLines.join("\n")}\n\n${body}`;
}

export function exportNotes(
  records: ReadingRecord[],
  title: string,
  author?: string | null,
) {
  const content = formatRecordsMarkdown(records, title, author);
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${title.replace(/[\\/:*?"<>|]/g, "_")}-阅读摘录.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
