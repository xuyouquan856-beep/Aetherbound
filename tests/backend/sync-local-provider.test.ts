import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { LocalFolderProvider } from "../../src/backend/sync/local-folder-provider.js";
import Database from "better-sqlite3";
import { migrate } from "../../src/backend/storage/database.js";
import { LibraryReplica } from "../../src/backend/sync/library-replica.js";
import { SyncCoordinator } from "../../src/backend/sync/sync-coordinator.js";

it("exchanges progress and record tombstones between separate SQLite libraries", async () => {
  const root = await mkdtemp(join(tmpdir(), "aether-sync-devices-"));
  const a = new Database(":memory:");
  const b = new Database(":memory:");
  const time = "2026-12-06T00:00:00.000Z";
  const hash = "a".repeat(64);
  const target = { provider: new LocalFolderProvider(root), name: "Test", includeReading: true, includeFiles: false };
  const setup = (db: Database.Database, id: string) => {
    migrate(db);
    db.prepare("INSERT INTO books VALUES (?,'txt','Test',NULL,?,?)").run(id,time,time);
    db.prepare(`INSERT INTO book_sources(id,book_id,source_path,quick_fingerprint_version,quick_fingerprint,
      full_content_hash_algorithm,full_content_hash,file_size,modified_at,source_revision,availability_status,verified_at)
      VALUES (?,?,?,1,'quick','sha256',?,10,?,?,'available',?)`).run(id,id,id,hash,time,id,time);
    const replica = new LibraryReplica(db);
    return new SyncCoordinator(db, () => target, {
      capture: (device, reading) => replica.capture(device, reading),
      replay: operation => replica.replay(operation),
    });
  };
  try {
    const first = setup(a,"device-a-local");
    const second = setup(b,"device-b-local");
    a.prepare("INSERT INTO reading_progress VALUES ('device-a-local',1,?,'device-a-local',?)").run(JSON.stringify({
      locatorVersion: 1, format: "txt", sourceRevision: "device-a-local",
      primary: { kind: "txt", chapterId: "ch", characterOffset: 10 },
      progression: { resource: .5, total: .5 }, text: { exact: "", prefix: "", suffix: "" },
    }), time);
    const recordId = "00000000-0000-4000-8000-000000000001";
    a.prepare(`INSERT INTO reading_records(id,kind,book_id,book_title,text,note,color,enabled,pinned,created_at,updated_at)
      VALUES (?,'quote','device-a-local','Test','Excerpt','','cyan',1,0,?,?)`).run(recordId,time,time);
    await first.run();
    await second.run();
    expect(b.prepare("SELECT source_revision FROM reading_progress").pluck().get()).toBe("device-b-local");
    expect(b.prepare("SELECT text FROM reading_records").pluck().get()).toBe("Excerpt");
    b.prepare("DELETE FROM reading_records WHERE id=?").run(recordId);
    await second.run();
    await first.run();
    expect(a.prepare("SELECT count(*) FROM reading_records").pluck().get()).toBe(0);
    expect((await first.run()).pulled).toBe(0);
  } finally {
    a.close(); b.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("atomically replaces files and rejects paths outside the selected folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "aether-sync-"));
  try {
    const provider = new LocalFolderProvider(root);
    await provider.testConnection();
    await provider.put("ops/device/month.jsonl", Buffer.from("first"));
    await provider.put("ops/device/month.jsonl", Buffer.from("second"));
    expect(Buffer.from((await provider.get("ops/device/month.jsonl"))!).toString()).toBe("second");
    expect(await readdir(join(root, "ops", "device"))).toEqual(["month.jsonl"]);
    await expect(provider.put("../outside", Buffer.from("bad"))).rejects.toMatchObject({ code: "path-conflict" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
