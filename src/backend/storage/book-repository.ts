import type Database from "better-sqlite3";
import { ControlledCoverUrlSchema, ReadingLocationSchema, type BookSummary } from "../../shared/contracts.js";
import { ReaderError } from "../../shared/errors.js";
import type { BookFormat } from "../../shared/book-formats.js";

// The shelf uses a deterministic membership for older books. An explicit
// selection, including a clear, takes precedence over that default.
const primarySeriesIdSql = `CASE WHEN EXISTS(SELECT 1 FROM book_primary_series ps WHERE ps.book_id=b.id)
  THEN (SELECT ps.series_id FROM book_primary_series ps
    JOIN series_books sb ON sb.series_id=ps.series_id AND sb.book_id=ps.book_id WHERE ps.book_id=b.id)
  ELSE (SELECT sb.series_id FROM series_books sb WHERE sb.book_id=b.id
    ORDER BY sb.manual_lock DESC, (sb.source='manual') DESC, sb.confidence DESC, sb.series_id LIMIT 1)
  END`;

const bookDetailsSql = `(SELECT s.name FROM series s WHERE s.id=(${primarySeriesIdSql})) AS series_name,
  EXISTS(SELECT 1 FROM book_primary_series ps WHERE ps.book_id=b.id) AS has_primary_series,
  (SELECT tags_json FROM book_tags WHERE book_id=b.id) AS tags_json,
  (SELECT cover_id FROM book_custom_covers WHERE book_id=b.id) AS custom_cover_id`;

export type SourceRecord = {
  id: string;
  bookId: string;
  sourcePath: string;
  sourceRevision: string;
  quickFingerprint: string;
  fullContentHash: string | null;
  fileSize: number;
  modifiedAt: string;
};

export class BookRepository {
  constructor(private readonly db: Database.Database) {}

  findSourceByPath(path: string): SourceRecord | undefined {
    return this.mapSource(this.db.prepare("SELECT * FROM book_sources WHERE source_path = ?").get(path));
  }

  findSourceByHash(hash: string, format?: BookFormat): SourceRecord | undefined {
    return this.mapSource(format
      ? this.db.prepare("SELECT s.* FROM book_sources s JOIN books b ON b.id=s.book_id WHERE s.full_content_hash=? AND b.format=? LIMIT 1").get(hash, format)
      : this.db.prepare("SELECT * FROM book_sources WHERE full_content_hash = ? LIMIT 1").get(hash));
  }

  getSourceForBook(bookId: string): SourceRecord | undefined {
    return this.mapSource(this.db.prepare("SELECT * FROM book_sources WHERE book_id = ? ORDER BY verified_at DESC, id ASC LIMIT 1").get(bookId));
  }

  keepEditedMetadata(bookId: string, titleChanged: boolean, authorChanged: boolean) {
    if (!titleChanged && !authorChanged) return;
    this.db.prepare(`
      INSERT INTO book_metadata_overrides(book_id,keep_title,keep_author) VALUES (?,?,?)
      ON CONFLICT(book_id) DO UPDATE
      SET keep_title=max(keep_title,excluded.keep_title), keep_author=max(keep_author,excluded.keep_author)
    `).run(bookId, Number(titleChanged), Number(authorChanged));
  }

  getPrimarySeriesId(bookId: string): string | null {
    const row = this.db.prepare(`SELECT ${primarySeriesIdSql} AS id FROM books b WHERE b.id=?`)
      .get(bookId) as { id: string | null } | undefined;
    return row?.id ?? null;
  }

  setPrimarySeries(bookId: string, seriesId: string | null) {
    this.db.prepare(`INSERT INTO book_primary_series(book_id, series_id) VALUES (?, ?)
      ON CONFLICT(book_id) DO UPDATE SET series_id=excluded.series_id`).run(bookId, seriesId);
  }

  setTags(bookId: string, tags: string[]) {
    if (!tags.length) {
      this.db.prepare("DELETE FROM book_tags WHERE book_id=?").run(bookId);
      return;
    }
    this.db.prepare(`INSERT INTO book_tags(book_id, tags_json) VALUES (?, ?)
      ON CONFLICT(book_id) DO UPDATE SET tags_json=excluded.tags_json`).run(bookId, JSON.stringify(tags));
  }

  setCustomCover(bookId: string, coverId: string, bytes: Uint8Array) {
    this.db.prepare(`INSERT INTO book_custom_covers(book_id, cover_id, image) VALUES (?, ?, ?)
      ON CONFLICT(book_id) DO UPDATE SET cover_id=excluded.cover_id, image=excluded.image`)
      .run(bookId, coverId, Buffer.from(bytes));
  }

  getCustomCover(bookId: string, coverId: string): Uint8Array | null {
    const row = this.db.prepare("SELECT image FROM book_custom_covers WHERE book_id=? AND cover_id=?")
      .get(bookId, coverId) as { image: Buffer } | undefined;
    return row?.image ?? null;
  }

  clearCustomCover(bookId: string) {
    this.db.prepare("DELETE FROM book_custom_covers WHERE book_id=?").run(bookId);
  }

  updateExtractedMetadata(bookId: string, title: string, author: string | null, now: string) {
    this.db.prepare(`
      UPDATE books SET
        title=CASE WHEN (SELECT keep_title FROM book_metadata_overrides WHERE book_id=books.id) THEN title ELSE ? END,
        author=CASE WHEN (SELECT keep_author FROM book_metadata_overrides WHERE book_id=books.id) THEN author ELSE ? END,
        updated_at=?
      WHERE id=?
    `).run(title, author, now, bookId);
  }

  relinkSource(source: SourceRecord, path: string, facts: {
    version: number; fingerprint: string; fileSize: number; modifiedAt: string;
  }, now: string) {
    const changed = this.db.prepare(`
      UPDATE book_sources
      SET source_path=?, quick_fingerprint_version=?, quick_fingerprint=?, file_size=?,
          modified_at=?, availability_status='available', verified_at=?
      WHERE id=? AND source_revision=?
    `).run(path, facts.version, facts.fingerprint, facts.fileSize, facts.modifiedAt, now, source.id, source.sourceRevision);
    if (changed.changes !== 1) {
      throw new ReaderError("SOURCE_CHANGED", "源文件记录已更新，请重新选择文件。");
    }
  }

  findSourceByQuickCandidate(
    format: BookFormat,
    fileSize: number,
    quickFingerprint: string,
  ): SourceRecord | undefined {
    return this.mapSource(this.db.prepare(`
      SELECT s.*
      FROM book_sources s
      JOIN books b ON b.id = s.book_id
      WHERE b.format = ? AND s.file_size = ? AND s.quick_fingerprint = ?
      ORDER BY s.verified_at ASC, s.id ASC
      LIMIT 1
    `).get(format, fileSize, quickFingerprint));
  }

  listSources(): SourceRecord[] {
    return (this.db.prepare("SELECT * FROM book_sources ORDER BY verified_at DESC").all() as any[])
      .map((row) => this.mapSource(row)!);
  }

  list(): BookSummary[] {
    const rows = this.db.prepare(`SELECT b.*, EXISTS(SELECT 1 FROM completed_books c WHERE c.book_id=b.id) AS finished, b.created_at AS added_at, b.updated_at AS book_updated_at,
      s.availability_status, p.locator_json, p.updated_at AS last_read_at,
      j.state AS preparation_status, j.error_code AS preparation_error_code, ${bookDetailsSql}
      FROM books b JOIN book_sources s ON s.book_id = b.id
      LEFT JOIN reading_progress p ON p.book_id = b.id
      LEFT JOIN book_preparation_jobs j ON j.book_id = b.id
      GROUP BY b.id ORDER BY b.updated_at DESC`).all() as any[];
    return rows.map((row) => this.mapBook(row));
  }

  getBook(bookId: string): BookSummary | undefined {
    const row = this.db.prepare(`SELECT b.*, EXISTS(SELECT 1 FROM completed_books c WHERE c.book_id=b.id) AS finished, b.created_at AS added_at, b.updated_at AS book_updated_at,
      s.availability_status, p.locator_json, p.updated_at AS last_read_at,
      j.state AS preparation_status, j.error_code AS preparation_error_code, ${bookDetailsSql}
      FROM books b JOIN book_sources s ON s.book_id = b.id
      LEFT JOIN reading_progress p ON p.book_id = b.id
      LEFT JOIN book_preparation_jobs j ON j.book_id = b.id
      WHERE b.id = ?
      ORDER BY s.verified_at DESC
      LIMIT 1`).get(bookId) as any;
    return row ? this.mapBook(row) : undefined;
  }

  private mapBook(row: any): BookSummary {
    let progress = 0;
    if (row.locator_json) {
      try {
        const parsed = ReadingLocationSchema.safeParse(JSON.parse(row.locator_json));
        progress = parsed.success ? parsed.data.progression.total ?? 0 : 0;
      } catch { /* A damaged progress row should not hide the rest of the library. */ }
    }
    const summary: BookSummary = {
      id: row.id,
      title: row.title,
      author: row.author,
      format: row.format,
      availabilityStatus: row.availability_status,
      progress,
      finished: Boolean(row.finished),
      addedAt: row.added_at,
      lastReadAt: row.last_read_at ?? null,
      updatedAt: row.book_updated_at,
      coverUrl: null,
    };
    if (row.preparation_status) {
      summary.preparationStatus = row.preparation_status;
      summary.preparationErrorCode = row.preparation_error_code ?? null;
    }
    if (row.series_name !== null || row.has_primary_series) summary.seriesName = row.series_name;
    if (row.tags_json) summary.tags = JSON.parse(row.tags_json);
    if (row.custom_cover_id) {
      const url = ControlledCoverUrlSchema.safeParse(`reader-resource://publication/${row.id}/${row.custom_cover_id}/custom-cover`);
      if (url.success) summary.coverUrl = url.data;
    }
    return summary;
  }

  private mapSource(row: any): SourceRecord | undefined {
    if (!row) return undefined;
    return { id: row.id, bookId: row.book_id, sourcePath: row.source_path, sourceRevision: row.source_revision, quickFingerprint: row.quick_fingerprint, fullContentHash: row.full_content_hash, fileSize: row.file_size, modifiedAt: row.modified_at };
  }
}
