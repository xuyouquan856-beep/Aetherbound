import { beforeEach, expect, it, vi } from "vitest";
import { registerIpc } from "../../src/main/ipc/register-ipc.js";
import { channels } from "../../src/shared/ipc.js";
import { createScanServicesStub } from "./scan-services-stub.js";

const { handlers, setTitleBarOverlay, fromWebContents } = vi.hoisted(() => {
  const setTitleBarOverlay = vi.fn();
  return {
    handlers: new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>(),
    setTitleBarOverlay,
    fromWebContents: vi.fn(() => ({ setTitleBarOverlay })),
  };
});

vi.mock("electron", () => ({
  app: { isPackaged: true },
  BrowserWindow: { fromWebContents },
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => handlers.set(channel, handler) },
}));

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  registerIpc({ preparations: { subscribe: vi.fn() }, scan: createScanServicesStub() } as never);
});

it.skipIf(process.platform !== "win32" && process.platform !== "linux")("updates the sender window's native overlay and restores the library palette", async () => {
  const frame = { url: "reader-app://bundle/index.html" };
  const event = { senderFrame: frame, sender: { mainFrame: frame } };
  const invoke = handlers.get(channels.appSetWindowTitleBar)!;
  expect(invoke).toBeDefined();
  for (const [format, theme, color, symbolColor] of [
    ["txt", "paper", "#f3f1ec", "#050505"],
    ["txt", "night", "#181c1b", "#eef2f4"],
    ["epub", "paper", "#f5f1e8", "#050505"],
    ["epub", "night", "#1c201e", "#eef2f4"],
  ]) {
    await invoke(event, { kind: "reader", format, theme, brightness: 100 });
    expect(fromWebContents).toHaveBeenLastCalledWith(event.sender);
    expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ color, symbolColor, height: 34 });
  }
  await invoke(event, { kind: "reader", format: "txt", theme: "paper", brightness: 30 });
  expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ color: "#787775", symbolColor: "#050505", height: 34 });
  await invoke(event, { kind: "library" });
  expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ color: "#10213a", symbolColor: "#c7ecff", height: 34 });
});

it("rejects arbitrary overlay colors, invalid reading appearances and child frames", async () => {
  const frame = { url: "reader-app://bundle/index.html" };
  const event = { senderFrame: frame, sender: { mainFrame: frame } };
  const invoke = handlers.get(channels.appSetWindowTitleBar)!;
  expect(invoke).toBeDefined();
  const paper = { kind: "reader", format: "txt", theme: "paper", brightness: 100 };
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    for (const invalid of [{ ...paper, color: "red" }, { ...paper, format: "pdf" }, { ...paper, theme: "sepia" }, { ...paper, brightness: 120 }]) {
      await expect(invoke(event, invalid)).rejects.toThrow();
    }
    await expect(invoke({ ...event, senderFrame: { ...frame } }, paper)).rejects.toThrow("Untrusted IPC frame");
    expect(setTitleBarOverlay).not.toHaveBeenCalled();
  } finally {
    errorLog.mockRestore();
  }
});
