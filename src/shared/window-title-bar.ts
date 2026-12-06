import { z } from "zod";
import { LibraryImportFormatSchema, ReadingAppearanceSchema, type ReadingAppearance } from "./contracts.js";

const readerCanvasColors = {
  txt: { paper: "#f3f1ec", night: "#181c1b", library: "#08152b" },
  epub: { paper: "#f5f1e8", night: "#1c201e", library: "#08152b" },
};

export const WindowTitleBarAppearanceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("library") }).strict(),
  z.object({
    kind: z.literal("reader"),
    format: LibraryImportFormatSchema,
    theme: ReadingAppearanceSchema.shape.theme,
    brightness: ReadingAppearanceSchema.shape.brightness.unwrap(),
  }).strict(),
]);
export type WindowTitleBarAppearance = z.infer<typeof WindowTitleBarAppearanceSchema>;
export type ReaderTitleBarAppearance = Extract<WindowTitleBarAppearance, { kind: "reader" }>;

export const libraryTitleBarOverlay = { color: "#10213a", symbolColor: "#c7ecff", height: 34 };
export const libraryTitleBarLogoColor = "#b8def5";

export function readerCanvasColor(format: ReaderTitleBarAppearance["format"], theme: ReadingAppearance["theme"]) {
  return readerCanvasColors[format === "txt" ? "txt" : "epub"][theme];
}

export function readerDimmingOpacity(brightness: number) {
  return (100 - brightness) / 100 * 0.72;
}

export function windowTitleBarOverlay(appearance: WindowTitleBarAppearance) {
  if (appearance.kind === "library") return libraryTitleBarOverlay;
  const canvas = readerCanvasColor(appearance.format, appearance.theme);
  // Chromium composites the dimming layer with an 8-bit alpha channel.
  const light = 1 - Math.round(readerDimmingOpacity(appearance.brightness) * 255) / 255;
  const color = "#" + [1, 3, 5].map(index =>
    Math.round(Number.parseInt(canvas.slice(index, index + 2), 16) * light).toString(16).padStart(2, "0"),
  ).join("");
  const symbolColor = appearance.theme === "paper" ? "#050505" : "#eef2f4";
  return { color, symbolColor, height: libraryTitleBarOverlay.height };
}
