import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { MaxSyncBytes, SyncError, syncPathComponents, type SyncProvider } from "./provider.js";

function missing(error: unknown) { return (error as NodeJS.ErrnoException).code === "ENOENT"; }

export class LocalFolderProvider implements SyncProvider {
  constructor(private readonly folder: string) {}

  private async path(path: string, createParents = false) {
    const parts = syncPathComponents(path);
    let current: string;
    try { current = await realpath(resolve(this.folder)); }
    catch (error) { if (missing(error)) throw new SyncError("missing-directory"); throw error; }
    if (!(await lstat(current)).isDirectory()) throw new SyncError("path-conflict");
    for (const [index, component] of parts.entries()) {
      current = join(current, component);
      const parent = index < parts.length - 1;
      let stat = await lstat(current).catch(error => { if (missing(error)) return null; throw error; });
      if (!stat && parent && createParents) {
        await mkdir(current, { recursive: true });
        stat = await lstat(current);
      }
      if (stat && (stat.isSymbolicLink() || (parent && !stat.isDirectory()))) throw new SyncError("path-conflict");
    }
    return current;
  }

  async testConnection(signal?: AbortSignal) {
    const probe = `.aetherbound-${randomUUID()}.probe`;
    await this.put(probe, new Uint8Array(), signal);
    await this.delete(probe);
  }

  async list(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const target = await this.path(path);
    const entries = await readdir(target, { withFileTypes: true }).catch(error => {
      if (missing(error)) return [];
      throw error;
    });
    return entries.filter(item => item.isDirectory() || item.isFile())
      .map(item => ({ name: item.name, directory: item.isDirectory() }));
  }

  async get(path: string, signal?: AbortSignal) {
    const info = await this.head(path, signal);
    if (!info) return null;
    if (info.size > MaxSyncBytes) throw new SyncError("invalid-data");
    return readFile(await this.path(path), { signal }).catch(error => { if (missing(error)) return null; throw error; });
  }

  async put(path: string, bytes: Uint8Array, signal?: AbortSignal) {
    if (!path) throw new SyncError("path-conflict");
    if (bytes.byteLength > MaxSyncBytes) throw new SyncError("invalid-data");
    const target = await this.path(path, true);
    const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, bytes, { flag: "wx", flush: true, signal });
      signal?.throwIfAborted();
      await rename(temporary, target);
    } finally {
      await unlink(temporary).catch(error => { if (!missing(error)) throw error; });
    }
  }

  async delete(path: string, signal?: AbortSignal) {
    if (!path) throw new SyncError("path-conflict");
    signal?.throwIfAborted();
    await unlink(await this.path(path)).catch(error => { if (!missing(error)) throw error; });
  }

  async head(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const info = await lstat(await this.path(path)).catch(error => { if (missing(error)) return null; throw error; });
    if (!info) return null;
    if (!info.isFile()) throw new SyncError("path-conflict");
    return { size: info.size, etag: `${info.ino}:${info.mtimeMs}:${info.size}` };
  }
}
