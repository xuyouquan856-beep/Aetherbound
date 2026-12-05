import { expect, it, vi } from "vitest";
import { sendRecordToObsidian } from "../../src/main/obsidian-handoff.js";
import { ObsidianHandoffRequestSchema, type ReadingRecord } from "../../src/shared/reading-records.js";

const record: ReadingRecord = {
  id: "179fb273-ee52-4faa-a488-135c931296c4", kind: "quote", bookId: null, bookTitle: "远方",
  author: "作者", text: "书摘 / 双语 & 换行\n第二行", excerpt: "", sourceUrl: "", note: "想法",
  color: "cyan", location: null, enabled: true, pinned: false, createdAt: "now", updatedAt: "now",
};
const destination = { id: record.id, vault: "我的 Vault", file: "读书/书摘.md" };

it("sends a saved quote through Obsidian's append action and encodes its backlink", async () => {
  const open = vi.fn(async (_url: string) => undefined);
  const get = vi.fn(() => record);
  await sendRecordToObsidian(destination, get, open);
  expect(get).toHaveBeenCalledWith(record.id);
  const raw = open.mock.calls[0]![0];
  const uri = new URL(raw);
  expect(raw).toContain("%20Vault");
  expect(raw).toContain("%2F");
  expect(`${uri.protocol}//${uri.hostname}`).toBe("obsidian://new");
  expect([...uri.searchParams.keys()]).toEqual(["vault", "file", "append", "content"]);
  expect(uri.searchParams.get("vault")).toBe(destination.vault);
  expect(uri.searchParams.get("file")).toBe(destination.file);
  expect(uri.searchParams.get("append")).toBe("true");
  expect(uri.searchParams.get("content")).toContain("> 书摘 / 双语 & 换行\n> 第二行");
  expect(uri.searchParams.get("content")).toContain(`[在 Aetherbound 中查看](aetherbound://record/${record.id})`);
});

it("rejects traversal, missing records, and oversized content before opening the handler", async () => {
  const open = vi.fn(async () => undefined);
  for (const file of ["../摘录.md", "notes\\摘录.md", "C:/摘录.md", "/摘录.md"]) {
    expect(ObsidianHandoffRequestSchema.safeParse({ ...destination, file }).success).toBe(false);
  }
  await expect(sendRecordToObsidian(destination, () => undefined, open)).rejects.toMatchObject({ code: "BOOK_NOT_FOUND" });
  await expect(sendRecordToObsidian(destination, () => ({ ...record, text: "汉".repeat(1000) }), open))
    .rejects.toMatchObject({ code: "OBSIDIAN_NOTE_TOO_LONG" });
  expect(open).not.toHaveBeenCalled();
});
