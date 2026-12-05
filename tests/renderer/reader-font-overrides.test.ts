import { expect, it } from "vitest";
import { DefaultReadingAppearance, ReadingAppearanceSchema } from "../../src/shared/contracts.js";
import { readingFontFamily, importedFontCss } from "../../src/shared/reading-fonts.js";
import { publicationAppearanceCss, publicationPalette } from "../../src/renderer/src/epub-runner/appearance.js";

it("keeps older appearances compatible and leaves publisher styles untouched when requested", () => {
  expect(ReadingAppearanceSchema.parse(DefaultReadingAppearance)).toEqual(DefaultReadingAppearance);
  expect(publicationAppearanceCss({ ...DefaultReadingAppearance, epubStyle: "publisher" })).toBe("");
  const css = publicationAppearanceCss({ ...DefaultReadingAppearance, overridePublisherFonts: false, overridePublisherColors: false, overridePublisherSpacing: false });
  expect(css).not.toMatch(/font-family:|font-size:|font-weight:|text-align:|line-height:|background:|color:#/);
});

it("gives CJK characters an independent font face while retaining the Latin font", () => {
  const appearance = { ...DefaultReadingAppearance, systemFont: "Georgia", cjkFont: "Microsoft YaHei" };
  expect(readingFontFamily(appearance)).toContain('"Georgia"');
  expect(importedFontCss(appearance)).toContain('local("Microsoft YaHei")');
  expect(importedFontCss(appearance)).toContain("unicode-range:U+2E80-9FFF");
});

it("provides a light canvas for unstyled publisher text even when the reader controls use a dark theme", () => {
  expect(publicationPalette({ ...DefaultReadingAppearance, theme: "library", epubStyle: "publisher" })).toEqual({ background: "#ffffff", foreground: "#000000", colorScheme: "light" });
  expect(publicationPalette({ ...DefaultReadingAppearance, theme: "night", overridePublisherColors: false }).background).toBe("#ffffff");
  expect(publicationPalette({ ...DefaultReadingAppearance, theme: "library" }).background).toBe("#08152b");
});
