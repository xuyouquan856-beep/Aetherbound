import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { WebDavProvider } from "../../src/backend/sync/webdav-provider.js";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { migrate } from "../../src/backend/storage/database.js";
import { SyncCoordinator } from "../../src/backend/sync/sync-coordinator.js";
import type { SyncOperation } from "../../src/shared/sync.js";

it("uses Basic Auth, backs off once on 429, creates missing parents and lists contents", async () => {
  const folders = new Set(["/dav"]);
  const files = new Map<string, Buffer>();
  let limited = false;
  const server = createServer(async (request, response) => {
    const path = request.url!.replace(/\/$/, "");
    const parent = path.slice(0, path.lastIndexOf("/"));
    const send = (status: number, body?: string | Buffer) => { response.statusCode = status; response.end(body); };
    if (request.headers.authorization !== "Basic dTpw") return send(401);
    if (!limited) {
      limited = true;
      response.setHeader("Retry-After", "0");
      return send(429);
    }
    switch (request.method) {
      case "PROPFIND": {
        if (!folders.has(path)) return send(404);
        const children = [...files.keys(), ...folders].filter(item => item.slice(0, item.lastIndexOf("/")) === path);
        const paths = request.headers.depth === "1" ? [path, ...children] : [path];
        return send(207, `<D:multistatus xmlns:D="DAV:">${paths.map(item =>
          `<D:response><D:href>${item}</D:href><D:propstat><D:prop><D:resourcetype>${folders.has(item) ? "<D:collection/>" : ""}</D:resourcetype></D:prop></D:propstat></D:response>`
        ).join("")}</D:multistatus>`);
      }
      case "MKCOL":
        if (folders.has(path)) return send(405);
        if (!folders.has(parent)) return send(409);
        folders.add(path);
        return send(201);
      case "PUT": {
        if (!folders.has(parent)) return send(409);
        const chunks = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        files.set(path, Buffer.concat(chunks));
        return send(201);
      }
      case "GET": return send(files.has(path) ? 200 : 404, files.get(path));
      case "HEAD": {
        const file = files.get(path);
        if (!file) return send(404);
        response.setHeader("Content-Length", file.byteLength);
        return send(200);
      }
      default: return send(405);
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/dav/`;
    const provider = new WebDavProvider(url, "AetherboundSync", "u", "p", { minimumIntervalMs: 0 });
    await provider.testConnection();
    await provider.put("ops/test/2026-12.jsonl", Buffer.from("value"));
    expect(Buffer.from((await provider.get("ops/test/2026-12.jsonl"))!).toString()).toBe("value");
    expect((await provider.list("ops/test")).map(item => item.name)).toEqual(["2026-12.jsonl"]);
    const wrong = new WebDavProvider(url, "AetherboundSync", "u", "wrong", { minimumIntervalMs: 0 });
    await expect(wrong.testConnection()).rejects.toMatchObject({ code: "auth" });
    const databases = [new Database(":memory:"), new Database(":memory:")];
    try {
      const received: SyncOperation[][] = [[], []];
      const ids = [randomUUID(), randomUUID()];
      const devices = databases.map((db, i) => {
        migrate(db);
        return new SyncCoordinator(db, () => ({ provider, includeReading: true, includeFiles: false, name: `Device ${i}` }), {
          capture(deviceId) {
            const time = "2026-12-06T00:00:00.000Z";
            const id = ids[i]!;
            if (db.prepare("SELECT 1 FROM sync_entities WHERE entity_key=?").get(id)) return;
            const payload = JSON.stringify({ schemaVersion: 1, kind: "txt", deviceId, operationId: id, updatedAt: time, bookHash: null, value: null });
            db.prepare("INSERT INTO sync_outbox(operation_id,created_at,payload_json) VALUES (?,?,?)").run(id,time,payload);
            db.prepare("INSERT INTO sync_entities VALUES (?,?,NULL)").run(id,payload);
          },
          replay: operation => { received[i]!.push(operation); },
        });
      });
      await devices[0]!.run();
      await devices[1]!.run();
      await devices[0]!.run();
      await devices[1]!.run();
      expect(received.map(items => items.map(item => item.operationId))).toEqual([[ids[1]], [ids[0]]]);
    } finally { for (const db of databases) db.close(); }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
