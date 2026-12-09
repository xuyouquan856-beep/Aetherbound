import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { DefaultReadingAppearance, ReadingLocationSchema, type ReadingLocationV1 } from "../../shared/contracts.js";
import { SyncOperationSchema, type SyncOperation } from "../../shared/sync.js";
import { ReadingRecordsService } from "../records/reading-records-service.js";
import { normalizeCollectionName } from "../library/custom-collection-service.js";
import { compareSyncVersions, mergeProgress, mergeRecord, portableAppearance } from "./merge.js";
import { isReading } from "./sync-coordinator.js";

type Draft<T = SyncOperation> = T extends SyncOperation ? Omit<T, "schemaVersion" | "operationId" | "deviceId" | "updatedAt"> : never;
type EntityRow = { entity_key: string; payload_json: string; local_projection_json: string | null };
type Source = { bookId: string; bookHash: string; revision: string; path: string; format: string };
type ProgressRow = { book_id: string; locator_json: string; updated_at: string };
type SettingsRow = { key: string; value_json: string; updated_at: string };
const sourceSql = `SELECT s.book_id AS bookId,s.full_content_hash AS bookHash,s.source_revision AS revision,
  s.source_path AS path,b.format FROM book_sources s JOIN books b ON b.id=s.book_id
  WHERE s.full_content_hash_algorithm='sha256' AND length(s.full_content_hash)=64`;
const formatTime = (value?: string) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : new Date().toISOString();

export function syncEntityKey(operation: Draft) {
  switch (operation.kind) {
    case "book": return `book:${operation.value.bookHash}`;
    case "progress": return `progress:${operation.bookHash}`;
    case "record": case "session": return `${operation.kind}:${operation.id}`;
    case "appearance": return "appearance";
    case "presets": return "presets";
    case "txt": return `txt:${operation.bookHash ?? ""}`;
  }
}

function projection(operation: SyncOperation): string {
  const { schemaVersion, operationId, deviceId, updatedAt, ...draft } = operation;
  return JSON.stringify(draft);
}

function anchored(location: ReadingLocationV1 | null | undefined, revision: string) {
  return location ? { ...location, sourceRevision: revision } : null;
}

export class LibraryReplica {
  activeBookId: string | null = null;
  private readonly records: ReadingRecordsService;

  constructor(private readonly db: Database.Database,
    private readonly onAhead: (value: { bookId: string; location: ReadingLocationV1 }) => void = () => {}) {
    this.records = new ReadingRecordsService(db);
  }

  sources(): Source[] {
    return this.db.prepare(`${sourceSql} ORDER BY s.verified_at DESC,s.id`).all() as Source[];
  }

  private findSource(hash: string | null) {
    return hash ? this.db.prepare(`${sourceSql} AND s.full_content_hash=? ORDER BY s.verified_at DESC,s.id LIMIT 1`).get(hash) as Source | undefined : undefined;
  }

  private save(key: string, operation: SyncOperation, value: string | null) {
    this.db.prepare(`INSERT INTO sync_entities VALUES (?,?,?) ON CONFLICT(entity_key)
      DO UPDATE SET payload_json=excluded.payload_json,local_projection_json=excluded.local_projection_json`)
      .run(key, JSON.stringify(operation), value);
  }

  applyPending(includeReading: boolean) {
    const pending = this.db.prepare("SELECT * FROM sync_entities WHERE local_projection_json IS NULL").all() as EntityRow[];
    for (const row of pending) {
      const operation = SyncOperationSchema.parse(JSON.parse(row.payload_json));
      if ((!includeReading && isReading(operation)) || !this.apply(operation)) continue;
      this.save(row.entity_key, operation, projection(operation));
    }
  }

  capture(deviceId: string, includeReading: boolean) {
    this.db.transaction(() => {
      this.applyPending(includeReading);
      const previous = new Map((this.db.prepare("SELECT * FROM sync_entities").all() as EntityRow[])
        .map(row => [row.entity_key, row]));
      const seen = new Set<string>();
      const enqueue = (draft: Draft, date?: string) => {
        const key = syncEntityKey(draft);
        if (seen.has(key)) return;
        seen.add(key);
        const last = previous.get(key);
        const parsed = SyncOperationSchema.safeParse({
          ...draft, schemaVersion: 1, deviceId, operationId: randomUUID(), updatedAt: formatTime(date),
        });
        if (!parsed.success) return;
        const operation = parsed.data;
        const value = projection(operation);
        if (value === last?.local_projection_json || last?.local_projection_json === null) return;
        this.save(key, operation, value);
        this.db.prepare("INSERT INTO sync_outbox(operation_id,created_at,payload_json) VALUES (?,?,?)")
          .run(operation.operationId, operation.updatedAt, JSON.stringify(operation));
      };
      const sources = new Map<string, Source>();
      for (const source of this.sources()) if (!sources.has(source.bookId)) sources.set(source.bookId, source);
      for (const [bookId, source] of sources) {
        const book = this.db.prepare(`SELECT b.title,b.author,b.updated_at,s.name AS series,
          o.keep_title,o.keep_author,COALESCE(t.tags_json,'[]') AS tags,
          EXISTS(SELECT 1 FROM completed_books c WHERE c.book_id=b.id) AS finished,
          EXISTS(SELECT 1 FROM reading_progress p WHERE p.book_id=b.id) AS reading
          FROM books b LEFT JOIN book_tags t ON t.book_id=b.id
          LEFT JOIN book_primary_series bs ON bs.book_id=b.id LEFT JOIN series s ON s.id=bs.series_id
          LEFT JOIN book_metadata_overrides o ON o.book_id=b.id WHERE b.id=?`).get(bookId) as {
          title: string; author: string | null; updated_at: string; series: string | null;
          keep_title: number | null; keep_author: number | null; tags: string; finished: number; reading: number;
        };
        const collections = this.db.prepare(`SELECT c.name FROM collection_books m JOIN collections c ON c.id=m.collection_id
          WHERE m.book_id=? ORDER BY c.normalized_name`).pluck().all(bookId) as string[];
        const { bookHash, format } = source;
        const bookValue = {
          schemaVersion: 1 as const, bookHash, format: format as Extract<Draft, {kind:"book"}>["value"]["format"],
          title: book.title, author: book.author, series: book.series, tags: JSON.parse(book.tags), collections,
          readingState: book.finished ? "finished" as const : book.reading ? "reading" as const : "unread" as const,
          overrides: book.keep_title || book.keep_author ? {
            keepTitle: Boolean(book.keep_title), keepAuthor: Boolean(book.keep_author),
          } : null,
        };
        enqueue({ kind: "book", value: bookValue }, previous.has(`book:${bookHash}`) ? undefined : book.updated_at);
      }
      if (includeReading) {
        for (const progress of this.db.prepare("SELECT book_id,locator_json,updated_at FROM reading_progress").all() as ProgressRow[]) {
          const source = sources.get(progress.book_id);
          const location = ReadingLocationSchema.safeParse(JSON.parse(progress.locator_json));
          if (source && location.success && location.data.sourceRevision === source.revision) {
            enqueue({ kind: "progress", bookHash: source.bookHash, location: { ...location.data, sourceRevision: source.bookHash } }, progress.updated_at);
          }
        }
        for (const { bookId, ...record } of this.records.list()) {
          const source = bookId ? sources.get(bookId) : undefined;
          if (bookId && !source) { seen.add(`record:${record.id}`); continue; }
          if (source && record.location && record.location.sourceRevision !== source.revision) {
            seen.add(`record:${record.id}`);
            continue;
          }
          const bookHash = source?.bookHash ?? null;
          const value = { ...record, location: anchored(record.location, bookHash ?? "detached"),
            endLocation: anchored(record.endLocation, bookHash ?? "detached") };
          enqueue({ kind: "record", bookHash, id: record.id, deletedAt: null, value }, record.updatedAt);
        }
        for (const session of this.db.prepare(`SELECT id,book_id,state,source_revision,started_at,ended_at
          FROM reading_sessions WHERE state IN ('closed','recovered','abandoned') AND ended_at IS NOT NULL`).all() as Array<{
          id: string; book_id: string; state: "closed" | "recovered" | "abandoned"; source_revision: string; started_at: string; ended_at: string;
        }>) {
          const source = sources.get(session.book_id);
          if (source?.revision === session.source_revision) enqueue({
            kind: "session", bookHash: source.bookHash, id: session.id, startedAt: formatTime(session.started_at),
            endedAt: formatTime(session.ended_at), state: session.state,
          }, session.ended_at);
        }
      }
      for (const setting of this.db.prepare(`SELECT * FROM settings
        WHERE key IN ('readingAppearance','readingPresets','txtPreferences') OR key LIKE 'txtPreferences:%'`).all() as SettingsRow[]) {
        const value = JSON.parse(setting.value_json);
        if (setting.key === "readingAppearance") {
          enqueue({ kind: "appearance", value: portableAppearance(value) as Extract<Draft,{kind:"appearance"}>["value"] }, setting.updated_at);
        } else if (setting.key === "readingPresets") {
          if (!Array.isArray(value)) continue;
          const presets = value.map(preset => ({
            name: preset.name,
            appearance: portableAppearance(preset.appearance ?? {}),
          })) as Extract<Draft,{kind:"presets"}>["value"];
          enqueue({ kind: "presets", value: presets }, setting.updated_at);
        } else {
          const id = setting.key.split(":")[1];
          const bookHash = id ? sources.get(id)?.bookHash : null;
          if (bookHash !== undefined) enqueue({ kind: "txt", bookHash, value }, setting.updated_at);
        }
      }
      for (const [key, last] of previous) {
        if (seen.has(key) || last.local_projection_json === null) continue;
        const operation = SyncOperationSchema.parse(JSON.parse(last.payload_json));
        if (operation.kind === "record" && includeReading && !operation.deletedAt) {
          enqueue({ kind: "record", id: operation.id, bookHash: operation.bookHash, value: null, deletedAt: new Date().toISOString() });
        } else if (operation.kind === "txt" && operation.value !== null && (!operation.bookHash || this.findSource(operation.bookHash))) {
          enqueue({ kind: "txt", bookHash: operation.bookHash, value: null });
        }
      }
    })();
  }

  replay(operation: SyncOperation) {
    const key = syncEntityKey(operation);
    const row = this.db.prepare("SELECT payload_json FROM sync_entities WHERE entity_key=?").get(key) as EntityRow | undefined;
    const previous = row && SyncOperationSchema.parse(JSON.parse(row.payload_json));
    if (previous) {
      if (operation.kind === "session") return;
      if (operation.kind === "record" && previous.kind === "record") {
        if (mergeRecord(previous, operation) !== operation) return;
      } else if (compareSyncVersions(operation, previous) <= 0) return;
    }
    const applied = this.apply(operation);
    this.save(key, operation, applied ? projection(operation) : null);
  }

  private apply(operation: SyncOperation) {
    if (operation.kind === "appearance") {
      const current = this.db.prepare("SELECT value_json FROM settings WHERE key='readingAppearance'").pluck().get() as string | undefined;
      this.writeSetting("readingAppearance", { ...DefaultReadingAppearance, ...JSON.parse(current ?? "{}"), ...operation.value }, operation.updatedAt);
      return true;
    }
    if (operation.kind === "presets") {
      const saved = this.db.prepare("SELECT value_json FROM settings WHERE key='readingPresets'").pluck().get() as string | undefined;
      const local = new Map<string, object>((JSON.parse(saved ?? "[]") as { name: string; appearance: object }[])
        .map(item => [item.name, item.appearance]));
      this.writeSetting("readingPresets", operation.value.map(item => ({
        name: item.name, appearance: { ...local.get(item.name), ...item.appearance },
      })), operation.updatedAt);
      return true;
    }
    const hash = operation.kind === "book" ? operation.value.bookHash : operation.bookHash;
    const source = this.findSource(hash);
    if (operation.kind === "record" && operation.deletedAt) {
      this.db.prepare("DELETE FROM reading_records WHERE id=?").run(operation.id);
      return true;
    }
    if (hash && !source) return false;
    if (operation.kind === "txt") {
      const key = source ? `txtPreferences:${source.bookId}` : "txtPreferences";
      if (operation.value === null) this.db.prepare("DELETE FROM settings WHERE key=?").run(key);
      else this.writeSetting(key, operation.value, operation.updatedAt);
      return true;
    }
    if (operation.kind === "record") {
      const value = operation.value!;
      const location = anchored(value.location, source?.revision ?? "detached");
      const locationKey = location ? JSON.stringify({ format: location.format, sourceRevision: location.sourceRevision, primary: location.primary }) : null;
      const pinned = value.kind === "quote" && value.pinned && !this.db.prepare("SELECT 1 FROM reading_records WHERE kind='quote' AND pinned=1 AND id<>?").get(value.id);
      const columns = [
        "id","kind","book_id","book_title","author","text","excerpt","source_url","note","color","tags_json","location_json",
        "location_key","end_location_json","enabled","pinned","created_at","updated_at",
      ];
      const fields = [
        value.id,value.kind,source?.bookId ?? null,value.bookTitle,value.author,value.text,value.excerpt,value.sourceUrl,
        value.note,value.color,JSON.stringify(value.tags ?? []),location ? JSON.stringify(location) : null,locationKey,
        value.endLocation ? JSON.stringify(anchored(value.endLocation, source?.revision ?? "detached")) : null,
        Number(value.enabled),Number(pinned),value.createdAt,value.updatedAt,
      ];
      try {
        this.db.prepare(`INSERT INTO reading_records(${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})
          ON CONFLICT(id) DO UPDATE SET ${columns.slice(1).map(column => `${column}=excluded.${column}`).join(",")}`).run(...fields);
      } catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_CONSTRAINT_UNIQUE") throw error;
        return false;
      }
      return true;
    }
    if (!source) return false;
    if (operation.kind === "progress") {
      if (operation.location.format !== (source.format === "txt" ? "txt" : "epub")) return false;
      const location = { ...operation.location, sourceRevision: source.revision };
      const prior = this.db.prepare("SELECT locator_json,updated_at FROM reading_progress WHERE book_id=?")
        .get(source.bookId) as ProgressRow | undefined;
      const before = prior && { deviceId: "", updatedAt: formatTime(prior.updated_at), location: ReadingLocationSchema.parse(JSON.parse(prior.locator_json)) };
      const merged = mergeProgress(before, { ...operation, location }, this.activeBookId === source.bookId);
      if (merged.value === before) return true;
      this.db.prepare(`INSERT INTO reading_progress VALUES (?,1,?,?,?) ON CONFLICT(book_id)
        DO UPDATE SET locator_json=excluded.locator_json,source_revision=excluded.source_revision,updated_at=excluded.updated_at`)
        .run(source.bookId, JSON.stringify(location), source.revision, operation.updatedAt);
      if (merged.notify) queueMicrotask(() => this.onAhead({ bookId: source.bookId, location }));
      return true;
    }
    if (operation.kind === "session") {
      this.db.prepare(`INSERT OR IGNORE INTO reading_sessions(id,book_id,source_revision,state,started_at,last_heartbeat_at,ended_at)
        VALUES (?,?,?,?,?,?,?)`).run(operation.id,source.bookId,source.revision,operation.state,operation.startedAt,operation.endedAt,operation.endedAt);
      return true;
    }
    this.applyBook(source.bookId, operation);
    return true;
  }

  private writeSetting(key: string, value: unknown, at: string) {
    this.db.prepare(`INSERT INTO settings VALUES (?,?,?) ON CONFLICT(key)
      DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`).run(key, JSON.stringify(value), at);
  }

  private applyBook(id: string, operation: Extract<SyncOperation,{kind:"book"}>) {
    const { value, updatedAt } = operation;
    this.db.prepare("UPDATE books SET title=?,author=?,updated_at=? WHERE id=?").run(value.title,value.author,updatedAt,id);
    this.db.prepare("INSERT OR REPLACE INTO book_metadata_overrides VALUES (?,?,?)")
      .run(id,Number(value.overrides?.keepTitle ?? false),Number(value.overrides?.keepAuthor ?? false));
    this.db.prepare("INSERT OR REPLACE INTO book_tags VALUES (?,?)").run(id,JSON.stringify(value.tags));
    if (value.readingState === "finished") this.db.prepare("INSERT OR IGNORE INTO completed_books VALUES (?)").run(id);
    else this.db.prepare("DELETE FROM completed_books WHERE book_id=?").run(id);
    if (value.readingState === "unread") this.db.prepare("DELETE FROM reading_progress WHERE book_id=? AND updated_at<?").run(id,updatedAt);
    if (value.series) {
      const normalized = normalizeCollectionName(value.series);
      let series = this.db.prepare("SELECT id FROM series WHERE normalized_name=? ORDER BY id LIMIT 1").pluck().get(normalized) as string | undefined;
      if (!series) {
        series = randomUUID();
        this.db.prepare("INSERT INTO series VALUES (?,?,?,NULL,'manual',1,?,?)").run(series,value.series,normalized,updatedAt,updatedAt);
      }
      this.db.prepare("INSERT OR REPLACE INTO book_primary_series VALUES (?,?)").run(id,series);
      this.db.prepare("INSERT OR IGNORE INTO series_books VALUES (?,?,NULL,NULL,1,'manual',1)").run(series,id);
    } else this.db.prepare("DELETE FROM book_primary_series WHERE book_id=?").run(id);
    const wanted = new Set(value.collections.map(normalizeCollectionName));
    const existing = this.db.prepare(`SELECT c.id,c.normalized_name FROM collection_books m
      JOIN collections c ON c.id=m.collection_id WHERE m.book_id=?`).all(id) as { id: string; normalized_name: string }[];
    for (const collection of existing) {
      if (!wanted.has(collection.normalized_name)) this.db.prepare("DELETE FROM collection_books WHERE collection_id=? AND book_id=?").run(collection.id,id);
    }
    for (const name of value.collections) {
      const normalized = normalizeCollectionName(name);
      this.db.prepare("INSERT OR IGNORE INTO collections VALUES (?,?,?,?,?)").run(randomUUID(),name,normalized,updatedAt,updatedAt);
      const collection = this.db.prepare("SELECT id FROM collections WHERE normalized_name=?").pluck().get(normalized) as string;
      this.db.prepare(`INSERT OR IGNORE INTO collection_books
        SELECT ?,?,COALESCE(MAX(position)+1,0),? FROM collection_books WHERE collection_id=?`).run(collection,id,updatedAt,collection);
    }
  }
}
