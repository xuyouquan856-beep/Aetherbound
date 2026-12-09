import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export function getSyncDeviceId(db: Database.Database): string {
  return db.transaction(() => {
    const existing = db.prepare("SELECT device_id FROM sync_device WHERE singleton=1").pluck().get() as string | undefined;
    if (existing) return existing;
    const id = randomUUID();
    db.prepare("INSERT INTO sync_device(singleton, device_id) VALUES (1, ?)").run(id);
    return id;
  }).immediate();
}

export function clearSyncReplicationState(db: Database.Database) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='sync_device'").get()) return;
  db.exec("DELETE FROM sync_device; DELETE FROM sync_outbox; DELETE FROM sync_cursors; DELETE FROM sync_entities; DELETE FROM sync_deferred_ops;");
}
