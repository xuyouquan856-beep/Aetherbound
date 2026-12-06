import { describe, expect, it } from "vitest";
import { createTxtLocator, indexTxtCodePoints, restoreTxtLocator } from "../../src/formats/txt/locator.js";

describe("TXT ReadingLocation v1", () => {
  const chapter = { id: "c1", title: "第一章", index: 0, startOffset: 0, endOffset: 30 };

  it("restores an exact code-point offset after validation", () => {
    const text = "前文🙂精确锚点文本，后文继续。";
    const offset = [..."前文🙂"].length;
    const locator = createTxtLocator({ sourceRevision: "r1", chapter, chapterText: text, characterOffset: offset, totalProgression: 0.2 });
    expect(restoreTxtLocator(text, locator)).toMatchObject({ status: "exact", characterOffset: offset });
  });

  it("reanchors by text quote after text is inserted", () => {
    const original = "前文｜精确锚点文本：后文";
    const locator = createTxtLocator({ sourceRevision: "r1", chapter, chapterText: original, characterOffset: 3, totalProgression: 0.2 });
    const restored = restoreTxtLocator("新增。前文｜精确锚点文本：后文", locator);
    expect(restored.status).toBe("quote");
    expect(restored.characterOffset).toBe(6);
  });

  it("falls back to progression when the quote disappeared", () => {
    const locator = createTxtLocator({ sourceRevision: "r1", chapter, chapterText: "旧文本", characterOffset: 2, totalProgression: 0.5 });
    expect(restoreTxtLocator("完全不同的新文本", locator)).toMatchObject({ status: "progression", characterOffset: 5 });
  });

  it("keeps repetitive Unicode quote recovery linear and preserves code-point offsets", () => {
    const original = "😀字".repeat(100_000) + "不同";
    const existing = createTxtLocator({ sourceRevision: "r1", chapter, chapterText: original, characterOffset: 1 });
    const location = { ...existing, primary: { ...existing.primary, characterOffset: 0 }, progression: { resource: 0.75 } };
    const start = performance.now();
    const restored = restoreTxtLocator(original, location);
    expect(restored).toEqual({ status: "quote", characterOffset: 150_001 });
    expect(performance.now() - start).toBeLessThan(1_000);
  }, 20_000);

  it("locates text near the end of a 10 MB chapter with supplementary characters", () => {
    const repeats = 2_000_000;
    const text = "風😀".repeat(repeats) + "目标段落";
    const points = indexTxtCodePoints(text);
    const characterOffset = repeats * 2;
    const locator = createTxtLocator({ sourceRevision: "r1", chapter, chapterText: text, characterOffset, points });
    expect(locator.text.exact).toBe("目标段落");
    expect(points.codeUnitAt(characterOffset)).toBe(repeats * 3);
    expect(points.codePointOffsetAt(repeats * 3)).toBe(characterOffset);
    expect(points.codePointOffsetAt(repeats * 3 - 1)).toBe(characterOffset - 1);
    expect(restoreTxtLocator(text, locator, points)).toMatchObject({ status: "exact", characterOffset });
  });
});
