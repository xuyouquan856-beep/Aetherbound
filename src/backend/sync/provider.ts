export type SyncErrorCode = "auth" | "rate-limit" | "network" | "missing-directory" | "path-conflict" | "invalid-data";

export class SyncError extends Error {
  constructor(readonly code: SyncErrorCode) {
    super(code);
    this.name = "SyncError";
  }
}

export type SyncEntry = { name: string; directory: boolean; size?: number; etag?: string };
export type SyncHead = { size: number | null; etag: string | null };
export const MaxSyncBytes = 128 * 1024 * 1024;

export interface SyncProvider {
  testConnection(signal?: AbortSignal): Promise<void>;
  list(path: string, signal?: AbortSignal): Promise<SyncEntry[]>;
  get(path: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  put(path: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void>;
  delete(path: string, signal?: AbortSignal): Promise<void>;
  head(path: string, signal?: AbortSignal): Promise<SyncHead | null>;
}

export function syncPathComponents(path: string): string[] {
  if (!path) return [];
  const parts = path.split("/");
  if (path.length > 2048 || parts.some(part => !part || part === "." || part === ".."
    || /[\\:\x00-\x1f<>|?*"]/.test(part) || /[. ]$/.test(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new SyncError("path-conflict");
  }
  return parts;
}
