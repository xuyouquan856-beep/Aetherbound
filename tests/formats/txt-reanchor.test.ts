import { describe, expect, it } from "vitest";
import { createTxtLocator, reanchorTxtLocation, resolveTxtChapterLayout, resolveTxtRevision, txtBookProgress } from "../../src/formats/txt/locator.js";
import { parseTxtDocument } from "../../src/formats/txt/chapters.js";

const oldChapter = { id: "old-2", title: "第二章", index: 1, startOffset: 20, endOffset: 40 };
const newChapters = [
  { chapter: { id: "new-1", title: "第一章", index: 0, startOffset: 0, endOffset: 18 }, text: "第一章\n完全不同的内容。" },
  { chapter: { id: "new-2", title: "第二章", index: 1, startOffset: 18, endOffset: 50 }, text: "第二章\n新增开场。她推开门，看见晨光。" },
];

describe("TXT source revision reanchoring", () => {
  it("prefers the matching context over a repeated quote at the old offset", () => {
    const line = "1234567890abcdef";
    const original = "BBBB" + line + "AAAA";
    const updated = "XXXX" + line + "ZZZZ|" + original;
    const old = createTxtLocator({ sourceRevision: "old", chapter: oldChapter, chapterText: original, characterOffset: 4 });
    const next = reanchorTxtLocation([{ chapter: newChapters[0].chapter, text: updated }], old, "new");
    expect(next.primary.characterOffset).toBe(updated.lastIndexOf(line));
  });
  it("moves an old quote to the matching chapter in a new revision", () => {
    const old = createTxtLocator({ sourceRevision: "old-revision", chapter: oldChapter, chapterText: "第二章\n她推开门，看见晨光。", characterOffset: 4, totalProgression: 0.6 });
    const next = reanchorTxtLocation(newChapters, old, "new-revision");

    expect(next.sourceRevision).toBe("new-revision");
    expect(next.primary.chapterId).toBe("new-2");
    expect(next.text.exact).toContain("她推开门");
  });

  it("uses total progression when the quote no longer exists", () => {
    const old = createTxtLocator({ sourceRevision: "old-revision", chapter: oldChapter, chapterText: "已经删除的句子", characterOffset: 2, totalProgression: 0.75 });
    const next = reanchorTxtLocation(newChapters, old, "new-revision");
    expect(next.primary.chapterId).toBe("new-2");
    expect(next.progression.total).toBeGreaterThan(0.5);
  });
});

it("keeps indistinguishable matches provisional and weights progress by chapter size", () => {
  const original = "开场共同句号结尾";
  const chapter = { id: "a", index: 0, title: "短章", startOffset: 0, endOffset: original.length };
  const old = createTxtLocator({ chapter, chapterText: original, characterOffset: 2, sourceRevision: "a" });
  const result = resolveTxtRevision([{ chapter, text: original }, {
    chapter: { ...chapter, id: "b", index: 1, startOffset: original.length, endOffset: original.length * 2 }, text: original,
  }], old, "b");
  expect(result.approximate).toBe(true);
  expect(txtBookProgress({ ...chapter, endOffset: 100 }, 1, 10000)).toBe(0.01);
});
it("keeps an original offset when a new boundary splits an existing chapter", () => {
  const text = "第一章\n开场😀\n【插章】\n需要恢复的原文\n第二章\n结尾";
  const original = parseTxtDocument(text, "rev");
  const chapter = original.chapters[0]!;
  const offset = Array.from(text.slice(0, text.indexOf("需要恢复"))).length;
  const saved = createTxtLocator({ chapter, chapterText: text.slice(0, chapter.endOffset), characterOffset: offset, sourceRevision: "rev" });
  const split = parseTxtDocument(text, "rev", undefined, { preset: "default", headings: [
    { title: "第一章", startOffset: 0 },
    { title: "【插章】", startOffset: text.indexOf("【插章】") },
    { title: "第二章", startOffset: text.indexOf("第二章") },
  ] });
  expect(split.chapters[0]?.id).toBe(chapter.id);
  const resolved = resolveTxtChapterLayout(split.chapters, text, saved, "rev");
  expect(resolved.approximate).toBe(false);
  expect(resolved.location.primary.chapterId).toBe(split.chapters[1]?.id);
  expect(resolved.location.text.exact).toContain("需要恢复的原文");
});
