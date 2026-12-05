import { afterEach, expect, it, vi } from "vitest";
import { waitForPublicationReady } from "../../src/renderer/src/epub-runner/readiness.js";
import { navigateToCfi, type FoliateNavigation } from "../../src/renderer/src/epub-runner/restoration.js";

afterEach(() => vi.useRealTimers());

it("waits for delayed publication state and stops observing after cancellation or timeout", async () => {
  vi.useFakeTimers();
  let available = false;
  const controller = new AbortController();
  const check = vi.fn(() => available);
  const ready = waitForPublicationReady(check, controller.signal, 500);
  await vi.advanceTimersByTimeAsync(250);
  available = true;
  await vi.advanceTimersByTimeAsync(25);
  await ready;
  expect(vi.getTimerCount()).toBe(0);
  const aborted = waitForPublicationReady(() => false, controller.signal);
  const cancelled = expect(aborted).rejects.toHaveProperty("name", "AbortError");
  controller.abort();
  await cancelled;
  const timed = expect(waitForPublicationReady(() => false, new AbortController().signal, 100)).rejects.toThrow(/超时/);
  await vi.advanceTimersByTimeAsync(100);
  await timed;
  expect(vi.getTimerCount()).toBe(0);
});

it("accepts a validated same-page range without relocate, and rejects invalid anchors before changing pages", async () => {
  const doc = {} as Document;
  const anchor = vi.fn(() => ({} as Range) as Range | null);
  const goTo = vi.fn(async () => undefined);
  const view: FoliateNavigation = {
    book: { sections: [{ createDocument: async () => doc }, { createDocument: async () => doc }] },
    lastLocation: { cfi: "page-cfi", section: { current: 0 } },
    renderer: { index: 0, goTo },
    resolveNavigation: () => ({ index: 0, anchor }),
    getCFI: () => "range-cfi",
  };
  await expect(navigateToCfi(view, "epubcfi(/6/2!/4/2,/1:0,/1:12)")).resolves.toBe(true);
  expect(anchor).toHaveBeenCalledWith(doc);
  anchor.mockReturnValue(null);
  goTo.mockClear();
  view.resolveNavigation = () => ({ index: 1, anchor });
  await expect(navigateToCfi(view, "epubcfi(/6/4!/4/9999:0)")).resolves.toBe(false);
  expect(goTo).not.toHaveBeenCalled();
});
