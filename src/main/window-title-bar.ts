import type { BrowserWindow } from "electron";
import { windowTitleBarOverlay, type WindowTitleBarAppearance } from "../shared/window-title-bar.js";

export function setWindowTitleBar(window: BrowserWindow | null, appearance: WindowTitleBarAppearance) {
  if (process.platform === "win32" || process.platform === "linux") {
    window?.setTitleBarOverlay(windowTitleBarOverlay(appearance));
  }
}
