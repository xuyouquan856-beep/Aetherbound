import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { decodeTxt } from "./decode.js";
import type { TxtEncoding } from "../../shared/txt-encodings.js";
import type { TxtChapterRule } from "../../shared/txt-chapter-rule.js";
import { parseTxtWithChapterRule } from "./chapter-rule.js";

export async function openTxt(path: string, sourceRevision: string, override?: TxtEncoding, rule?: TxtChapterRule) {
  const bytes = await readFile(path);
  const decoded = decodeTxt(bytes, override);
  const fallbackTitle = basename(path, extname(path));
  return { ...await parseTxtWithChapterRule(decoded.text, sourceRevision, fallbackTitle, rule), encoding: decoded.encoding };
}
