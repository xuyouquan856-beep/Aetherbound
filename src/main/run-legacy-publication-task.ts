import { join } from "node:path";
import { utilityProcess } from "electron";
import type { LegacyPublicationFormat } from "../shared/book-formats.js";
import { EpubPolicyError, type AdapterErrorCode } from "../formats/epub/errors.js";

export type LegacyPreparationTask = {
  sourcePath: string;
  destinationPath: string;
  format: LegacyPublicationFormat;
};
export type LegacyPreparationResult = { ok: true; fullContentHash: string } | { ok: false; code: AdapterErrorCode };

export function runLegacyPublicationTask(task: LegacyPreparationTask, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<{ fullContentHash: string }>((resolve, reject) => {
    const child = utilityProcess.fork(join(__dirname, "legacy-publication-task.js"), [], {
      serviceName: "Aetherbound 电子书转换",
      execArgv: ["--max-old-space-size=512"],
    });
    let result: LegacyPreparationResult | undefined;
    let expired = false;
    const timer = setTimeout(() => { expired = true; child.kill(); }, 45_000);
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    child.once("spawn", () => child.postMessage(task));
    child.once("message", (message: LegacyPreparationResult) => { result = message; child.kill(); });
    child.once("exit", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (result?.ok && !signal?.aborted && !expired) resolve(result);
      else reject(new EpubPolicyError(signal?.aborted ? "CANCELLED" : expired ? "ARCHIVE_LIMIT"
        : result?.ok === false ? result.code : "INVALID_PACKAGE", "Publication conversion failed"));
    });
  });
}
