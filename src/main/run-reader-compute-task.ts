import { join } from "node:path";
import { open } from "node:fs/promises";
import { utilityProcess } from "electron";
import type { IndexSource } from "../backend/indexing/book-text-extractor.js";
import type { EpubPreparationRuntime } from "../backend/library/epub-preparation-service.js";
import { inspectTxtAdmissionBytes, type TxtAdmissionInspector } from "../backend/library/library-admission-service.js";
import type { LightweightMetadataExtractor } from "../backend/library-scan/lightweight-metadata-extractor.js";
import { EpubPolicyError } from "../formats/epub/errors.js";
import type { openTxt } from "../formats/txt/adapter.js";
import { ReaderError } from "../shared/errors.js";
import type {
  ReaderComputeArgs, ReaderComputeOperation, ReaderComputeResponse, ReaderComputeResult,
} from "./reader-compute-task.js";

const WORKER_TIMEOUT_MS = 60_000;
const INLINE_TXT_ADMISSION_BYTES = 128 * 1024;

function startReaderCompute(signal?: AbortSignal) {
  signal?.throwIfAborted();
  const child = utilityProcess.fork(join(__dirname, "reader-compute-task.js"), [], {
    serviceName: "Aetherbound 阅读计算",
    execArgv: ["--max-old-space-size=512"],
  });
  const spawned = new Promise<void>((resolve) => child.once("spawn", resolve));
  let failure: unknown = new ReaderError("INTERNAL_ERROR", "The publication worker exited.");
  let hasExited = false;
  let rejectRequest: ((reason: unknown) => void) | undefined;
  const exit = new Promise<void>((resolve) => {
    child.once("exit", () => {
      hasExited = true;
      rejectRequest?.(failure);
      resolve();
    });
  });
  const abort = () => {
    failure = signal?.reason ?? new ReaderError("CANCELLED", "Publication work cancelled.");
    child.kill();
  };
  signal?.addEventListener("abort", abort, { once: true });

  return {
    request<K extends ReaderComputeOperation>(kind: K, ...args: ReaderComputeArgs<K>) {
      if (hasExited) return Promise.reject(failure);
      return new Promise<ReaderComputeResult<K>>((resolve, reject) => {
        const timer = setTimeout(() => {
          failure = new ReaderError("READ_TIMEOUT", "The publication worker timed out.");
          child.kill();
        }, WORKER_TIMEOUT_MS);
        const cleanup = () => {
          clearTimeout(timer);
          child.removeListener("message", receive);
          rejectRequest = undefined;
        };
        const receive = (response: ReaderComputeResponse<K>) => {
          cleanup();
          if (signal?.aborted) reject(signal.reason);
          else if (response.ok) resolve(response.value);
          else if (response.kind === "epub") reject(new EpubPolicyError(response.code, response.message));
          else reject(new ReaderError(response.code, response.message));
        };
        rejectRequest = (error) => {
          cleanup();
          reject(error);
        };
        child.once("message", receive);
        void spawned.then(() => {
          if (!hasExited && !signal?.aborted) child.postMessage({ kind, args });
        });
      });
    },
    async close() {
      signal?.removeEventListener("abort", abort);
      if (!hasExited) child.kill();
      await exit;
    },
  };
}

async function runReaderCompute<K extends ReaderComputeOperation>(signal: AbortSignal | undefined, kind: K, ...args: ReaderComputeArgs<K>) {
  const utility = startReaderCompute(signal);
  try {
    return await utility.request(kind, ...args);
  } finally {
    await utility.close();
  }
}

export const runEpubPrepareTask: NonNullable<EpubPreparationRuntime["preparePublication"]> = (source, destination, bookId, revision, signal) =>
  runReaderCompute(signal, "preparePublication", source, destination, bookId, revision);

export const runPreparedPublicationInspectTask: EpubPreparationRuntime["inspectPublication"] = (path, bookId, revision, signal) =>
  runReaderCompute(signal, "inspectPublication", path, bookId, revision);

export const runTxtAdmissionTask: TxtAdmissionInspector = async (path, revision, encoding) => {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (stat.isFile() && stat.size <= INLINE_TXT_ADMISSION_BYTES) {
      const bytes = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new ReaderError("SOURCE_CHANGED", "TXT 源文件在导入期间发生变化。");
        offset += bytesRead;
      }
      return inspectTxtAdmissionBytes(bytes, path, encoding);
    }
  } finally {
    await file.close();
  }
  return runReaderCompute(undefined, "inspectTxt", path, revision, encoding);
};

export function runScanMetadataTask(input: Parameters<LightweightMetadataExtractor["extract"]>[0], signal?: AbortSignal) {
  return runReaderCompute(signal, "scanMetadata", input);
}

export const runTxtOpenTask: typeof openTxt = (...args) =>
  runReaderCompute(undefined, "openTxt", ...args);

export async function* runIndexExtractionTask(source: IndexSource, signal?: AbortSignal) {
  const utility = startReaderCompute(signal);
  try {
    await utility.request("startExtract", source);
    while (true) {
      signal?.throwIfAborted();
      const { units, done } = await utility.request("pull");
      yield* units;
      if (done) return;
    }
  } finally {
    await utility.close();
  }
}
