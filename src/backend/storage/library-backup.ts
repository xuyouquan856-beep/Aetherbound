import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { constants, copyFileSync, existsSync, linkSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { ReaderError } from "../../shared/errors.js";
import { LibraryImportFormatSchema, OpaqueBookIdSchema } from "../../shared/contracts.js";
import { migrate, migrations, type OpenedDatabase } from "./database.js";
import { clearSyncReplicationState } from "../sync/state.js";

const RestoreFile = "reader.pending-restore.db";
const RollbackPreferences = "backupRollbackLocalPreferences";

export function librarySnapshotPath(root: string, name: string) {
  const descriptive = join(root, "backups", name);
  // SQLite's Windows VFS also needs room for the rollback journal suffix.
  return process.platform === "win32" && descriptive.length + "-journal".length >= 260
    ? join(root, `${randomBytes(3).toString("hex")}.db`) : descriptive;
}

export class RestoreAttemptError extends Error {
  constructor(readonly candidatePath: string, cause: unknown) {
    super("Could not apply the library backup.", { cause });
  }
}

function publishExclusive(from: string, to: string) {
  try { linkSync(from, to); }
  catch (error) {
    if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EINVAL", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    copyFileSync(from, to, constants.COPYFILE_EXCL);
  }
}

function snapshotPreferences(db: Database.Database, key: string, json: string) {
  db.prepare(`INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
    .run(key, json, new Date().toISOString());
}

export function writeDatabaseSnapshot(db: Database.Database, target: string, prepare?: (copy: Database.Database) => void) {
  // Keep writable SQLite files no longer than reader.db, including -journal.
  const temporary = join(dirname(target), `${randomBytes(3).toString("hex")}.db`);
  if (temporary === target || existsSync(temporary)) throw new Error("Snapshot staging path is occupied; retry the operation.");
  let created = false;
  try {
    db.prepare("VACUUM INTO ?").run(temporary);
    created = true;
    const copy = new Database(temporary, { readonly: !prepare, fileMustExist: true });
    try {
      prepare?.(copy);
      if (copy.pragma("quick_check", { simple: true }) !== "ok") {
        throw new ReaderError("DATABASE_ERROR", "书库备份未通过完整性检查。");
      }
    } finally {
      copy.close();
    }
    // A hard link publishes the completed snapshot without replacing any existing file.
    publishExclusive(temporary, target);
  } finally {
    if (created) rmSync(temporary, { force: true });
  }
}

export function exportLibraryBackup(opened: Pick<OpenedDatabase, "db">, target: string, localPreferences: Record<string, string>) {
  writeDatabaseSnapshot(opened.db, target, copy => {
    clearSyncReplicationState(copy);
    // The database snapshot already includes global and per-book TXT preferences
    // from settings, reading records, and custom book metadata including cover blobs.
    // Renderer-local preferences are the only extra input.
    snapshotPreferences(copy, "restoredLocalPreferences", JSON.stringify(localPreferences));
  });
}

export function stageLibraryRestore(opened: OpenedDatabase, source: string, preferences: Record<string, string>) {
  stageLibraryRestoreInProfile(opened.dataRoot, opened.schemaVersion, source, preferences);
}

function assertBackupSchemaRevision(candidate: Database.Database, schemaVersion: number) {
  const version = candidate.prepare("SELECT max(version) AS version FROM schema_migrations").pluck().get();
  if (!Number.isInteger(version) || Number(version) < 1 || Number(version) > schemaVersion) {
    throw new ReaderError("DATABASE_ERROR", "备份的书库版本与当前应用不兼容。");
  }
  const revision = Number(version);
  assertCompatibleSchema(candidate, db => migrate(db, migrations.filter(item => item.version <= revision)));
  return revision;
}

export function stageLibraryRestoreInProfile(root: string, schemaVersion: number, source: string, preferences?: Record<string, string>) {
  const candidate = new Database(source, { readonly: true, fileMustExist: true });
  try {
    writeDatabaseSnapshot(candidate, join(root, RestoreFile), copy => {
      const revision = assertBackupSchemaRevision(copy, schemaVersion);
      assertPublicationIdentities(copy, revision >= 13);
      clearSyncReplicationState(copy);
      copy.prepare("DELETE FROM settings WHERE key=?").run(RollbackPreferences);
      if (preferences) snapshotPreferences(copy, RollbackPreferences, JSON.stringify(preferences));
    });
  } finally {
    candidate.close();
  }
}

export function applyLibraryRestore(root: string, migrateCandidate: (db: Database.Database) => number) {
  const pending = join(root, RestoreFile);
  if (!existsSync(pending)) return;
  // Claim a restore before validating it. A crash or rejection preserves the
  // candidate for recovery and cannot replay it automatically on another launch.
  const candidatePath = join(root, `${randomBytes(3).toString("hex")}.db`);
  publishExclusive(pending, candidatePath);
  rmSync(pending);
  try {
    applyRestoreCandidate(root, candidatePath, migrateCandidate);
  } catch (error) {
    throw new RestoreAttemptError(candidatePath, error);
  }
}

function applyRestoreCandidate(root: string, candidatePath: string, migrateCandidate: (db: Database.Database) => number) {
  const livePath = join(root, "reader.db");
  const backups = join(root, "backups");
  mkdirSync(backups, { recursive: true });
  const candidate = new Database(candidatePath, { fileMustExist: true });
  let rollbackPreferences: unknown;
  try {
    assertBackupSchemaRevision(candidate, migrations.at(-1)!.version);
    candidate.pragma("foreign_keys = ON");
    migrateCandidate(candidate);
    assertCompatibleSchema(candidate, migrateCandidate);
    assertPublicationIdentities(candidate, true);
    if (candidate.pragma("quick_check", { simple: true }) !== "ok" || candidate.prepare("PRAGMA foreign_key_check").get()) {
      throw new Error("The restore snapshot is inconsistent.");
    }
    const publicationRoot = join(root, "publications");
    const ready = candidate.prepare("SELECT book_id, source_revision FROM book_preparation_jobs WHERE state='ready'").all() as { book_id: string; source_revision: string }[];
    const requeue = candidate.prepare("UPDATE book_preparation_jobs SET state='queued',started_at=NULL,completed_at=NULL,error_code=NULL WHERE book_id=?");
    candidate.transaction(() => {
      rollbackPreferences = candidate.prepare("SELECT value_json FROM settings WHERE key=?").pluck().get(RollbackPreferences);
      candidate.prepare("DELETE FROM settings WHERE key=?").run(RollbackPreferences);
      for (const job of ready) {
        const cache = resolve(publicationRoot, job.book_id, job.source_revision, "book.epub");
        if (!cache.startsWith(publicationRoot + sep) || !existsSync(cache)) requeue.run(job.book_id);
      }
    })();
    candidate.pragma("journal_mode = DELETE");
  } finally {
    candidate.close();
  }
  if (existsSync(livePath)) {
    const live = new Database(livePath, { fileMustExist: true });
    try {
      const rollback = librarySnapshotPath(root, `reader-before-restore-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.db`);
      writeDatabaseSnapshot(live, rollback, copy => {
        if (typeof rollbackPreferences === "string") snapshotPreferences(copy, "restoredLocalPreferences", rollbackPreferences);
      });
      if (live.pragma("journal_mode = DELETE", { simple: true }) !== "delete") {
        throw new Error("Could not close the live database journal before restoring.");
      }
    } finally {
      live.close();
    }
  }
  renameSync(candidatePath, livePath);
}

function assertPublicationIdentities(db: Database.Database, hasJobs: boolean) {
  for (const format of db.prepare("SELECT DISTINCT format FROM books").pluck().iterate()) {
    if (!LibraryImportFormatSchema.safeParse(format).success) {
      throw new ReaderError("DATABASE_ERROR", "备份含有无效的书籍格式。");
    }
  }
  const queries = [
    "SELECT id AS identity FROM books",
    "SELECT source_revision AS identity FROM book_sources",
  ];
  if (hasJobs) queries.push("SELECT source_revision AS identity FROM book_preparation_jobs");
  for (const query of queries) {
    for (const identity of db.prepare(query).pluck().iterate()) {
      if (!OpaqueBookIdSchema.safeParse(identity).success) {
        throw new ReaderError("DATABASE_ERROR", "备份含有无效的书籍标识或源文件版本。");
      }
    }
  }
}

function assertCompatibleSchema(candidate: Database.Database, migrateExpected: (db: Database.Database) => number) {
  const expected = new Database(":memory:");
  try {
    migrateExpected(expected);
    const schema = (db: Database.Database) => db.prepare(
      "SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type,name",
    ).all() as { type: string; name: string; sql: string }[];
    const current = schema(candidate);
    const required = schema(expected);
    if (current.length !== required.length || required.some((entry, index) =>
      entry.type !== current[index]?.type || entry.name !== current[index]?.name || entry.sql !== current[index]?.sql)) {
      throw new ReaderError("DATABASE_ERROR", "备份的表结构、索引或触发器与该版本不一致。");
    }
  } finally {
    expected.close();
  }
}
