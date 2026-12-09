import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { migrate, migrations } from "../../src/backend/storage/database.js";
import { getSyncDeviceId } from "../../src/backend/sync/state.js";
import { exportLibraryBackup } from "../../src/backend/storage/library-backup.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

it("upgrades v24 without modifying the library and allocates one persistent device ID", () => {
  const db = new Database(":memory:");
  try {
    migrate(db, migrations.filter(item => item.version <= 24));
    db.exec("INSERT INTO books VALUES ('b','txt','Existing',NULL,'now','now')");
    expect(migrate(db)).toBe(25);
    expect(db.prepare("SELECT title FROM books").pluck().get()).toBe("Existing");
    const id = getSyncDeviceId(db);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(getSyncDeviceId(db)).toBe(id);
    expect(db.prepare("SELECT count(*) FROM sync_outbox").pluck().get()).toBe(0);
    expect(db.prepare("SELECT count(*) FROM sync_cursors").pluck().get()).toBe(0);
  } finally {
    db.close();
  }
});

it("keeps the live identity but excludes replication state from a portable backup", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-backup-"));
  const db = new Database(":memory:");
  try {
    migrate(db);
    const deviceId = getSyncDeviceId(db);
    db.exec("INSERT INTO sync_outbox(operation_id,created_at,payload_json) VALUES ('pending','now','{}')");
    const target = join(root, "backup.db");
    exportLibraryBackup({ db }, target, {});
    const backup = new Database(target, { readonly: true });
    try {
      expect(backup.prepare("SELECT count(*) FROM sync_device").pluck().get()).toBe(0);
      expect(backup.prepare("SELECT count(*) FROM sync_outbox").pluck().get()).toBe(0);
      expect(getSyncDeviceId(db)).toBe(deviceId);
    } finally { backup.close(); }
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
