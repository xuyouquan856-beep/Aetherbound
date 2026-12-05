// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useReaderWorkspace } from "../../src/renderer/src/features/reader/useReaderWorkspace.js";
import type { ReaderApi, ReadingLocationV1 } from "../../src/shared/contracts.js";

import type { ReadingRecord } from "../../src/shared/reading-records.js";

afterEach(cleanup);
it("keeps navigation open when appearance opens, and closes each side independently", () => {
  const { result } = setup();
  act(() => result.current.setPanel("toc"));
  act(() => result.current.setAppearanceOpen(true));
  expect(result.current.panel).toBe("toc");
  expect(result.current.appearanceOpen).toBe(true);
  act(() => result.current.setPanel("bookmarks"));
  expect(result.current.appearanceOpen).toBe(true);
  act(() => result.current.setAppearanceOpen(false));
  expect(result.current.panel).toBe("bookmarks");
});
const location: ReadingLocationV1 = { locatorVersion: 1, sourceRevision: "r", format: "txt", primary: { kind: "txt", chapterId: "c", characterOffset: 3 }, progression: { resource: .1 }, text: { exact: "星空", prefix: "", suffix: "" } };
function setup(fail = false, initialRecords:ReadingRecord[] = []) {
  const save = vi.fn(async (input: object) => { if (fail) throw new Error("disk full"); return { ...input, id: "record", createdAt: "now", updatedAt: "now" }; });
  const remove=vi.fn(async()=>undefined);
  const api = { records: { list: vi.fn(async () => initialRecords), save, remove } } as unknown as ReaderApi;
  const navigate = vi.fn(); const clearSelection = vi.fn(); const setMarks = vi.fn();
  const result = renderHook(() => useReaderWorkspace({ api, book: { id: "b", title: "书", author: "作者" }, sourceRevision: "r", navigate, clearSelection, setMarks, search: async () => [], active: true }));
  return { ...result, save, remove, navigate, clearSelection };
}
it("saves the full selected quote and keeps source position", async () => {
  const { result, save, clearSelection } = setup();
  act(() => result.current.setSelection({ text: "长句与星空", location, rect: { x: 10, y: 30, width: 100, height: 20 } }));
  await act(async () => { await result.current.saveSelection("quote"); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ kind: "quote", text: "长句与星空", location, bookId: "b", enabled: true }));
  expect(clearSelection).toHaveBeenCalled();
});
it("retains selected text and reports failure when record saving fails", async () => {
  const { result, clearSelection } = setup(true);
  act(() => result.current.setSelection({ text: "不要丢失", location, rect: { x: 0, y: 0, width: 20, height: 20 } }));
  await act(async () => { await result.current.saveSelection("quote"); });
  expect(result.current.selection?.text).toBe("不要丢失");
  expect(result.current.error).toBeTruthy();
  expect(clearSelection).not.toHaveBeenCalled();
});
it("blocks obsolete source jumps instead of pretending the quote is found", async () => {
  const { result, navigate } = setup();
  act(() => result.current.jump({ ...location, sourceRevision: "old" }));
  expect(navigate).not.toHaveBeenCalled();
  await waitFor(() => expect(result.current.error).toContain("版本"));
});

it("refreshes records when a retained reader becomes active again", async () => {
  const list = vi.fn(async () => []);
  const api = { records: { list } } as unknown as ReaderApi;
  const { rerender } = renderHook(({ active }) => useReaderWorkspace({ api, book: { id: "b", title: "书", author: null }, sourceRevision: "r", navigate: vi.fn(), clearSelection: vi.fn(), setMarks: vi.fn(), search: async () => [], active }), { initialProps: { active: true } });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  rerender({ active: false });
  rerender({ active: true });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
});

it("keeps a newly saved record when an older list request resolves late", async () => {
  let resolveList!: (items: []) => void;
  const list = vi.fn(() => new Promise<[]>((resolve) => { resolveList = resolve; }));
  const api = { records: { list, save: vi.fn(async (input) => ({ ...input, id: "new", createdAt: "now", updatedAt: "now" })) } } as unknown as ReaderApi;
  const { result } = renderHook(() => useReaderWorkspace({ api, book: { id: "b", title: "书", author: null }, sourceRevision: "r", navigate: vi.fn(), clearSelection: vi.fn(), setMarks: vi.fn(), search: async () => [], active: true }));
  act(() => result.current.onLocation(location));
  await act(async () => { await result.current.addBookmark("书签"); });
  await act(async () => { resolveList([]); });
  expect(result.current.records).toHaveLength(1);
});

it("collects long text without claiming it participates in home rotation", async () => {
  const { result, save } = setup();
  act(() => result.current.setSelection({ text: "长".repeat(221), location, rect: { x: 0, y: 0, width: 20, height: 20 } }));
  await act(async () => { await result.current.saveSelection("quote"); });
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  expect(result.current.notice).toContain("节选");
});

it("returns through consecutive TXT jumps in reverse order", async () => {
  const { result, navigate } = setup();
  const chapter = (id: string): ReadingLocationV1 => ({ ...location, primary: { kind: "txt", chapterId: id, characterOffset: 1 } });
  const [a, b, c] = ["a", "b", "c"].map(chapter);
  act(() => { result.current.onLocation(a); result.current.jump(b); });
  act(() => { result.current.onLocation(b); result.current.jump(c); });
  act(() => result.current.goBack());
  expect(navigate).toHaveBeenLastCalledWith(b);
  act(() => result.current.goBack());
  expect(navigate).toHaveBeenLastCalledWith(a);
  expect(result.current.returnLocation).toBeUndefined();
});
it("retries the failed text search with its own query", async () => {
  const search = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue([]);
  const { result } = renderHook(() => useReaderWorkspace({ api: {} as ReaderApi,
    book: { id: "b", title: "书", author: null }, sourceRevision: "r", navigate: vi.fn(),
    clearSelection: vi.fn(), setMarks: vi.fn(), search, active: true }));
  await act(() => result.current.search("星空"));
  await act(async () => { result.current.recovery?.run(); });
  expect(search).toHaveBeenCalledTimes(2);
  expect(search.mock.calls.map(args => args[0])).toEqual(["星空", "星空"]);
  expect(result.current.searched).toBe(true);
});


it("keeps collected quotes when removing an entire visible legacy annotation group",async()=>{
  const base:ReadingRecord={id:"current",kind:"note",bookId:"b",bookTitle:"书",author:"作者",text:"星空",note:"今天的想法",color:"cyan",location,enabled:false,pinned:false,excerpt:"",sourceUrl:"",createdAt:"now",updatedAt:"now",endLocation:null};
  const old={...base,id:"old",note:"以前的想法"};
  const quote={...base,id:"quote",kind:"quote" as const};
  const {result,remove}=setup(false,[base,old,quote]);
  await waitFor(()=>expect(result.current.records).toHaveLength(3));
  await act(async()=>{await result.current.remove("current",true);});
  expect(remove).toHaveBeenCalledWith({id:"current",includeAnchorGroup:true});
  expect(result.current.records.map(record=>record.id)).toEqual(["quote"]);
});

it("consults and unregisters the editor's leave guard without bypassing it",()=>{
  const {result}=setup();const proceed=vi.fn();const guard=vi.fn();
  let unregister:()=>void;
  act(()=>{unregister=result.current.registerLeaveGuard(guard);result.current.requestLeave(proceed);});
  expect(guard).toHaveBeenCalledWith(proceed);expect(proceed).not.toHaveBeenCalled();
  act(()=>{unregister();result.current.requestLeave(proceed);});
  expect(proceed).toHaveBeenCalledOnce();
});
