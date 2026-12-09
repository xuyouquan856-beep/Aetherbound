import { setTimeout as delay } from "node:timers/promises";
import { MaxSyncBytes, SyncError, syncPathComponents, type SyncEntry, type SyncProvider } from "./provider.js";

const properties = '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getetag/></D:prop></D:propfind>';
const xmlEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (_, entity: string) => {
    if (entity[0] !== "#") return xmlEntities[entity] ?? "";
    const code = entity[1] === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (code > 0x10ffff) throw new SyncError("invalid-data");
    return String.fromCodePoint(code);
  });
}

async function readBounded(response: Response, limit: number) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > limit) throw new SyncError("invalid-data");
      chunks.push(next.value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function fail(status: number): never {
  if (status === 401 || status === 403) throw new SyncError("auth");
  if (status === 429) throw new SyncError("rate-limit");
  if (status === 404) throw new SyncError("missing-directory");
  if ([405, 409, 412, 423].includes(status)) throw new SyncError("path-conflict");
  throw new SyncError("network");
}

export class WebDavProvider implements SyncProvider {
  private readonly base: URL;
  private readonly subfolder: string[];
  private readonly authorization: string;
  private readonly requestTimes: number[] = [];
  private readonly minimumInterval: number;
  private nextRequest = 0;

  constructor(address: string, subfolder: string, username: string, password: string, options?: { minimumIntervalMs?: number }) {
    try { this.base = new URL(address); } catch { throw new SyncError("path-conflict"); }
    if (!["http:", "https:"].includes(this.base.protocol) || this.base.username || this.base.password
      || this.base.search || this.base.hash || username.includes(":")) throw new SyncError("path-conflict");
    this.base.pathname = this.base.pathname.replace(/\/{2,}/g, "/").replace(/\/*$/, "/");
    this.subfolder = syncPathComponents(subfolder.replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/"));
    this.authorization = username || password ? `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` : "";
    this.minimumInterval = options?.minimumIntervalMs ?? 80;
  }

  private url(parts: string[], directory = false) {
    const relative = parts.map(encodeURIComponent).join("/");
    return new URL(relative && directory ? `${relative}/` : relative, this.base);
  }

  private async request(method: string, url: URL, init: RequestInit = {}, signal?: AbortSignal) {
    const deadline = AbortSignal.timeout(15_000);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = Date.now();
      const slot = Math.max(this.nextRequest, now);
      this.nextRequest = slot + this.minimumInterval;
      if (slot > now) await delay(slot - now, undefined, { signal: requestSignal });
      while (this.requestTimes[0] !== undefined && this.requestTimes[0] <= Date.now() - 30 * 60_000) this.requestTimes.shift();
      if (this.requestTimes.length >= 600) throw new SyncError("rate-limit");
      this.requestTimes.push(Date.now());
      const headers = new Headers(init.headers);
      if (this.authorization) headers.set("Authorization", this.authorization);
      let response: Response;
      try {
        response = await fetch(url, { ...init, method, headers, signal: requestSignal, redirect: "manual" });
      } catch {
        if (signal?.aborted) signal.throwIfAborted();
        throw new SyncError("network");
      }
      if (response.status !== 429 || attempt === 2) return response;
      const retry = response.headers.get("Retry-After");
      const wait = retry === null ? 450 * 2 ** attempt : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      await response.body?.cancel();
      if (wait > 8000) throw new SyncError("rate-limit");
      await delay(Number.isFinite(wait) ? Math.max(100, wait) : 450, undefined, { signal: requestSignal });
    }
    throw new SyncError("rate-limit");
  }

  private propfind(parts: string[], depth: 0 | 1, signal?: AbortSignal) {
    return this.request("PROPFIND", this.url(parts, true), {
      headers: { Depth: String(depth), "Content-Type": "application/xml; charset=utf-8" }, body: properties,
    }, signal);
  }

  private async createParents(parts: string[], signal?: AbortSignal) {
    for (let end = 1; end <= parts.length; end++) {
      const current = parts.slice(0, end);
      const response = await this.request("MKCOL", this.url(current, true), {}, signal);
      await response.body?.cancel();
      if (response.ok) continue;
      if (response.status !== 405) fail(response.status);
      const existing = await this.propfind(current, 0, signal);
      if (!existing.ok) { await existing.body?.cancel(); fail(existing.status); }
      if (!/<(?:[\w.-]+:)?collection(?:\s|\/|>)/i.test((await readBounded(existing, 256 * 1024)).toString())) {
        throw new SyncError("path-conflict");
      }
    }
  }

  async testConnection(signal?: AbortSignal) {
    const response = await this.propfind([], 0, signal);
    await response.body?.cancel();
    if (!response.ok) fail(response.status);
    const target = await this.propfind(this.subfolder, 0, signal);
    await target.body?.cancel();
    if (target.status === 404 || target.status === 409) await this.createParents(this.subfolder, signal);
    else if (!target.ok) fail(target.status);
  }

  async list(path: string, signal?: AbortSignal): Promise<SyncEntry[]> {
    const parts = [...this.subfolder, ...syncPathComponents(path)];
    const parent = this.url(parts, true);
    const response = await this.propfind(parts, 1, signal);
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) return [];
      fail(response.status);
    }
    const xml = (await readBounded(response, 4 * 1024 * 1024)).toString("utf8");
    if (/<!(?:DOCTYPE|ENTITY)/i.test(xml) || !/<(?:[\w.-]+:)?multistatus(?:\s|>)/i.test(xml)) throw new SyncError("invalid-data");
    const entries = new Map<string, SyncEntry>();
    const expectedParent = decodeURIComponent(parent.pathname);
    for (const [, fragment] of xml.matchAll(/<(?:[\w.-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?response\s*>/gi)) {
      const href = fragment?.match(/<(?:[\w.-]+:)?href(?:\s[^>]*)?>([^<]+)<\/(?:[\w.-]+:)?href\s*>/i)?.[1];
      if (!href) continue;
      try {
        const item = new URL(decodeXml(href.trim()), parent);
        const target = decodeURIComponent(item.pathname);
        if (item.origin !== parent.origin || !target.startsWith(expectedParent)) continue;
        const name = target.slice(expectedParent.length).replace(/\/$/, "");
        if (syncPathComponents(name).length !== 1) continue;
        const directory = /<(?:[\w.-]+:)?collection(?:\s|\/|>)/i.test(fragment!) || target.endsWith("/");
        const length = fragment?.match(/<(?:[\w.-]+:)?getcontentlength>(\d+)</i)?.[1];
        const etag = fragment?.match(/<(?:[\w.-]+:)?getetag>([^<]+)</i)?.[1];
        entries.set(name, { name, directory, ...(length ? { size: Number(length) } : {}), ...(etag ? { etag: decodeXml(etag) } : {}) });
      } catch { /* Ignore paths outside the collection or with unsupported names. */ }
    }
    return [...entries.values()];
  }

  async get(path: string, signal?: AbortSignal) {
    const response = await this.request("GET", this.url([...this.subfolder, ...syncPathComponents(path)]), {}, signal);
    if (response.ok) return readBounded(response, MaxSyncBytes);
    await response.body?.cancel();
    if (response.status === 404) return null;
    fail(response.status);
  }

  async put(path: string, bytes: Uint8Array, signal?: AbortSignal) {
    if (!path) throw new SyncError("path-conflict");
    if (bytes.byteLength > MaxSyncBytes) throw new SyncError("invalid-data");
    const parts = [...this.subfolder, ...syncPathComponents(path)];
    const send = () => this.request("PUT", this.url(parts), {
      headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from(bytes),
    }, signal);
    let response = await send();
    if (response.status === 404 || response.status === 409) {
      await response.body?.cancel();
      await this.createParents(parts.slice(0, -1), signal);
      response = await send();
    }
    await response.body?.cancel();
    if (!response.ok) fail(response.status);
  }

  async delete(path: string, signal?: AbortSignal) {
    if (!path) throw new SyncError("path-conflict");
    const response = await this.request("DELETE", this.url([...this.subfolder, ...syncPathComponents(path)]), {}, signal);
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) fail(response.status);
  }

  async head(path: string, signal?: AbortSignal) {
    const response = await this.request("HEAD", this.url([...this.subfolder, ...syncPathComponents(path)]), {}, signal);
    if (response.status === 404) return null;
    if (!response.ok) fail(response.status);
    const length = response.headers.get("content-length");
    return { size: length !== null && /^\d+$/.test(length) ? Number(length) : null, etag: response.headers.get("etag") };
  }
}
