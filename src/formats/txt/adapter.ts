import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { decodeTxt } from "./decode.js";
import type { TxtEncoding } from "../../shared/txt-encodings.js";
import { parseTxtDocument } from "./chapters.js";

export async function openTxt(path: string, sourceRevision: string, override?: TxtEncoding) {
  const bytes = await readFile(path);
  const decoded = decodeTxt(bytes, override);
  const fallbackTitle = basename(path, extname(path));
  return { ...parseTxtDocument(decoded.text, sourceRevision, fallbackTitle), encoding: decoded.encoding };
}
