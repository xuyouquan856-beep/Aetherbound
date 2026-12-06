import { createHash } from "node:crypto";
import { open, writeFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { MAX_LEGACY_SOURCE_BYTES } from "../shared/book-formats.js";
import { EpubPolicyError } from "../formats/epub/errors.js";
import { convertLegacyPublication } from "../formats/legacy/convert.js";
import type { LegacyPreparationTask, LegacyPreparationResult } from "./run-legacy-publication-task.js";

process.parentPort.once("message", async ({ data }: { data: LegacyPreparationTask }) => {
  let result: LegacyPreparationResult;
  try {
    const file = await open(data.sourcePath, "r");
    let source: Uint8Array;
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new EpubPolicyError("INVALID_PACKAGE", "Source is not a regular file");
      if (!stat.size || stat.size > MAX_LEGACY_SOURCE_BYTES) throw new EpubPolicyError("ARCHIVE_LIMIT", "Source exceeds the conversion budget");
      source = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < source.length) {
        const { bytesRead } = await file.read(source, offset, source.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== stat.size || (await file.stat()).size !== stat.size) {
        throw new EpubPolicyError("SOURCE_CHANGED", "Source changed during preparation");
      }
    } finally {
      await file.close();
    }
    const { bytes } = await convertLegacyPublication(source, data.format, basename(data.sourcePath, extname(data.sourcePath)));
    await writeFile(data.destinationPath, bytes, { flag: "wx" });
    result = { ok: true, fullContentHash: createHash("sha256").update(source).digest("hex") };
  } catch (error) {
    result = { ok: false, code: error instanceof EpubPolicyError ? error.code : "INVALID_PACKAGE" };
  }
  process.parentPort.postMessage(result);
});
