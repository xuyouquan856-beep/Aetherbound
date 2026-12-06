import { describe, expect, it } from "vitest";
import { parseTxtDocument } from "../../src/formats/txt/chapters.js";
import { parseTxtWithChapterRule } from "../../src/formats/txt/chapter-rule.js";

describe("TXT chapter rules", () => {
  it("recognizes traditional Chinese headings and retains original chapter boundaries", () => {
    const text = "題記\n第一節 風起\n正文\n第二節 雨來\n正文";
    const result = parseTxtDocument(text, "rev", undefined, { preset: "traditional" });
    expect(result.chapters.map(({ title }) => title)).toEqual(["卷首", "第一節 風起", "第二節 雨來"]);
    expect(result.chapters.map(({ startOffset, endOffset }) => text.slice(startOffset, endOffset)).join("")).toBe(text);
  });

  it("recognizes numbered lists when the numbered preset is selected", () => {
    const text = "1、初見\n正文\n２．重逢\n正文";
    expect(parseTxtDocument(text, "rev", undefined, { preset: "numbered" }).chapters.map(({ title }) => title))
      .toEqual(["1、初見", "２．重逢"]);
  });

  it("accepts a valid custom rule without modifying the source", async () => {
    const text = "序\n【甲】\n段落\n【乙】\n段落";
    const result = await parseTxtWithChapterRule(text, "rev", undefined, { preset: "default", expression: "^【.+】$" });
    expect(result.chapters.map(({ title }) => title)).toEqual(["卷首", "【甲】", "【乙】"]);
    expect(result.text).toBe(text);
  });

  it.each(["[", "^", "^(a+)+$"])("falls back for an unusable expression %s", async (expression) => {
    const text = `${"a".repeat(100)}!\n第一章 風起\n正文\n第二章 雨來\n正文`;
    const result = await parseTxtWithChapterRule(text, "rev", undefined, { preset: "default", expression }, 150);
    expect(result.chapters).toEqual(parseTxtDocument(text, "rev").chapters);
  });
});
