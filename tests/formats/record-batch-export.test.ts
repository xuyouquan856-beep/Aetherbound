import { expect, it } from "vitest";
import { formatRecordsJson, formatRecordsMarkdown } from "../../src/shared/quote-markdown.js";
import { ReadingRecordSchema } from "../../src/shared/reading-records.js";

it("preserves tags, source links and record metadata in both batch export formats", () => {
  const record = ReadingRecordSchema.parse({
    id: "179fb273-ee52-4faa-a488-135c931296c4", bookId: null, bookTitle: "旧书", author: "林舟",
    kind: "quote", color: "green", text: "引文\n第二行", note: "想法", tags: ["伏笔"], location: null,
    enabled: false, pinned: false, createdAt: "2026-12-06T00:00:00Z", updatedAt: "2026-12-06T00:00:00Z",
  });
  const markdown = formatRecordsMarkdown([record], "整书导出");
  expect(markdown).toContain("# 整书导出");
  expect(markdown).toContain("> 引文\n> 第二行");
  expect(markdown).toContain("伏笔");
  expect(markdown).toContain(`aetherbound://record/${record.id}`);
  expect(JSON.parse(formatRecordsJson([record]))).toMatchObject({ version: 1, items: [{
    bookTitle: "旧书", author: "林舟", color: "green", tags: ["伏笔"], text: "引文\n第二行",
    backlink: `aetherbound://record/${record.id}`, createdAt: record.createdAt,
  }] });
});
