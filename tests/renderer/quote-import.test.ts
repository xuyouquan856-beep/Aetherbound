import { describe, expect, it } from "vitest";
import { formatQuoteExport, parseQuoteImport } from "../../src/renderer/src/features/quotes/quote-transfer.js";

describe("quote import", () => {
  it.each([0, 2000, 2001, 10000])("round-trips a %i-character note without truncation", length => {
    const note = "字".repeat(length);
    const json = formatQuoteExport([{ kind: "quote", text: "extracted", note, author: null, bookTitle: "",
      excerpt: "", sourceUrl: "", color: "cyan", enabled: true }]);
    const result = parseQuoteImport(json, []);
    expect(result.skipped).toBe(0);
    expect(result.items[0]?.note).toHaveLength(length);
    expect(result.items[0]?.note).toBe(note);
  });

  it("retains record kind and skips fields that exceed the shared storage limit", () => {
    const note = "  内容\n\n";
    const result = parseQuoteImport(JSON.stringify({ version: 1, items: [
      { kind: "note", text: "原文", note, bookTitle: "题".repeat(220) },
      { kind: "bookmark", text: "", note: "章末" },
      { kind: "quote", text: "oversized", note: "字".repeat(100_001) },
    ] }), []);
    expect(result.skipped).toBe(1);
    expect(result.items).toEqual([
      expect.objectContaining({ kind: "note", text: "原文", note, bookTitle: "题".repeat(220), enabled: false }),
      expect.objectContaining({ kind: "bookmark", text: "", note: "章末", enabled: false }),
    ]);
  });
  it("accepts preview exports and skips duplicate text", () => {
    const result = parseQuoteImport(JSON.stringify({ version: 1, items: [
      { text: "  A line  ", author: "A", work: "Book", excerpt: "Short", url: "https://example.org/source", enabled: true, extra: "ignored" },
      { text: "A line" },
      { text: "A different line" },
    ] }), ["A different line"]);
    expect(result.skipped).toBe(2);
    expect(result.items).toEqual([{ text: "A line", author: "A", bookTitle: "Book", excerpt: "Short", sourceUrl: "https://example.org/source", enabled: true }]);
  });

  it("rejects oversized and unbounded imports", () => {
    expect(() => parseQuoteImport("x".repeat(2 * 1024 * 1024 + 1), [])).toThrow(/2 MB/);
    expect(() => parseQuoteImport(JSON.stringify(Array.from({ length: 501 }, () => ({ text: "line" }))), [])).toThrow(/500/);
  });

  it("accepts exported records without carrying source identity", () => {
    const result = parseQuoteImport(JSON.stringify({ version: 1, items: [
      { id: "old", kind: "quote", text: "Words", bookId: "missing", bookTitle: "Novel", author: "Writer", note: "note", color: "pink", location: { kind: "bad" }, enabled: false, pinned: true },
    ] }), []);
    expect(result.items).toEqual([{ text: "Words", author: "Writer", bookTitle: "Novel", note: "note", color: "pink", enabled: false }]);
  });

  it("keeps long preview quotes disabled until an excerpt is set and drops unsafe links", () => {
    const result = parseQuoteImport(JSON.stringify({ items: [
      { text: "x".repeat(221), url: "javascript:alert(1)" },
      { text: "y".repeat(221), excerpt: "A short display", url: "http://example.org" },
    ] }), []);
    expect(result.items[0]).toMatchObject({ enabled: false });
    expect(result.items[0]).not.toHaveProperty("sourceUrl");
    expect(result.items[1]).toMatchObject({ enabled: true, excerpt: "A short display", sourceUrl: "http://example.org/" });
  });
});
