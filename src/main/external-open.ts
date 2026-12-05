import { stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { publicError } from "../shared/errors.js";
import { ExternalOpenEventSchema, type ExternalOpenEvent } from "../shared/external-open.js";
import { RemoveReadingRecordSchema } from "../shared/reading-records.js";
import type { MixedImportFile } from "../backend/library/library-import-service.js";
import type { Services } from "./bootstrap/services.js";

type ExternalOpenTarget = ({ kind: "file" } & MixedImportFile) | { kind: "record"; id: string };
const queueLimit = 32;

export function parseExternalOpenArguments(argv: readonly unknown[]): ExternalOpenTarget[] {
  const results: ExternalOpenTarget[] = [];
  const seen = new Set<string>();
  for (const arg of argv) {
    if (results.length === queueLimit) break;
    if (typeof arg !== "string" || arg.length > 32767 || arg.includes("\0")) continue;
    const link = /^aetherbound:\/\/record\/([0-9a-f-]{36})$/i.exec(arg);
    if (link) {
      const id = link[1].toLowerCase();
      if (seen.has(id) || !RemoveReadingRecordSchema.safeParse({ id }).success) continue;
      seen.add(id);
      results.push({ kind: "record", id });
      continue;
    }
    if (!isAbsolute(arg) || /^[\\/]{2}[.?][\\/]/.test(arg)) continue;
    const extension = extname(arg).toLowerCase();
    if (extension !== ".txt" && extension !== ".epub") continue;
    if (seen.has(arg)) continue;
    seen.add(arg);
    results.push({ kind: "file", path: arg, format: extension === ".txt" ? "txt" : "epub" });
  }
  return results;
}

export async function openExternalTarget(
  target: ExternalOpenTarget,
  services: Pick<Services, "importer" | "records" | "library">,
): Promise<ExternalOpenEvent> {
  if (target.kind === "record") {
    const record = services.records.get(target.id);
    return record ? { kind: "record", record } : { kind: "error", code: "BOOK_NOT_FOUND" };
  }
  if (!await stat(target.path).then(facts => facts.isFile()).catch(() => false)) {
    return { kind: "error", code: "FILE_NOT_READABLE" };
  }
  const [result] = await services.importer.importMixedFiles([target]);
  if (!result) return { kind: "error", code: "INTERNAL_ERROR" };
  if (result.status === "imported" || result.status === "duplicate") {
    return { kind: "book", book: services.library.getBook(result.book.id) };
  }
  return { kind: "error", code: result.errorCode };
}

export class ExternalOpenQueue {
  private readonly pending: ExternalOpenTarget[] = [];
  private deliver?: (event: ExternalOpenEvent) => boolean;
  private completed?: ExternalOpenEvent;
  private processing?: Promise<void>;
  private stopped = false;

  constructor(private readonly open: (target: ExternalOpenTarget) => Promise<ExternalOpenEvent>) {}

  enqueue(targets: ExternalOpenTarget[]) {
    if (this.stopped) return;
    this.pending.push(...targets.slice(0, queueLimit - this.pending.length));
    this.schedule();
  }

  attach(deliver: (event: ExternalOpenEvent) => boolean) {
    this.deliver = deliver;
    this.schedule();
  }

  detach() { this.deliver = undefined; }

  async stop() {
    this.stopped = true;
    this.pending.length = 0;
    this.detach();
    await this.processing;
  }

  private schedule() {
    if (this.stopped || !this.deliver || this.processing) return;
    this.processing = this.drain().finally(() => {
      this.processing = undefined;
      if (this.completed || this.pending.length > 0) this.schedule();
    });
  }

  private async drain() {
    while (this.deliver) {
      if (!this.completed) {
        const target = this.pending.shift();
        if (!target) return;
        try {
          this.completed = ExternalOpenEventSchema.parse(await this.open(target));
        } catch (error) {
          this.completed = { kind: "error", code: publicError(error).code };
        }
        continue;
      }
      try {
        if (this.deliver(this.completed)) {
          this.completed = undefined;
          continue;
        }
      } catch { /* A closing renderer can lose its IPC channel between dispatch and send. */ }
      this.detach();
      return;
    }
  }
}
