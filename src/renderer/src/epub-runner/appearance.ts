import type { ReadingAppearance } from "../../../shared/contracts.js";
import { readerCanvasColor } from "../../../shared/window-title-bar.js";
import { readingFontFamily, importedFontCss } from "../../../shared/reading-fonts.js";

export function publicationPalette(appearance: ReadingAppearance) {
  const publisherColors = appearance.epubStyle === "publisher" || appearance.overridePublisherColors === false;
  return {
    background: publisherColors ? "#ffffff" : readerCanvasColor("epub", appearance.theme),
    foreground: publisherColors ? "#000000" : appearance.theme === "library" ? "#edf7ff" : appearance.theme === "night" ? "#e6e1d8" : "#2d322f",
    colorScheme: publisherColors || appearance.theme === "paper" ? "light" : "dark",
  };
}

export function paginatorLayoutAttributes(appearance: ReadingAppearance) {
  return {
    flow: appearance.epubFlow,
    "max-inline-size": `${appearance.measure}px`,
    "max-column-count": appearance.epubColumns === "single" ? "1" : "2",
  };
}

export function publicationAppearanceCss(appearance: ReadingAppearance) {
  if (appearance.epubStyle === "publisher") return "";
  const { foreground, background } = publicationPalette(appearance);
  const family = appearance.overridePublisherFonts === false || (appearance.fontFamily === "original" && !appearance.systemFont && !appearance.customFontId && !appearance.cjkFont && !appearance.cjkCustomFontId)
    ? "" : `font-family:${readingFontFamily(appearance)}!important;`;
  const indent = appearance.firstLineIndent === "two-em" ? "2em" : "0";
  const colors = appearance.overridePublisherColors !== false;
  const spacing = appearance.overridePublisherSpacing !== false;
  return `${importedFontCss(appearance)}:root{${colors ? `--theme-bg-color:${background};color-scheme:${appearance.theme === "paper" ? "light" : "dark"};background:${background}!important;color:${foreground}!important` : ""}}
    body{${colors ? `background:${background}!important;color:${foreground}!important;` : ""}${family}${appearance.overridePublisherFonts === false ? "" : `font-size:${appearance.fontSize}px!important;`}${spacing ? `line-height:${appearance.lineHeight}!important;letter-spacing:${appearance.letterSpacing}em;` : ""}}
    body p{${family}${appearance.overridePublisherFonts === false ? "" : `font-weight:${appearance.fontWeight ?? 400}!important;`}${spacing ? `word-spacing:${appearance.wordSpacing ?? 0}em!important;` : ""}${colors ? `color:${foreground}!important;` : ""}}
    ${spacing ? `body :is(p,li,blockquote):not([class*="verse"]):not([class*="poem"]):not([align]):not([style*="text-align"]){text-align:${appearance.textAlign ?? "start"}!important}
    body p:not([class*="verse"]):not([class*="poem"]):not([style*="text-indent"]){margin-block-start:0;margin-block-end:${appearance.paragraphSpacing}em;text-indent:${indent}}` : ""}
    pre,code,ruby,rt,table,nav,[role="doc-toc"]{letter-spacing:normal!important;text-indent:0!important}
    h1,h2,h3,h4,h5,h6{letter-spacing:normal;text-indent:0}
    ${colors && appearance.theme === "library" ? `body :is(p,div,span,li,blockquote,section,article,h1,h2,h3,h4,h5,h6){color:${foreground}!important;background-color:transparent!important}` : ""}
    a{color:inherit} img,svg{max-width:100%;height:auto}`;
}
