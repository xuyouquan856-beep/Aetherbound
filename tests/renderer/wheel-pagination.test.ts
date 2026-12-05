import { expect, it } from "vitest";
import { createWheelPagination } from "../../src/renderer/src/renditions/wheel-pagination.js";
import { ReadingAppearanceSchema, DefaultReadingAppearance } from "../../src/shared/contracts.js";

it("normalizes line wheels, filters momentum, resets after idle and preserves zoom gestures", () => {
  let time = 0;
  const feed = createWheelPagination(() => time);
  const wheel = { deltaX: 0, deltaY: 3, deltaMode: 1, ctrlKey: false, metaKey: false, altKey: false };
  expect(feed(wheel)).toBe(1);
  for (let i = 0; i < 30; i++) { time += 20; expect(feed(wheel)).toBe(0); }
  time += 250;
  expect(feed({ ...wheel, ctrlKey: true })).toBe(0);
  expect(feed({ ...wheel, deltaY: -3 })).toBe(-1);
});

it("accumulates small touchpad deltas and reads old appearance settings", () => {
  const feed = createWheelPagination(() => 0);
  const wheel = { deltaX: 0, deltaY: 10, deltaMode: 0, ctrlKey: false, metaKey: false, altKey: false };
  expect([feed(wheel), feed(wheel), feed(wheel), feed(wheel)]).toEqual([0, 0, 0, 1]);
  expect(ReadingAppearanceSchema.parse(DefaultReadingAppearance).theme).toBe("paper");
  expect(ReadingAppearanceSchema.parse({ ...DefaultReadingAppearance, theme: "library", fontWeight: 600, textAlign: "justify" })).toMatchObject({ theme: "library", fontWeight: 600 });
});
