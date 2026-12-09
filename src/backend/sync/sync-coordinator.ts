import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type Database from "better-sqlite3";
import { SyncDeviceIdSchema, SyncManifestSchema, SyncMonthSchema, SyncOperationSchema, syncPaths, type SyncOperation } from "../../shared/sync.js";
import { SyncError, type SyncProvider } from "./provider.js";
import { getSyncDeviceId } from "./state.js";

const LogLimit = 16 * 1024 * 1024;
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function logText(value: Uint8Array | null): string {
  if (!value) return "";
  if (value.byteLength > LogLimit) throw new SyncError("invalid-data");
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if (text && !text.endsWith("\n")) throw new SyncError("invalid-data");
    return text;
  } catch { throw new SyncError("invalid-data"); }
}

function readOperation(line: string, deviceId: string, month: string) {
  try {
    const result = SyncOperationSchema.parse(JSON.parse(line));
    if (result.deviceId !== deviceId || result.updatedAt.slice(0, 7) !== month) throw new SyncError("invalid-data");
    return result;
  } catch { throw new SyncError("invalid-data"); }
}

export type SyncTarget = { provider: SyncProvider; name: string; includeReading: boolean; includeFiles: boolean };
export type SyncRunResult = { pushed: number; pulled: number };
type SyncDirection = "both" | "pull" | "push";
type Hooks = {
  capture(deviceId: string, includeReading: boolean): void;
  replay(operation: SyncOperation): void;
  reconcile?(target: SyncTarget, signal: AbortSignal, upload: boolean): Promise<void>;
};

export class SyncCoordinator {
  private flight?: Promise<SyncRunResult>;
  private controller?: AbortController;
  private scheduled?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(private readonly db: Database.Database, private readonly target: () => SyncTarget | null,
    private readonly hooks: Hooks, private readonly status: (result: SyncRunResult | Error | "running") => void = () => {}) {}

  schedule(milliseconds: number, direction: SyncDirection = "both") {
    if (this.stopped) return;
    clearTimeout(this.scheduled);
    this.scheduled = setTimeout(() => {
      this.scheduled = undefined;
      if (this.flight) {
        void this.flight.catch(() => undefined).then(() => {
          if (!this.scheduled) this.schedule(0, direction);
        });
      } else void this.run(direction).catch(() => undefined);
    }, milliseconds);
    this.scheduled.unref();
  }

  run(direction: SyncDirection = "both"): Promise<SyncRunResult> {
    if (this.flight) return this.flight;
    if (this.stopped && direction !== "push") return Promise.resolve({ pushed: 0, pulled: 0 });
    const target = this.target();
    if (!target) return Promise.resolve({ pushed: 0, pulled: 0 });
    clearTimeout(this.scheduled);
    const controller = new AbortController();
    this.controller = controller;
    const execution = Promise.resolve().then(() => {
      this.status("running");
      return this.exchange(target, controller.signal, direction);
    }).then(result => {
      this.status(result);
      return result;
    }, reason => {
      this.status(reason instanceof Error ? reason : new SyncError("network"));
      throw reason;
    }).finally(() => {
      this.flight = undefined;
      this.controller = undefined;
    });
    return this.flight = execution;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    clearTimeout(this.scheduled);
    this.stopped = true;
    const current = this.flight;
    let expired = false;
    const closing = (async () => {
      await current?.catch(() => undefined);
      if (!expired) await this.run("push");
    })().catch(() => undefined);
    const timeout = new AbortController();
    try {
      await Promise.race([closing, delay(3000, undefined, { signal: timeout.signal }).then(() => {
        expired = true;
        this.controller?.abort();
      })]);
    } finally { timeout.abort(); }
  }

  private async exchange(target: SyncTarget, signal: AbortSignal, direction: SyncDirection): Promise<SyncRunResult> {
    const { provider, name } = target;
    const deviceId = getSyncDeviceId(this.db);
    this.hooks.capture(deviceId, target.includeReading);
    const changeCount = () => this.db.prepare("SELECT total_changes()").pluck().get();
    if (target.includeReading) this.db.transaction(() => {
      const stored = this.db.prepare("SELECT payload_json FROM sync_deferred_ops").pluck().all() as string[];
      for (const payload of stored) this.hooks.replay(SyncOperationSchema.parse(JSON.parse(payload)));
      this.db.exec("DELETE FROM sync_deferred_ops");
    })();
    let observedChanges = changeCount();
    const captureConcurrentEdits = () => {
      if (changeCount() !== observedChanges) this.hooks.capture(deviceId, target.includeReading);
      observedChanges = changeCount();
    };
    const existingManifest = direction === "push" ? null : await provider.get(syncPaths.manifest, signal);
    const parsed = existingManifest ? this.parseManifest(existingManifest) : { schemaVersion: 1 as const, devices: [] };
    const devices = new Set(parsed.devices.map(device => device.deviceId));
    if (direction !== "push") {
      for (const entry of await provider.list("ops", signal)) {
        if (entry.directory && SyncDeviceIdSchema.safeParse(entry.name).success) devices.add(entry.name);
      }
    }
    devices.delete(deviceId);
    let pulled = 0;
    for (const author of [...devices].sort()) {
      const files = await provider.list(`ops/${author}`, signal);
      for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
        signal.throwIfAborted();
        const month = file.name.replace(/\.jsonl$/, "");
        if (file.directory || !file.name.endsWith(".jsonl") || !SyncMonthSchema.safeParse(month).success) continue;
        const path = syncPaths.log(author, month);
        const cursor = this.db.prepare("SELECT byte_count,etag FROM sync_cursors WHERE device_id=? AND log_month=?")
          .get(author, month) as { byte_count: number; etag: string | null } | undefined;
        const info = cursor && (file.size === undefined ? await provider.head(path, signal) : file);
        if (cursor && info && cursor.byte_count === info.size && cursor.etag && cursor.etag === info.etag) continue;
        const content = await provider.get(path, signal);
        signal.throwIfAborted();
        if (content !== null) {
          captureConcurrentEdits();
          pulled += this.replay(author, month, logText(content), content.byteLength, info?.etag ?? file.etag ?? null, target.includeReading);
          observedChanges = changeCount();
        }
      }
    }
    signal.throwIfAborted();
    captureConcurrentEdits();
    const pending = direction === "pull" ? [] : this.db.prepare("SELECT sequence, payload_json FROM sync_outbox ORDER BY sequence")
      .all() as { sequence: number; payload_json: string }[];
    const batches = new Map<string, Array<{ sequence: number; operation: SyncOperation }>>();
    for (const row of pending) {
      const operation = SyncOperationSchema.parse(JSON.parse(row.payload_json));
      if (!target.includeReading && isReading(operation)) continue;
      const month = operation.updatedAt.slice(0, 7);
      const batch = batches.get(month) ?? [];
      batch.push({ sequence: row.sequence, operation });
      batches.set(month, batch);
    }
    let pushed = 0;
    for (const [month, batch] of batches) {
      const path = syncPaths.log(deviceId, month);
      const previous = logText(await provider.get(path, signal));
      const found = new Set(previous.split("\n").filter(Boolean).map(line => readOperation(line, deviceId, month).operationId));
      const additions = batch.filter(row => !found.has(row.operation.operationId));
      if (additions.length) {
        const bytes = Buffer.from(previous + additions.map(row => JSON.stringify(row.operation)).join("\n") + "\n");
        if (bytes.byteLength > LogLimit) throw new SyncError("invalid-data");
        await provider.put(path, bytes, signal);
      }
      for (const { operation } of batch) {
        if (operation.kind === "book") await provider.put(syncPaths.book(operation.value.bookHash), json(operation.value), signal);
      }
      signal.throwIfAborted();
      this.db.transaction(() => {
        const acknowledge = this.db.prepare("DELETE FROM sync_outbox WHERE sequence=?");
        for (const row of batch) acknowledge.run(row.sequence);
      })();
      pushed += additions.length;
    }
    if (direction === "push") return { pushed, pulled };
    await this.hooks.reconcile?.(target, signal, direction === "both");
    signal.throwIfAborted();
    const latest = await provider.get(syncPaths.manifest, signal);
    const manifest = latest ? this.parseManifest(latest) : parsed;
    manifest.devices = manifest.devices.filter(device => device.deviceId !== deviceId);
    manifest.devices.push({ deviceId, name, lastSyncAt: new Date().toISOString() });
    manifest.devices.sort((a, b) => a.deviceId.localeCompare(b.deviceId));
    await provider.put(syncPaths.manifest, json(SyncManifestSchema.parse(manifest)), signal);
    return { pushed, pulled };
  }

  private parseManifest(bytes: Uint8Array) {
    try {
      if (bytes.byteLength > 512 * 1024) throw new Error("manifest limit");
      return SyncManifestSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    } catch { throw new SyncError("invalid-data"); }
  }

  private replay(deviceId: string, month: string, text: string, bytes: number, etag: string | null, includeReading: boolean) {
    const lines = text ? text.slice(0, -1).split("\n") : [];
    return this.db.transaction(() => {
      const cursor = this.db.prepare("SELECT line_count,prefix_hash FROM sync_cursors WHERE device_id=? AND log_month=?")
        .get(deviceId, month) as { line_count: number; prefix_hash: string } | undefined;
      const offset = cursor?.line_count ?? 0;
      if (cursor && (offset > lines.length || digest(lines.slice(0, offset).join("\n")) !== cursor.prefix_hash)) {
        throw new SyncError("path-conflict");
      }
      let consumed = offset;
      for (const line of lines.slice(offset)) {
        const operation = readOperation(line, deviceId, month);
        if (includeReading || !isReading(operation)) this.hooks.replay(operation);
        else this.db.prepare("INSERT OR IGNORE INTO sync_deferred_ops VALUES (?,?)").run(operation.operationId, line);
        consumed++;
      }
      this.db.prepare(`INSERT INTO sync_cursors VALUES (?,?,?,?,?,?) ON CONFLICT(device_id,log_month)
        DO UPDATE SET line_count=excluded.line_count,prefix_hash=excluded.prefix_hash,byte_count=excluded.byte_count,etag=excluded.etag`)
        .run(deviceId, month, consumed, digest(lines.slice(0, consumed).join("\n")), bytes, etag);
      return consumed - offset;
    })();
  }
}

export const isReading = (operation: SyncOperation) =>
  operation.kind === "progress" || operation.kind === "record" || operation.kind === "session";
