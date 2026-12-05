import { ReaderError } from "../shared/errors.js";
import { ObsidianHandoffRequestSchema, type ObsidianHandoffRequest, type ReadingRecord } from "../shared/reading-records.js";
import { formatQuoteMarkdown } from "../shared/quote-markdown.js";

const maxExternalUrlLength = 2081;

export async function sendRecordToObsidian(
  request: ObsidianHandoffRequest,
  readRecord: (id: string) => ReadingRecord | undefined,
  open: (url: string) => Promise<void>,
) {
  const { id, vault, file } = ObsidianHandoffRequestSchema.parse(request);
  const record = readRecord(id);
  if (!record || record.kind !== "quote") throw new ReaderError("BOOK_NOT_FOUND", "找不到这条摘录。");

  const content = formatQuoteMarkdown(record);
  const query = new URLSearchParams({ vault, file, append: "true", content });
  const url = `obsidian://new?${query.toString().replaceAll("+", "%20")}`;
  if (url.length > maxExternalUrlLength) {
    throw new ReaderError("OBSIDIAN_NOTE_TOO_LONG", "摘录或笔记超出 Obsidian 交接长度，请使用复制功能。");
  }
  try {
    await open(url);
  } catch {
    throw new ReaderError("OBSIDIAN_UNAVAILABLE", "无法打开 Obsidian，请检查是否已安装。");
  }
}
