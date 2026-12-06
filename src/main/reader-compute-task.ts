import { extractBookSourceText, type IndexSource } from "../backend/indexing/book-text-extractor.js";
import type { TextUnit } from "../backend/indexing/text-indexer.js";
import { inspectTxtAdmission } from "../backend/library/library-admission-service.js";
import { LightweightMetadataExtractor } from "../backend/library-scan/lightweight-metadata-extractor.js";
import { EpubPolicyError, type AdapterErrorCode } from "../formats/epub/errors.js";
import { inspectPreparedPublication } from "../formats/epub/inspect-prepared.js";
import { prepareEpub } from "../formats/epub/prepare.js";
import { openTxt } from "../formats/txt/adapter.js";
import { ReaderError, type ReaderErrorCode } from "../shared/errors.js";

type ReaderComputeOperations = {
  preparePublication: {
    args: [string, string, string, string];
    result: Awaited<ReturnType<typeof inspectPreparedPublication>> & { fullContentHash: string };
  };
  inspectPublication: { args: Parameters<typeof inspectPreparedPublication>; result: Awaited<ReturnType<typeof inspectPreparedPublication>> };
  inspectTxt: { args: Parameters<typeof inspectTxtAdmission>; result: Awaited<ReturnType<typeof inspectTxtAdmission>> };
  scanMetadata: {
    args: Parameters<LightweightMetadataExtractor["extract"]>;
    result: Awaited<ReturnType<LightweightMetadataExtractor["extract"]>>;
  };
  openTxt: { args: Parameters<typeof openTxt>; result: Awaited<ReturnType<typeof openTxt>> };
  startExtract: { args: [IndexSource]; result: null };
  pull: { args: []; result: { units: TextUnit[]; done: boolean } };
};

export type ReaderComputeOperation = keyof ReaderComputeOperations;
export type ReaderComputeArgs<K extends ReaderComputeOperation> = ReaderComputeOperations[K]["args"];
export type ReaderComputeResult<K extends ReaderComputeOperation> = ReaderComputeOperations[K]["result"];
export type ReaderComputeRequest = {
  [K in ReaderComputeOperation]: { kind: K; args: ReaderComputeArgs<K> };
}[ReaderComputeOperation];
export type ReaderComputeResponse<K extends ReaderComputeOperation> =
  | { ok: true; value: ReaderComputeResult<K> }
  | { ok: false; kind: "reader"; code: ReaderErrorCode; message: string }
  | { ok: false; kind: "epub"; code: AdapterErrorCode; message: string };

let extraction: AsyncIterator<TextUnit> | undefined;
const MAX_UNITS_PER_MESSAGE = 8;

async function execute(request: ReaderComputeRequest): Promise<ReaderComputeResult<ReaderComputeOperation>> {
  switch (request.kind) {
    case "preparePublication": {
      const [source, destination, bookId, revision] = request.args;
      const { fullContentHash } = await prepareEpub(source, destination);
      return { ...await inspectPreparedPublication(destination, bookId, revision), fullContentHash };
    }
    case "inspectPublication": return inspectPreparedPublication(...request.args);
    case "inspectTxt": return inspectTxtAdmission(...request.args);
    case "scanMetadata": return new LightweightMetadataExtractor().extract(...request.args);
    case "openTxt": return openTxt(...request.args);
    case "startExtract": {
      extraction = extractBookSourceText(...request.args)[Symbol.asyncIterator]();
      return null;
    }
    case "pull": {
      if (!extraction) throw new ReaderError("INTERNAL_ERROR", "Indexing worker is not initialized.");
      const units: TextUnit[] = [];
      while (units.length < MAX_UNITS_PER_MESSAGE) {
        const item = await extraction.next();
        if (item.done) return { units, done: true };
        units.push(item.value);
      }
      return { units, done: false };
    }
  }
}

process.parentPort.on("message", async ({ data }: { data: ReaderComputeRequest }) => {
  let response: ReaderComputeResponse<ReaderComputeOperation>;
  try {
    response = { ok: true, value: await execute(data) };
  } catch (error) {
    if (error instanceof EpubPolicyError) {
      response = { ok: false, kind: "epub", code: error.code, message: error.message };
    } else {
      response = {
        ok: false, kind: "reader",
        code: error instanceof ReaderError ? error.code : "FILE_NOT_READABLE",
        message: error instanceof ReaderError ? error.message : "The worker could not read the publication.",
      };
    }
  }
  process.parentPort.postMessage(response);
});
