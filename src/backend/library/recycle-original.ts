import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { z } from "zod";
import type Database from "better-sqlite3";
import { fullContentHash } from "./fingerprint.js";
import type { SourceRecord } from "../storage/book-repository.js";

const sourceSchema = z.object({
  id: z.string(), bookId: z.string(), sourcePath: z.string().refine(isAbsolute),
  sourceRevision: z.string(), fullContentHash: z.string().regex(/^[0-9a-f]{64}$/),
  fileSize: z.number().int().nonnegative(), quickFingerprint: z.string(), modifiedAt: z.string(),
}).strict();
type Entry = { operation: string; source: z.infer<typeof sourceSchema>; committed?: boolean };
const LedgerPrefix = "originalRecycle:";

function holdingPath(entry: Entry) {
  return join(dirname(entry.source.sourcePath), `.aetherbound-recycle-${entry.operation}`);
}

function stagedPath(entry: Entry) {
  return join(holdingPath(entry), basename(entry.source.sourcePath));
}

async function exists(path: string) {
  return lstat(path).then(() => true, error => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
}

async function matchesOriginal(path: string, source: Entry["source"]) {
  const facts = await lstat(path);
  return facts.isFile() && facts.size === source.fileSize && await fullContentHash(path) === source.fullContentHash;
}

async function copyWithoutReplacing(from: string, to: string) {
  await link(from, to).catch(async error => {
    if (!["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EINVAL", "EXDEV"].includes(error.code)) throw error;
    await copyFile(from, to, constants.COPYFILE_EXCL);
  });
}

type Relink = (source: SourceRecord, path: string) => Promise<void>;
export type RecycleRecovery = { path: string; unresolved: boolean };

export class OriginalRecycleJournal {
  private readonly pending = new Map<string, Entry>();
  private readonly active = new Set<string>();
  private readonly directory: string;
  recoveryUnavailable = false;

  constructor(profile: string, private readonly db?: Database.Database) {
    this.directory = join(profile, "recycle-recovery");
  }

  holdingFor(source: SourceRecord) {
    if (this.recoveryUnavailable) return this.directory;
    const pending = this.pending.get(source.id);
    return pending?.source.sourcePath === source.sourcePath && pending.source.sourceRevision === source.sourceRevision
      ? stagedPath(pending) : undefined;
  }

  async begin(source: SourceRecord): Promise<Entry | null> {
    if (this.recoveryUnavailable || this.pending.has(source.id) || this.active.has(source.id)) return null;
    const entry = { operation: randomUUID(), source: sourceSchema.parse(source) };
    this.active.add(source.id);
    try {
      this.db?.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)")
        .run(LedgerPrefix + entry.operation, JSON.stringify(entry), new Date().toISOString());
      this.pending.set(source.id, entry);
      await mkdir(this.directory, { recursive: true });
      const file = await open(this.journalPath(entry), "wx");
      try {
        await file.writeFile(JSON.stringify(entry.source));
        await file.sync();
      } finally { await file.close(); }
      this.pending.set(source.id, entry);
      return entry;
    } finally {
      this.active.delete(source.id);
    }
  }

  private journalPath(entry: Entry) {
    return join(this.directory, `${entry.operation}.json`);
  }

  async finish(entry: Entry) {
    await rmdir(holdingPath(entry)).catch(() => undefined);
    await unlink(this.journalPath(entry)).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    this.db?.prepare("DELETE FROM settings WHERE key=?").run(LedgerPrefix + entry.operation);
    this.pending.delete(entry.source.id);
  }

  /** Called in the same SQLite transaction as removal of the verified source. */
  commit(entry: Entry) {
    this.db?.prepare("UPDATE settings SET value_json=? WHERE key=?")
      .run(JSON.stringify({ ...entry, committed: true }), LedgerPrefix + entry.operation);
  }

  async recover(entry: Entry, relink: Relink): Promise<RecycleRecovery | null> {
    const original = entry.source.sourcePath;
    const staged = stagedPath(entry);
    const alternate = join(dirname(original), `Aetherbound-recovered-${entry.operation.slice(0, 12)}${extname(original)}`);
    try {
      if (!await exists(staged) && (entry.committed || (this.db
        && !this.db.prepare("SELECT 1 FROM books WHERE id=?").get(entry.source.bookId)))) {
        await this.finish(entry);
        return null;
      }
      if (!await exists(staged)) {
        if (await matchesOriginal(original, entry.source).catch(() => false)) {
          await this.finish(entry);
          return null;
        }
        if (await matchesOriginal(alternate, entry.source).catch(() => false)) {
          await relink(entry.source, alternate);
          await this.finish(entry);
          return { path: alternate, unresolved: false };
        }
        // The process may have exited after handing the file to the OS.
        return { path: original, unresolved: true };
      }
      const holding = await lstat(holdingPath(entry));
      if (!holding.isDirectory() || holding.isSymbolicLink() || !await matchesOriginal(staged, entry.source)) {
        return { path: staged, unresolved: true };
      }

      let destination = original;
      try {
        await copyWithoutReplacing(staged, original);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        destination = alternate;
        if (!await matchesOriginal(original, entry.source).catch(() => false)) {
          if (!await matchesOriginal(destination, entry.source).catch(() => false)) await copyWithoutReplacing(staged, destination);
        } else {
          destination = original;
        }
      }
      await relink(entry.source, destination);
      await unlink(staged);
      await this.finish(entry);
      return destination === original ? null : { path: destination, unresolved: false };
    } catch {
      return { path: staged, unresolved: true };
    }
  }

  async recoverPending(relink: Relink, markUnavailable: (source: SourceRecord) => void) {
    this.recoveryUnavailable = false;
    const ledger = new Map<string, Entry>();
    const recovered: RecycleRecovery[] = [];
    for (const row of this.db?.prepare("SELECT key,value_json FROM settings WHERE key GLOB ?")
      .all(LedgerPrefix + "*") as { key: string; value_json: string }[] ?? []) {
      try {
        const value = JSON.parse(row.value_json);
        const operation = row.key.slice(LedgerPrefix.length);
        if (!/^[0-9a-f-]{36}$/.test(operation)) throw new Error("Invalid recovery identity");
        ledger.set(operation, { operation, source: sourceSchema.parse(value.source), committed: value.committed === true });
      } catch {
        this.recoveryUnavailable = true;
        recovered.push({ path: this.directory, unresolved: true });
      }
    }
    const names = await readdir(this.directory).catch(error => {
      if (error.code === "ENOENT") return [];
      this.recoveryUnavailable = true;
      recovered.push({ path: this.directory, unresolved: true });
      return [];
    });
    const operations = new Set([...names, ...Array.from(ledger.keys(), key => `${key}.json`)]);
    for (const name of operations) {
      const operation = name.match(/^([0-9a-f-]{36})\.json$/)?.[1];
      if (!operation) continue;
      try {
        const entry = ledger.get(operation) ?? { operation, source: sourceSchema.parse(JSON.parse(await readFile(join(this.directory, name), "utf8"))) };
        const { source } = entry;
        this.pending.set(source.id, entry);
        const result = await this.recover(entry, relink);
        if (result) {
          if (result.unresolved) markUnavailable(source);
          recovered.push(result);
        }
      } catch {
        this.recoveryUnavailable = true;
        recovered.push({ path: join(this.directory, name), unresolved: true });
      }
    }
    return recovered;
  }
}

export async function recycleVerifiedOriginal(
  source: SourceRecord,
  journal: OriginalRecycleJournal,
  current: () => boolean,
  trash: (path: string) => Promise<void>,
  relink: Relink,
): Promise<{ recycled: true; entry: Entry } | { recycled: false; recovery?: RecycleRecovery }> {
  const verifiedSource = sourceSchema.safeParse(source);
  if (!verifiedSource.success) return { recycled: false };
  const original = source.sourcePath;
  const before = await lstat(original);
  if (!before.isFile() || !await matchesOriginal(original, verifiedSource.data) || !current()) return { recycled: false };
  const entry = await journal.begin(source);
  if (!entry) return { recycled: false };
  const staged = stagedPath(entry);
  let moved = false;
  try {
    await mkdir(holdingPath(entry));
    if (!current()) return { recycled: false };
    await rename(original, staged);
    moved = true;
    const after = await lstat(staged);
    if (after.dev === before.dev && after.ino === before.ino && await matchesOriginal(staged, entry.source) && current()) {
      await trash(staged);
      return { recycled: true as const, entry };
    }
  } catch {
    // The caller reports failure and the journal protects the staged copy.
  } finally {
    if (!moved) await journal.finish(entry).catch(() => undefined);
  }
  const recovery = await journal.recover(entry, relink);
  return { recycled: false, ...(recovery && { recovery }) };
}
