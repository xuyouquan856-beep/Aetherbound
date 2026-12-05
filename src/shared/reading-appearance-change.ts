import type { ReadingAppearance } from "./contracts.js";

const geometryFields = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "systemFont",
  "customFontId",
  "cjkFont",
  "cjkCustomFontId",
  "lineHeight",
  "measure",
  "paragraphSpacing",
  "firstLineIndent",
  "letterSpacing",
  "wordSpacing",
  "textAlign",
  "txtFlow",
  "txtColumns",
  "epubFlow",
  "epubColumns",
  "epubStyle",
  "overridePublisherFonts",
  "overridePublisherSpacing",
] as const;

export function appearanceChangesGeometry(
  previous: ReadingAppearance,
  next: ReadingAppearance,
) {
  return geometryFields.some((field) => previous[field] !== next[field]);
}

export function appearanceWithPaint(
  current: ReadingAppearance,
  next: ReadingAppearance,
): ReadingAppearance {
  return {
    ...current,
    theme: next.theme,
    brightness: next.brightness,
    overridePublisherColors: next.overridePublisherColors,
    showReadingStatus: next.showReadingStatus,
    readingSpeed: next.readingSpeed,
  };
}
