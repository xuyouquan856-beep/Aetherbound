import { useLayoutEffect } from "react";
import type { ReaderApi } from "../../../../shared/contracts.js";
import { windowTitleBarOverlay, type ReaderTitleBarAppearance, type WindowTitleBarAppearance } from "../../../../shared/window-title-bar.js";

function setTitleBar(api: ReaderApi, appearance: WindowTitleBarAppearance) {
  const style = document.documentElement.style;
  if (appearance.kind === "reader") {
    const { color, symbolColor } = windowTitleBarOverlay(appearance);
    style.setProperty("--reader-title-bar-background", color);
    style.setProperty("--reader-title-bar-foreground", symbolColor);
  } else {
    style.removeProperty("--reader-title-bar-background");
    style.removeProperty("--reader-title-bar-foreground");
  }
  void api.app.setWindowTitleBar?.(appearance).catch(error => console.error("Could not update window controls", error));
}

export function useReaderTitleBar(api: ReaderApi, visible: boolean, { format, theme, brightness }: Omit<ReaderTitleBarAppearance, "kind">) {
  useLayoutEffect(() => {
    if (visible) return () => setTitleBar(api, { kind: "library" });
  }, [api, visible]);

  useLayoutEffect(() => {
    if (visible) setTitleBar(api, { kind: "reader", format, theme, brightness });
  }, [api, visible, format, theme, brightness]);
}
