import type { BrowserWindow } from "electron";

/** Keep a usable logical viewport while retaining the user's preferred zoom. */
export function installWindowZoom(window: BrowserWindow) {
  const contents = window.webContents;
  let requestedLevel = contents.getZoomLevel();
  const apply = () => {
    const { width, height } = window.getContentBounds();
    if (width <= 0 || height <= 0 || contents.isDestroyed()) return;
    const requestedFactor = Math.pow(1.2, requestedLevel);
    const factor = Math.min(requestedFactor, width / 320, height / 200);
    if (Math.abs(contents.getZoomFactor() - factor) > 0.0001) contents.setZoomFactor(factor);
  };
  window.on("resize", apply);
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !input.control || !["+", "=", "-", "0"].includes(input.key)) return;
    event.preventDefault();
    if (input.key === "0") requestedLevel = 0;
    else {
      // A minus press must immediately shrink even when a window-size cap is active.
      const current = input.key === "-" ? contents.getZoomLevel() : requestedLevel;
      requestedLevel = Math.max(-4, Math.min(6, current + (input.key === "-" ? -0.5 : 0.5)));
    }
    apply();
  });
  apply();
}
