import { readFile } from "node:fs/promises";
import { PublicationViewSchema } from "../../shared/contracts.js";
import { EpubBookFormatAdapter } from "./adapter.js";
import { isDeclaredRasterCover } from "./cover.js";
import { EpubPolicyError } from "./errors.js";

export async function inspectPreparedPublication(path: string, bookId: string, sourceRevision: string) {
  const adapter = new EpubBookFormatAdapter(async () => new Uint8Array(await readFile(path)));
  try {
    const opened = await adapter.openSource({ bookId, sourceRevision });
    if (!opened.ok) throw new EpubPolicyError(opened.code, opened.detail ?? opened.code);
    const publication = PublicationViewSchema.parse(opened.value);
    const readCover = await adapter.readCover();
    const cover = readCover.ok && readCover.value
      && isDeclaredRasterCover(readCover.value.mediaType, readCover.value.bytes)
      ? { bytes: readCover.value.bytes, mediaType: readCover.value.mediaType }
      : null;
    return { publication, cover };
  } finally {
    await adapter.close();
  }
}
