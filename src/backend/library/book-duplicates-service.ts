import { statSync, type BigIntStats } from "node:fs";
import { stat } from "node:fs/promises";
import type Database from "better-sqlite3";
import type { BookFormat } from "../../shared/book-formats.js";
import { ReadingLocationSchema } from "../../shared/contracts.js";
import { ReaderError } from "../../shared/errors.js";
import { TagsSchema } from "../../shared/tags.js";
import { openTxt } from "../../formats/txt/adapter.js";
import { asyncPool } from "../library-scan/async-pool.js";
import { BookRepository } from "../storage/book-repository.js";
import { SettingsRepository } from "../storage/settings-repository.js";
import { fullContentHash, quickFingerprint } from "./fingerprint.js";
import { LibrarySearchService } from "./search-service.js";

type Source = {
  id: string;
  book_id: string;
  format: BookFormat;
  source_path: string;
  source_revision: string;
  file_size: number;
  modified_at: string;
  quick_fingerprint_version: number;
  quick_fingerprint: string;
  full_content_hash_algorithm: string | null;
  full_content_hash: string | null;
  availability_status: "available" | "unavailable";
};

type VerifiedSource = Source & { hash: string; facts: BigIntStats };
type TxtLayout = Awaited<ReturnType<typeof openTxt>>;
type RewriteLocation = (json: string | null) => string | null;
type ProgressRow = {
  book_id: string;
  locator_version: number;
  locator_json: string;
  source_revision: string;
  updated_at: string;
};

const currentSources = `
  SELECT s.id,s.book_id,b.format,s.source_path,s.source_revision,s.file_size,s.modified_at,
    s.quick_fingerprint_version,s.quick_fingerprint,s.full_content_hash_algorithm,s.full_content_hash,s.availability_status
  FROM books b
  JOIN book_sources s ON s.id = (
    SELECT id FROM book_sources WHERE book_id=b.id ORDER BY verified_at DESC,id ASC LIMIT 1
  )
`;

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size
    && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function changedSource() {
  return new ReaderError("SOURCE_CHANGED", "源文件已变化，请刷新重复书目后重试。");
}

function unavailableSource() {
  return new ReaderError("SOURCE_UNAVAILABLE", "至少一本书的源文件不可用，无法合并。");
}

function fileFacts(path: string) {
  return stat(path, { bigint: true }).catch(() => { throw unavailableSource(); });
}

async function verifySource(source: Source): Promise<VerifiedSource> {
  if (source.availability_status !== "available") throw unavailableSource();
  const before = await fileFacts(source.source_path);
  if (!before.isFile()) throw unavailableSource();
  const quick = await quickFingerprint(source.source_path).catch(() => { throw unavailableSource(); });
  if (!quick.isFile || quick.version !== source.quick_fingerprint_version || quick.fingerprint !== source.quick_fingerprint
    || quick.fileSize !== source.file_size || quick.modifiedAt !== source.modified_at) throw changedSource();
  const hash = await fullContentHash(source.source_path).catch(() => { throw unavailableSource(); });
  const after = await fileFacts(source.source_path);
  if (!sameFile(before, after)
    || (source.full_content_hash_algorithm === "sha256" && source.full_content_hash && source.full_content_hash !== hash)) {
    throw changedSource();
  }
  return { ...source, hash, facts: after };
}

function locationParser(json: string) {
  try {
    const location = ReadingLocationSchema.safeParse(JSON.parse(json));
    return location.success ? location.data : undefined;
  } catch {
    return undefined;
  }
}

function rewriteLocation(source: Source, keeper: Source, keeperLayout?: TxtLayout, sourceLayout?: TxtLayout): RewriteLocation {
  const chapterIds = new Map<string, string>();
  if (keeperLayout && sourceLayout && keeperLayout.text === sourceLayout.text) {
    const keeperByRange = new Map(keeperLayout.chapters.map(chapter => [`${chapter.startOffset}:${chapter.endOffset}`, chapter.id]));
    for (const chapter of sourceLayout.chapters) {
      const target = keeperByRange.get(`${chapter.startOffset}:${chapter.endOffset}`);
      if (target) chapterIds.set(chapter.id, target);
    }
  }
  return (json) => {
    const location = json && locationParser(json);
    if (!location || location.sourceRevision !== source.source_revision) return json;
    if (location.format === "epub" && source.format !== "txt") {
      return JSON.stringify({ ...location, sourceRevision: keeper.source_revision });
    }
    if (location.format === "txt") {
      const chapterId = chapterIds.get(location.primary.chapterId);
      if (chapterId) {
        const { characterOffset } = location.primary;
        return JSON.stringify({
          ...location,
          sourceRevision: keeper.source_revision,
          primary: { kind: "txt", chapterId, characterOffset },
        });
      }
    }
    return json;
  };
}

export class BookDuplicatesService {
  constructor(
    private readonly db: Database.Database,
    private readonly runtime: { openTxt?: typeof openTxt } = {},
  ) {}

  async list(): Promise<{ bookIds: string[] }[]> {
    const sources = this.db.prepare(`${currentSources}
      WHERE s.availability_status='available' ORDER BY b.created_at,b.id`).all() as Source[];
    const quickKey = (source: Source) => JSON.stringify([
      source.format, source.file_size, source.quick_fingerprint_version, source.quick_fingerprint,
    ]);
    const hashKey = (source: Source, hash: string) => JSON.stringify([source.format, hash]);
    const counts = new Map<string, number>();
    const keys = (source: Source) => [
      quickKey(source),
      ...(source.full_content_hash_algorithm === "sha256" && source.full_content_hash
        ? [hashKey(source, source.full_content_hash)] : []),
    ];
    for (const source of sources) {
      for (const key of keys(source)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const candidates = sources.filter(source => keys(source).some(key => counts.get(key)! > 1));
    const verified = await asyncPool(candidates, 4, source => verifySource(source).catch(() => null));
    const groups = new Map<string, { bookIds: string[] }>();
    for (const source of verified) {
      if (!source) continue;
      const key = hashKey(source, source.hash);
      const group = groups.get(key) ?? { bookIds: [] };
      group.bookIds.push(source.book_id);
      groups.set(key, group);
    }
    return [...groups.values()].filter(group => group.bookIds.length > 1);
  }

  async merge(input: { keepBookId: string; duplicateBookIds: string[] }): Promise<{ merged: number }> {
    const duplicateIds = [...new Set(input.duplicateBookIds)].sort();
    if (!duplicateIds.length || duplicateIds.includes(input.keepBookId)) {
      throw new ReaderError("INVALID_REQUEST", "请选择要保留的书目和至少一本副本。");
    }
    const getSource = this.db.prepare(`${currentSources} WHERE b.id=?`);
    const sourceFor = (bookId: string) => getSource.get(bookId) as Source | undefined;
    const sources = [input.keepBookId, ...duplicateIds].map(bookId => {
      const source = sourceFor(bookId);
      if (!source) throw new ReaderError("BOOK_NOT_FOUND", "至少一本书已移出书库，请刷新后重试。");
      return source;
    });
    const [keeper, ...duplicates] = await asyncPool(sources, 4, verifySource);
    if (duplicates.some(source => source.format !== keeper.format || source.hash !== keeper.hash)) {
      throw new ReaderError("INVALID_REQUEST", "只能合并内容完全相同且格式一致的书目。");
    }

    const settings = new SettingsRepository(this.db);
    const txtSettings = (source: Source) => ({
      encoding: settings.getTxtEncoding(source.source_revision),
      rule: (settings.getTxtPreferences(source.book_id) ?? settings.getTxtPreferences())?.rule,
    });
    const readLayout = async (source: Source) => {
      const { encoding, rule } = txtSettings(source);
      return (this.runtime.openTxt ?? openTxt)(source.source_path, source.source_revision, encoding, rule)
        .catch(() => undefined);
    };
    const settingsSnapshot = keeper.format === "txt" ? JSON.stringify(sources.map(txtSettings)) : undefined;
    const rewrites = new Map<string, RewriteLocation>();
    const keeperLayout = keeper.format === "txt" ? await readLayout(keeper) : undefined;
    for (const source of duplicates) {
      const layout = keeperLayout ? await readLayout(source) : undefined;
      rewrites.set(source.book_id, rewriteLocation(source, keeper, keeperLayout, layout));
    }

    return this.db.transaction(() => {
      if (settingsSnapshot !== undefined && settingsSnapshot !== JSON.stringify(sources.map(txtSettings))) throw changedSource();
      for (const [index, source] of sources.entries()) {
        if (JSON.stringify(sourceFor(source.book_id)) !== JSON.stringify(source)) throw changedSource();
        try {
          const current = statSync(source.source_path, { bigint: true });
          const verified = index === 0 ? keeper : duplicates[index - 1];
          if (!sameFile(verified.facts, current)) throw changedSource();
        } catch (error) {
          if (error instanceof ReaderError) throw error;
          throw unavailableSource();
        }
      }
      this.db.prepare(`UPDATE book_sources SET full_content_hash_algorithm='sha256', full_content_hash=? WHERE id=?`)
        .run(keeper.hash, keeper.id);
      this.mergeProgress(keeper, duplicateIds, rewrites);
      this.mergeTags(keeper.book_id, duplicateIds);
      for (const source of duplicates) this.mergeBook(keeper.book_id, source.book_id, rewrites.get(source.book_id)!);
      new LibrarySearchService(this.db).indexBook(keeper.book_id);
      return { merged: duplicates.length };
    }).immediate();
  }

  private mergeProgress(keeper: Source, duplicateIds: string[], rewrites: Map<string, RewriteLocation>) {
    const keepId = keeper.book_id;
    const read = this.db.prepare("SELECT * FROM reading_progress WHERE book_id=?");
    if (read.get(keepId)) return;
    const progress = duplicateIds.map(id => read.get(id) as ProgressRow | undefined)
      .filter((row): row is ProgressRow => Boolean(row && locationParser(row.locator_json)));
    progress.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const candidates = progress.map(row => {
      const json = rewrites.get(row.book_id)!(row.locator_json)!;
      return { ...row, json, revision: locationParser(json)!.sourceRevision };
    });
    const best = candidates.find(candidate => candidate.revision === keeper.source_revision) ?? candidates[0];
    if (!best) return;
    this.db.prepare("INSERT INTO reading_progress VALUES (?,?,?,?,?)")
      .run(keepId, best.locator_version, best.json, best.revision, best.updated_at);
  }

  private mergeTags(keepId: string, duplicateIds: string[]) {
    const select = this.db.prepare("SELECT tags_json FROM book_tags WHERE book_id=?");
    const tags = new Set<string>();
    for (const id of [keepId, ...duplicateIds]) {
      const row = select.get(id) as { tags_json: string } | undefined;
      if (!row) continue;
      const parsed = TagsSchema.safeParse(JSON.parse(row.tags_json));
      if (parsed.success) for (const tag of parsed.data) tags.add(tag);
    }
    const combined = TagsSchema.safeParse([...tags]);
    if (!combined.success) throw new ReaderError("INVALID_REQUEST", "合并后标签超过 24 个，请先精简这组书籍的标签。");
    if (combined.data.length) new BookRepository(this.db).setTags(keepId, combined.data);
  }

  private mergeBook(keepId: string, duplicateId: string, rewrite: RewriteLocation) {
    const records = this.db.prepare(`SELECT id,location_json,location_key,end_location_json
      FROM reading_records WHERE book_id=? ORDER BY id`).all(duplicateId) as Array<{
      id: string; location_json: string | null; location_key: string | null; end_location_json: string | null;
    }>;
    const moveRecord = this.db.prepare(`UPDATE OR IGNORE reading_records
      SET book_id=?,location_json=?,location_key=?,end_location_json=? WHERE id=?`);
    for (const record of records) {
      let location = rewrite(record.location_json);
      let endLocation = rewrite(record.end_location_json);
      if (record.end_location_json && (location === record.location_json) !== (endLocation === record.end_location_json)) {
        location = record.location_json;
        endLocation = record.end_location_json;
      }
      const parsed = location !== record.location_json && location ? locationParser(location) : undefined;
      const key = parsed ? JSON.stringify({
        format: parsed.format, sourceRevision: parsed.sourceRevision, primary: parsed.primary,
      }) : record.location_key;
      moveRecord.run(keepId, location, key, endLocation, record.id);
      // If a unique bookmark or quote already exists, the source record is
      // detached by the foreign key when its book is removed.
    }
    this.db.prepare(`INSERT OR IGNORE INTO collection_books (collection_id,book_id,position,added_at)
      SELECT collection_id,?,position,added_at FROM collection_books WHERE book_id=?`).run(keepId, duplicateId);
    this.db.prepare(`INSERT OR IGNORE INTO completed_books (book_id)
      SELECT ? FROM completed_books WHERE book_id=?`).run(keepId, duplicateId);
    this.db.prepare(`UPDATE reading_sessions SET book_id=?,
      state=CASE WHEN state='open' THEN 'abandoned' ELSE state END,
      ended_at=CASE WHEN state='open' THEN last_heartbeat_at ELSE ended_at END WHERE book_id=?`).run(keepId, duplicateId);
    this.db.prepare("UPDATE book_aliases SET book_id=? WHERE book_id=?").run(keepId, duplicateId);
    this.db.prepare(`INSERT OR IGNORE INTO series_books (series_id,book_id,volume_index,volume_label,confidence,source,manual_lock)
      SELECT series_id,?,volume_index,volume_label,confidence,source,manual_lock FROM series_books WHERE book_id=?`).run(keepId, duplicateId);
    this.db.prepare("UPDATE series SET representative_book_id=? WHERE representative_book_id=?").run(keepId, duplicateId);
    this.db.prepare("DELETE FROM series_books WHERE book_id=?").run(duplicateId);
    this.db.prepare(`INSERT OR IGNORE INTO book_primary_series (book_id,series_id)
      SELECT ?,series_id FROM book_primary_series WHERE book_id=? AND series_id IS NOT NULL`).run(keepId, duplicateId);
    this.db.prepare(`INSERT OR IGNORE INTO book_custom_covers (book_id,cover_id,image)
      SELECT ?,cover_id,image FROM book_custom_covers WHERE book_id=?`).run(keepId, duplicateId);
    const moveRelations = this.db.prepare(`INSERT OR IGNORE INTO book_relations
      SELECT CASE WHEN left_book_id=@duplicateId THEN @keepId ELSE left_book_id END,
        CASE WHEN right_book_id=@duplicateId THEN @keepId ELSE right_book_id END,kind,confidence,source,manual_lock
      FROM book_relations WHERE (left_book_id=@duplicateId OR right_book_id=@duplicateId)
        AND left_book_id<>@keepId AND right_book_id<>@keepId AND left_book_id<>right_book_id`);
    moveRelations.run({ keepId, duplicateId });
    this.db.prepare("DELETE FROM book_relations WHERE left_book_id=? OR right_book_id=?").run(duplicateId, duplicateId);
    new LibrarySearchService(this.db).removeBook(duplicateId);
    this.db.prepare("DELETE FROM books WHERE id=?").run(duplicateId);
  }
}
