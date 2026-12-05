import type { ReadingAppearance } from "./contracts.js";

export const readingFonts: Record<ReadingAppearance["fontFamily"], { label: string; css: string }> = {
  serif: { label: "衬线", css: "Georgia, 'Noto Serif CJK SC', 'Source Han Serif SC', 'Songti SC', SimSun, serif" },
  sans: { label: "无衬线", css: "'Segoe UI Variable', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif" },
  song: { label: "宋体", css: "'Source Han Serif SC', 'Noto Serif CJK SC', SimSun, serif" },
  hei: { label: "黑体", css: "'Microsoft YaHei', 'Noto Sans CJK SC', SimHei, sans-serif" },
  kai: { label: "楷体", css: "KaiTi, STKaiti, 'Kaiti SC', serif" },
  original: { label: "书内字体", css: "inherit" },
};

export function readingFontFamily(appearance: ReadingAppearance) {
  const fallback = appearance.fontFamily === "original" ? readingFonts.serif.css : readingFonts[appearance.fontFamily].css;
  const cjk = appearance.cjkCustomFontId || appearance.cjkFont;
  const prefix = cjk ? `${JSON.stringify(`Aetherbound-CJK-${cjk}`)}, ` : "";
  if (appearance.customFontId && /^[0-9a-f-]{36}$/.test(appearance.customFontId)) return `${prefix}"Aetherbound-${appearance.customFontId}", ${fallback}`;
  return prefix + (appearance.systemFont ? `${JSON.stringify(appearance.systemFont)}, ${fallback}` : fallback);
}

export function importedFontCss(appearance: ReadingAppearance) {
  const id = appearance.customFontId;
  const main = id && /^[0-9a-f-]{36}$/.test(id)
    ? `@font-face{font-family:"Aetherbound-${id}";src:url("reader-resource://font/${id}");font-display:swap;}` : "";
  const cjk = appearance.cjkCustomFontId || appearance.cjkFont;
  if (!cjk) return main;
  const source = appearance.cjkCustomFontId && /^[0-9a-f-]{36}$/.test(appearance.cjkCustomFontId)
    ? `url("reader-resource://font/${appearance.cjkCustomFontId}")` : `local(${JSON.stringify(appearance.cjkFont)})`;
  return main + `@font-face{font-family:${JSON.stringify(`Aetherbound-CJK-${cjk}`)};src:${source};unicode-range:U+2E80-9FFF,U+AC00-D7AF,U+F900-FAFF,U+FE10-FE6F,U+FF00-FFEF,U+20000-323AF;font-display:swap;}`;
}
