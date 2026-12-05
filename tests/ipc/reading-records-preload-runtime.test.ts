import { describe, expect, it, vi } from "vitest";
import type { IpcRenderer } from "electron";
import { createReaderApi } from "../../src/preload/index.js";
import { channels } from "../../src/shared/ipc.js";

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
}));

describe("reading records preload", () => {
  it("forwards list, save, and remove over dedicated IPC channels", async () => {
    const invoke = vi.fn(async () => undefined);
    const api = createReaderApi({ invoke, on: vi.fn(), removeListener: vi.fn() } as unknown as Pick<IpcRenderer, "invoke" | "on" | "removeListener">);
    const input = { kind: "quote" as const, bookId: null, bookTitle: "Lost", author: null,
      text: "text", note: "", color: "cyan" as const, location: null, enabled: true, pinned: false };
    await api.records!.list({ kind: "quote" });
    await api.records!.save(input);
    await api.records!.remove({ id: "00000000-0000-4000-8000-000000000000" });
    const handoff = { id: "179fb273-ee52-4faa-a488-135c931296c4", vault: "Books", file: "Inbox.md" };
    await api.records!.sendToObsidian!(handoff);
    expect(invoke.mock.calls).toEqual([
      [channels.readerRecordsList, { kind: "quote" }],
      [channels.readerRecordsSave, input],
      [channels.readerRecordsRemove, { id: "00000000-0000-4000-8000-000000000000" }],
      [channels.readerRecordsSendToObsidian, handoff],
    ]);
  });

  it("subscribes before signalling readiness and drops malformed external-open events", () => {
    const invoke = vi.fn(async () => undefined);
    const on = vi.fn((_channel: string, _handler: (_event: unknown, payload: unknown) => void) => undefined);
    const removeListener = vi.fn();
    const api = createReaderApi({ invoke, on, removeListener } as unknown as Pick<IpcRenderer, "invoke" | "on" | "removeListener">);
    const listener = vi.fn();
    const unsubscribe = api.app.onExternalOpen!(listener);
    expect(on).toHaveBeenCalledBefore(invoke);
    expect(invoke).toHaveBeenCalledWith(channels.appExternalOpenReady);
    const [channel, handler] = on.mock.calls[0]!;
    expect(channel).toBe(channels.appExternalOpen);
    handler(null, { kind: "error", code: "FILE_NOT_READABLE", path: "private path" });
    handler(null, { kind: "error", code: "FILE_NOT_READABLE" });
    expect(listener.mock.calls).toEqual([[{ kind: "error", code: "FILE_NOT_READABLE" }]]);
    unsubscribe();
    expect(removeListener).toHaveBeenCalledWith(channels.appExternalOpen, handler);
  });
});
