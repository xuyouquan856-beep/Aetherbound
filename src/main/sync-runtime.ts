import { app, safeStorage } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { OpenedDatabase } from "../backend/storage/database.js";
import type { LibraryImportService } from "../backend/library/library-import-service.js";
import { LocalFolderProvider } from "../backend/sync/local-folder-provider.js";
import { LibraryReplica } from "../backend/sync/library-replica.js";
import { MaxSyncBytes, SyncError } from "../backend/sync/provider.js";
import { clearSyncReplicationState } from "../backend/sync/state.js";
import { SyncCoordinator, type SyncTarget } from "../backend/sync/sync-coordinator.js";
import { WebDavProvider } from "../backend/sync/webdav-provider.js";
import { BookFormats } from "../shared/book-formats.js";
import { SyncConfigurationSchema, SyncOperationSchema, SyncTimestampSchema, syncPaths, type RemoteProgress, type SaveSyncConfiguration, type SyncStatus } from "../shared/sync.js";

const StoredConfiguration = z.object({
  config: SyncConfigurationSchema, encryptedPassword: z.string().max(16_384).optional(), destination: z.string().max(4096).optional(),
  lastSyncAt: SyncTimestampSchema.optional(),
}).strict();
const off = { config: { mode: "off", includeReading: true, includeFiles: false } } as const;
const messages = {
  auth: "服务器拒绝登录，请检查账号和应用密码。",
  "rate-limit": "服务器请求过于频繁，请稍后重试。",
  network: "无法连接同步位置，请检查网络或目录权限。",
  "missing-directory": "同步目录不存在或当前不可访问。",
  "path-conflict": "同步路径发生冲突，请检查目录或日志。",
  "invalid-data": "同步位置含有无效数据或不支持的协议版本。",
};
function errorMessage(error: unknown) {
  return error instanceof SyncError ? messages[error.code] : messages.network;
}
const contained = (parent: string, child: string) => {
  const difference = relative(parent, child);
  return !difference || (!isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`));
};
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export class SyncRuntime {
  readonly replica: LibraryReplica;
  private readonly coordinator: SyncCoordinator;
  private readonly path: string;
  private stored: z.infer<typeof StoredConfiguration> = off;
  private media: SyncTarget | null = null;
  private selectedFolder: string | null = null;
  private active = false;
  private readerPolling?: ReturnType<typeof setInterval>;
  private status: Pick<SyncStatus, "state" | "lastSyncAt" | "message"> = { state: "idle", lastSyncAt: null, message: "" };
  private progressListeners = new Set<(progress: RemoteProgress) => void>();
  private updateListeners = new Set<() => void>();

  constructor(private readonly library: OpenedDatabase, private readonly importer: LibraryImportService, private readonly onApplied: () => void) {
    this.path = join(library.dataRoot, "sync-config.json");
    try {
      this.stored = StoredConfiguration.parse(JSON.parse(readFileSync(this.path, "utf8")));
      this.media = this.buildTarget(this.stored);
      this.status.lastSyncAt = this.stored.lastSyncAt ?? null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.status = { ...this.status, state: "error", message: errorMessage(error) };
    }
    this.replica = new LibraryReplica(library.db, progress => {
      for (const listen of this.progressListeners) listen(progress);
    });
    this.coordinator = new SyncCoordinator(library.db, () => this.active ? null : this.media, {
      capture: (device, reading) => this.replica.capture(device, reading),
      replay: operation => this.replica.replay(operation),
      reconcile: (target, signal, upload) => this.reconcileFiles(target, signal, upload),
    }, result => {
      if (result === "running") this.status = { ...this.status, state: "running", message: "正在同步…" };
      else if (result instanceof Error) this.status = { ...this.status, state: "error", message: errorMessage(result) };
      else {
        this.status = { state: "success", lastSyncAt: new Date().toISOString(), message: `已同步 · 上传 ${result.pushed} · 接收 ${result.pulled}` };
        this.stored = { ...this.stored, lastSyncAt: this.status.lastSyncAt ?? undefined };
        try { this.persist(this.stored); } catch { /* Keep the completed synchronization result even if the timestamp cannot be saved. */ }
        this.onApplied();
        for (const listener of this.updateListeners) listener();
      }
    });
  }

  get(): SyncStatus {
    return { config: this.stored.config, hasPassword: Boolean(this.stored.encryptedPassword), ...this.status };
  }

  authorizeFolder(folder: string) {
    const absolute = resolve(folder);
    if (contained(this.library.dataRoot, absolute) || contained(absolute, this.library.dataRoot)) throw new SyncError("path-conflict");
    this.selectedFolder = absolute;
    return absolute;
  }

  save({ config, password }: SaveSyncConfiguration): SyncStatus {
    if (this.active || this.status.state === "running") return { ...this.get(), message: "同步运行中，请稍后保存。" };
    const previous = this.stored.config;
    try {
      if (config.mode === "local" && config.folder !== this.selectedFolder && (previous.mode !== "local" || config.folder !== previous.folder)) {
        throw new SyncError("path-conflict");
      }
      const destination = config.mode === "off" ? this.stored.destination : config.mode === "local"
        ? JSON.stringify(["local", config.folder.toLowerCase()])
        : JSON.stringify(["webdav", new URL(config.address).href.replace(/\/*$/, "/"), config.directory.replace(/^\/+|\/+$/g, ""), config.username]);
      const mayReuse = config.mode === "webdav" && destination === this.stored.destination;
      let encryptedPassword = mayReuse ? this.stored.encryptedPassword : undefined;
      if (config.mode === "webdav" && password !== undefined) {
        if (password && !safeStorage.isEncryptionAvailable()) return { ...this.get(), state: "error", message: "Windows 加密服务当前不可用，密码未保存。" };
        encryptedPassword = password ? safeStorage.encryptString(password).toString("base64") : undefined;
      }
      const destinationChanged = destination !== this.stored.destination;
      const next = StoredConfiguration.parse({ config, encryptedPassword, destination, lastSyncAt: destinationChanged ? undefined : this.stored.lastSyncAt });
      const media = this.media && config.mode !== "off" && !destinationChanged
        && encryptedPassword === this.stored.encryptedPassword
        ? { ...this.media, includeReading: config.includeReading, includeFiles: config.includeFiles }
        : this.buildTarget(next);
      this.persist(next);
      if (destinationChanged) this.library.db.transaction(() => clearSyncReplicationState(this.library.db))();
      this.stored = next;
      this.media = media;
      this.status = { lastSyncAt: next.lastSyncAt ?? null, state: "idle", message: "设置已保存。" };
      return this.get();
    } catch (error) {
      return { ...this.get(), state: "error", message: errorMessage(error) };
    }
  }

  private persist(next: z.infer<typeof StoredConfiguration>) {
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { flag: "wx", mode: 0o600, flush: true });
      renameSync(temporary, this.path);
    } finally {
      try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }

  private buildTarget(value: z.infer<typeof StoredConfiguration>): SyncTarget | null {
    const { config, encryptedPassword } = value;
    if (config.mode === "off") return null;
    const provider = config.mode === "local" ? new LocalFolderProvider(config.folder)
      : new WebDavProvider(config.address, config.directory, config.username,
        encryptedPassword ? safeStorage.decryptString(Buffer.from(encryptedPassword, "base64")) : "");
    return { provider, name: hostname().slice(0, 128) || app.name, includeReading: config.includeReading, includeFiles: config.includeFiles };
  }

  async test() {
    if (!this.media || this.active || this.status.state === "running") return this.get();
    this.active = true;
    try {
      await this.media.provider.testConnection(AbortSignal.timeout(15_000));
      this.status = { ...this.status, state: "success", message: "连接成功。" };
    } catch (error) {
      this.status = { ...this.status, state: "error", message: errorMessage(error) };
    } finally { this.active = false; }
    return this.get();
  }

  async syncNow() {
    if (!this.active) await this.coordinator.run().catch(() => undefined);
    return this.get();
  }

  schedule(ms: number, direction: "both" | "pull" = "both") { if (this.media) this.coordinator.schedule(ms, direction); }
  stop() {
    clearInterval(this.readerPolling);
    return this.coordinator.stop();
  }
  setActiveBook(bookId: string | null) {
    clearInterval(this.readerPolling);
    this.replica.activeBookId = bookId;
    if (bookId) {
      this.readerPolling = setInterval(() => this.schedule(0, "pull"), 60_000);
      this.readerPolling.unref();
    }
  }
  onProgress(listener: (progress: RemoteProgress) => void) {
    this.progressListeners.add(listener);
    return () => { this.progressListeners.delete(listener); };
  }
  onUpdated(listener: () => void) {
    this.updateListeners.add(listener);
    return () => { this.updateListeners.delete(listener); };
  }

  private async reconcileFiles(target: SyncTarget, signal: AbortSignal, upload: boolean) {
    if (!target.includeFiles) return;
    const known = new Set<string>();
    for (const source of this.replica.sources()) {
      const format = z.enum(BookFormats).safeParse(source.format);
      if (!format.success || known.has(source.bookHash)) continue;
      const path = syncPaths.file(source.bookHash, format.data);
      const info = await stat(source.path).catch(() => null);
      signal.throwIfAborted();
      if (!info?.isFile()) continue;
      known.add(source.bookHash);
      if (!upload || info.size > MaxSyncBytes || await target.provider.head(path, signal)) continue;
      const bytes = await readFile(source.path, { signal });
      if (sha256(bytes) === source.bookHash) await target.provider.put(path, bytes, signal);
    }
    const directory = join(this.library.dataRoot, "synced-books");
    const books = this.library.db.prepare("SELECT payload_json FROM sync_entities WHERE entity_key LIKE 'book:%'").pluck().all() as string[];
    for (const payload of books) {
      signal.throwIfAborted();
      const operation = SyncOperationSchema.parse(JSON.parse(payload));
      if (operation.kind !== "book" || known.has(operation.value.bookHash)) continue;
      const { format, bookHash } = operation.value;
      const remotePath = syncPaths.file(bookHash, format);
      const bytes = await target.provider.get(remotePath, signal);
      signal.throwIfAborted();
      if (!bytes) continue;
      if (sha256(bytes) !== bookHash) throw new SyncError("invalid-data");
      await mkdir(directory, { recursive: true });
      const path = join(directory, `${bookHash}.${format}`);
      const existing = await readFile(path, { signal }).catch(error => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      });
      if (existing && sha256(existing) !== bookHash) throw new SyncError("path-conflict");
      if (!existing) {
        const temporary = `${path}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, bytes, { flag: "wx", flush: true, signal });
          signal.throwIfAborted();
          await rename(temporary, path);
        } finally {
          await unlink(temporary).catch(error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; });
        }
      }
      signal.throwIfAborted();
      const [result] = await this.importer.importMixedFiles([{ path, format }]);
      signal.throwIfAborted();
      if (result?.status !== "imported" && result?.status !== "duplicate") throw new SyncError("invalid-data");
      known.add(bookHash);
    }
    this.replica.applyPending(target.includeReading);
  }
}
