import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";
import { installWindowZoom } from "../../src/main/window-zoom.js";

function windowFixture() {
  const contents = new EventEmitter();
  let factor = 1;
  let width = 1200, height = 800;
  Object.assign(contents, {
    getZoomLevel: () => Math.log(factor) / Math.log(1.2),
    getZoomFactor: () => factor,
    setZoomFactor: (next: number) => { factor = next; },
    isDestroyed: () => false,
  });
  const window = Object.assign(new EventEmitter(), { webContents: contents, getContentBounds: () => ({ width, height }) });
  installWindowZoom(window as unknown as BrowserWindow);
  return {
    factor: () => factor,
    resize(w: number, h: number) { width = w; height = h; window.emit("resize"); },
    key(key: string, control = true) {
      const preventDefault = vi.fn();
      contents.emit("before-input-event", { preventDefault }, { type: "keyDown", key, control });
      return preventDefault;
    },
  };
}

describe("window zoom and small reading windows", () => {
  it("caps enlarged UI to usable viewport dimensions and restores the requested scale on growth", () => {
    const win = windowFixture();
    for (let i = 0; i < 12; i++) win.key("=");
    const preferred = win.factor();
    expect(preferred).toBeCloseTo(Math.pow(1.2, 6));
    win.resize(480, 360);
    expect(win.factor()).toBe(1.5);
    win.resize(1200, 360);
    expect(win.factor()).toBe(1.8);
    win.resize(1200, 800);
    expect(win.factor()).toBe(preferred);
  });

  it("lets minus shrink immediately from an automatically limited scale and retains that choice", () => {
    const win = windowFixture();
    for (let i = 0; i < 12; i++) win.key("=");
    win.resize(480, 360);
    win.key("-");
    expect(win.factor()).toBeLessThan(1.5);
    const preferred = win.factor();
    win.resize(1200, 800);
    expect(win.factor()).toBe(preferred);
    win.key("0");
    expect(win.factor()).toBe(1);
  });

  it("ignores plain typing and retains the existing zoom-out limit", () => {
    const win = windowFixture();
    expect(win.key("=", false)).not.toHaveBeenCalled();
    expect(win.factor()).toBe(1);
    for (let i = 0; i < 40; i++) win.key("-");
    expect(win.factor()).toBeCloseTo(Math.pow(1.2, -4));
    win.resize(480, 360);
    expect(win.factor()).toBeCloseTo(Math.pow(1.2, -4));
  });
});
