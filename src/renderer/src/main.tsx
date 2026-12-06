import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { libraryTitleBarLogoColor, libraryTitleBarOverlay } from "../../shared/window-title-bar.js";
import { App } from "./app/App.js";
import {
  installReaderOpenTraceDebugTarget,
  readerOpenTraces,
} from "./features/reader/reader-open-trace.js";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/scan.css";
import "./styles/quotes.css";
import "./styles/library-constellation.css";
import "./styles/library-workspace.css";
import "./styles/library-effects.css";
import "./styles/window-home.css";
import "./styles/interactions.css";
import "./styles/crystal-collections.css";
import "./styles/selection-menus.css";
import "./styles/phase-2-motion.css";
import "./styles/companion-window.css";
import "./styles/reading-analytics.css";

installReaderOpenTraceDebugTarget(
  window as unknown as Record<string, unknown>,
  readerOpenTraces,
  import.meta.env.DEV
    || import.meta.env.MODE === "test"
    || import.meta.env.VITE_READER_TIMING === "1",
);

async function mount() {
  try {
    const settings = await window.readerApi?.app.readRestoredPreferences?.();
    if (settings) {
      const original = Object.fromEntries(Object.keys(localStorage).filter(key => key.startsWith("aetherbound."))
        .map(key => [key, localStorage.getItem(key) ?? ""]));
      const replace = (preferences: Record<string, string>) => {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith("aetherbound.")) localStorage.removeItem(key);
        }
        for (const [key, value] of Object.entries(preferences)) localStorage.setItem(key, value);
      };
      try {
        replace(settings);
      } catch (error) {
        replace(original);
        throw error;
      }
      await window.readerApi.app.clearRestoredPreferences?.();
    }
  } catch (error) {
    console.error("Could not restore local reading preferences", error);
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <div className="window-titlebar" style={{
        backgroundColor: `var(--reader-title-bar-background, ${libraryTitleBarOverlay.color})`,
        color: `var(--reader-title-bar-foreground, ${libraryTitleBarLogoColor})`,
      }}><span>Aetherbound</span></div>
      <App />
    </StrictMode>,
  );
}

void mount();
