// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { parseEpubRunnerCommand, parseEpubRunnerEvent } from "../../src/renderer/src/epub-runner/protocol.js";
import { textOffsetInBlock, rangeForTextOffsets } from "../../src/renderer/src/renditions/txt-dom-range.js";
import { selectionToolbarPosition } from "../../src/renderer/src/features/reader/ReaderTools.js";

it("positions the measured toolbar above a selection and keeps wrapped toolbars within the viewport", () => {
  const position = selectionToolbarPosition({ x: 600, y: 240, width: 150, height: 70 }, { width: 580, height: 44 }, { width: 1000, height: 700 });
  expect(position.top + 44).toBeLessThan(240);
  expect(position.left + 580).toBeLessThanOrEqual(992);
  const narrow = selectionToolbarPosition({ x: 5, y: 75, width: 100, height: 30 }, { width: 300, height: 90 }, { width: 320, height: 400 });
  expect(narrow.left).toBe(8);
  expect(narrow.top).toBe(117);
});

const identity = { version: 1 as const, bookId: "book-1", sourceRevision: "rev-1", nonce: "nonce-1" };
const location = {
  locatorVersion: 1, sourceRevision: "rev-1", format: "epub", primary: {
    kind: "epub", spineIndex: 0, spineHref: "chapter.xhtml", engineLocator: { kind: "epub-cfi", value: "epubcfi(/6/2!/4/2:0)" },
  }, progression: { resource: 0 }, text: { exact: "hello", prefix: "", suffix: "" },
};

describe("reading interaction protocol", () => {
  it("rejects forged identities and excessive selection text", () => {
    const event = { channel: "reader-epub-event", ...identity, event: "selection", selection: {
      text: "hello", location, rect: { x: 1, y: 2, width: 3, height: 4 },
    } };
    expect(parseEpubRunnerEvent(event, identity)).not.toBeNull();
    expect(parseEpubRunnerEvent({ ...event, nonce: "forged" }, identity)).toBeNull();
    expect(parseEpubRunnerEvent({ ...event, selection: { ...event.selection, text: "x".repeat(100_001) } }, identity)).toBeNull();
  });

  it("validates marks and search commands strictly", () => {
    const envelope = { channel: "reader-epub-command", ...identity };
    expect(parseEpubRunnerCommand({ ...envelope, command: "search", query: "hello", requestId: 1 }, identity)).not.toBeNull();
    expect(parseEpubRunnerCommand({ ...envelope, command: "search", query: "x".repeat(501), requestId: 1 }, identity)).toBeNull();
    expect(parseEpubRunnerCommand({ ...envelope, command: "setMarks", marks: [{ id: "a", location, color: "yellow" }] }, identity)).not.toBeNull();
    expect(parseEpubRunnerCommand({ ...envelope, command: "setMarks", marks: [{ id: "a", location, color: "red" }] }, identity)).toBeNull();
  });
});

describe("TXT DOM range offsets", () => {
  it("resolves element child boundaries as well as text boundaries", () => {
    const p = document.createElement("p"); p.innerHTML = "A😀<em>中文</em>B";
    expect(textOffsetInBlock(p,p,0)).toBe(0);
    expect(textOffsetInBlock(p,p,1)).toBe(2);
    expect(textOffsetInBlock(p,p,2)).toBe(4);
    expect(textOffsetInBlock(p,p,3)).toBe(5);
    expect(textOffsetInBlock(p,p.querySelector("em")!,0)).toBe(2);
    expect(textOffsetInBlock(p,p.querySelector("em")!,1)).toBe(4);
  });
  it("counts Unicode code points before a selected range", () => {
    const p = document.createElement("p"); p.textContent = "A😀中B";
    const text = p.firstChild!;
    expect(textOffsetInBlock(p, text, 3)).toBe(2);
    const range = rangeForTextOffsets(p, 1, 3);
    expect(range?.toString()).toBe("😀中");
  });
});
