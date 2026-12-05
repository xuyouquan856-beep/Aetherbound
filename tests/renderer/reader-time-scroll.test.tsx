// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReaderApi } from "../../src/shared/contracts.js";
import { useReadingTime } from "../../src/renderer/src/features/reader/useReadingTime.js";
import { useAutoScroll } from "../../src/renderer/src/features/reader/useAutoScroll.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("counts active reading, stops when suspended or idle and flushes before quit", async () => {
  const recordTime = vi.fn(async () => undefined);
  let prepareToClose: (() => Promise<void>) | undefined;
  const unsubscribe = vi.fn();
  const api = { extras: { statistics: vi.fn(async () => ({ characters: 5000 })), recordTime }, reader: { onPrepareToClose: (handler: () => Promise<void>) => { prepareToClose = handler; return unsubscribe; } } } as unknown as ReaderApi;
  const { result, rerender } = renderHook(({ active }) => useReadingTime(api, "book", "session", active), { initialProps: { active: true } });
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(recordTime).toHaveBeenLastCalledWith("book", "session", 30);
  expect(result.current.characters).toBe(5000);
  rerender({ active: false });
  await act(() => vi.advanceTimersByTimeAsync(40_000));
  expect(result.current.seconds).toBe(30);
  rerender({ active: true });
  await act(() => vi.advanceTimersByTimeAsync(200_000));
  const idleSeconds = result.current.seconds;
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(result.current.seconds).toBe(idleSeconds);
  act(() => window.dispatchEvent(new Event("reader-user-activity")));
  await act(() => vi.advanceTimersByTimeAsync(7000));
  await act(async () => { await prepareToClose?.(); });
  expect(recordTime).toHaveBeenLastCalledWith("book", "session", idleSeconds + 7);
  expect(unsubscribe).toHaveBeenCalled();
});

it("pauses reading time while the document is not focused", async () => {
  const focus = vi.mocked(document.hasFocus);
  const api = { extras: { statistics: vi.fn(async () => ({ characters: null })), recordTime: vi.fn(async () => undefined) }, reader: {} } as unknown as ReaderApi;
  const { result } = renderHook(() => useReadingTime(api, "book", "session", true));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  focus.mockReturnValue(false);
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(result.current.seconds).toBe(5);
});

it("automatically scrolls at the selected speed and pauses on manual input or unavailable flow", async () => {
  const scroll = vi.fn();
  const { result, rerender } = renderHook(({ available }) => useAutoScroll(available, scroll), { initialProps: { available: true } });
  act(() => { result.current.setSpeed(80); result.current.toggle(); });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(scroll).toHaveBeenCalledTimes(2);
  expect(scroll).toHaveBeenLastCalledWith(40);
  act(() => window.dispatchEvent(new Event("reader-user-activity")));
  expect(result.current.running).toBe(false);
  act(() => result.current.toggle());
  rerender({ available: false });
  expect(result.current.running).toBe(false);
  const count = scroll.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(scroll).toHaveBeenCalledTimes(count);
});
