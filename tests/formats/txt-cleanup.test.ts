import { expect, it } from "vitest";
import { createTxtCleanup, sourceOffset, displayOffset } from "../../src/formats/txt/cleanup.js";

it("projects a displayed selection back to the original code points after deletion and expansion", () => {
  const cleanup = createTxtCleanup({
    removeControls: true, script: "simplified", replacementsEnabled: true,
    replacements: [{ from: "廣告", to: "" }, { from: "X", to: "甲乙" }],
  });
  const block = cleanup("廣告😀風\u200bX");
  expect(block.text).toBe("😀风甲乙");
  expect(sourceOffset(block, 0)).toBe(2);
  expect(sourceOffset(block, 1)).toBe(3);
  expect(sourceOffset(block, 4)).toBe(6);
  expect(displayOffset(block, 5)).toBe(2);
});
