import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { SettingsRepository } from "../storage/settings-repository.js";
import type { TxtEncoding } from "../../shared/txt-encodings.js";
import type { BookFormat } from "../../shared/book-formats.js";
import type Database from "better-sqlite3";
import {
  ControlledCoverUrlSchema,
  OpaqueBookIdSchema,
  PublicationViewSchema,
  type BookSummary,
  type ChapterContent,
  type LibraryUpdateBookRequest,
  type PublicationView,
} from "../../shared/contracts.js";
import { ReaderError, type ReaderErrorCode } from "../../shared/errors.js";
import { TagsSchema } from "../../shared/tags.js";
import { openTxt } from "../../formats/txt/adapter.js";
import { EpubBookFormatAdapter } from "../../formats/epub/adapter.js";
import { detectRasterCoverMediaType, MAX_EPUB_COVER_BYTES } from "../../formats/epub/cover.js";
import { EpubPolicyError } from "../../formats/epub/errors.js";
import { BookRepository } from "../storage/book-repository.js";
import { BookPreparationJobRepository } from "./book-preparation-job-repository.js";
import { CollectionService } from "./collection-service.js";
import { LibrarySearchService } from "./search-service.js";
import {
  COVER_THUMBNAIL_FILE,
  EpubPreparationService,
  type CoverThumbnailer,
  type EpubPreparationRuntime,
  type LegacyPublicationPreparer,
} from "./epub-preparation-service.js";
import { LibraryAdmissionService, type TxtAdmissionInspector } from "./library-admission-service.js";
async function isRegularFile(path: string | null) {
  if (!path) return false;
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

import { quickFingerprint } from "./fingerprint.js";
import { OriginalRecycleJournal, recycleVerifiedOriginal, type RecycleRecovery } from "./recycle-original.js";
import type { SourceRecord } from "../storage/book-repository.js";

function readerErrorCode(code: import("../../formats/epub/errors.js").AdapterErrorCode): ReaderErrorCode {
  return code === "UNSUPPORTED_FORMAT" ? "FORMAT_NOT_SUPPORTED" : code;
}

type LibraryCompute = Partial<Pick<EpubPreparationRuntime, "prepareEpub" | "inspectPublication" | "preparePublication">> & {
  openTxt?: typeof openTxt;
  inspectTxt?: TxtAdmissionInspector;
};

function validateTags(tags: string[]): string[] {
  const parsed = TagsSchema.safeParse(tags);
  if (!parsed.success) throw new ReaderError("INVALID_REQUEST", "标签格式无效，或标签数量超过 24 个。");
  return parsed.data;
}

export class LibraryService {
  private readonly books: BookRepository;
  private readonly recycleJournal: OriginalRecycleJournal | undefined;
  /**
   * Resolved cover URL per book, together with the source revision it was resolved
   * for.
   *
   * Listing the library called presentBook once per book, and each call issued two
   * synchronous SQLite lookups plus existsSync, so the answer is remembered. Two
   * details make that safe:
   *
   *  - The revision is part of the entry. The URL contains the revision, so an entry
   *    from a previous revision would point at a directory that no longer exists.
   *  - Only a *found* cover is remembered. A book that is still being prepared has no
   *    cover file yet, and remembering that "no" is how an EPUB imported in the app
   *    ended up without its cover until the next restart: the shelf was listed while
   *    preparation was queued, and the negative answer outlived the reason for it.
   */
  private readonly coverUrlsByBook = new Map<string, { sourceRevision: string; coverUrl: string }>();
  /**
   * The app loads the shelf and the collections together on startup, and the
   * collection service lists books for its previews. Each listBooks() call resolves
   * a cover per book, so coalescing concurrent callers removes a whole redundant
   * pass over the library.
   */
  private listBooksInFlight: Promise<BookSummary[]> | null = null;
  private cachedTxtDocument: {
    bookId: string;
    preferencesKey: string;
    sourceRevision: string;
    quickFingerprint: string;
    fileSize: number;
    modifiedAt: string;
    document: Awaited<ReturnType<typeof openTxt>>;
  } | null = null;
  constructor(
    private readonly db: Database.Database,
    private readonly dataRoot?: string,
    private readonly createCoverThumbnail?: CoverThumbnailer,
    private readonly prepareLegacy?: LegacyPublicationPreparer,
    private readonly compute: LibraryCompute = {},
  ) {
    this.books = new BookRepository(db);
    const profile = dataRoot ?? (db.name === ":memory:" ? undefined : dirname(db.name));
    if (profile) this.recycleJournal = new OriginalRecycleJournal(profile, db);
  }

  private readonly relinkRecoveredOriginal = async (source: SourceRecord, path: string) => {
    const facts = await quickFingerprint(path);
    const current = this.books.getSourceForBook(source.bookId);
    if (facts.isFile && current?.id === source.id && current.sourceRevision === source.sourceRevision
      && current.sourcePath === source.sourcePath && current.fullContentHash === source.fullContentHash) {
      this.books.relinkSource(source, path, facts, new Date().toISOString());
      this.invalidateBookList();
    }
  };

  async recoverRecycledOriginals() {
    if (!this.recycleJournal) return [];
    try {
      return await this.recycleJournal.recoverPending(this.relinkRecoveredOriginal, source => this.markOriginalUnavailable(source));
    } catch {
      this.recycleJournal.recoveryUnavailable = true;
      return [{ path: this.dataRoot ?? dirname(this.db.name), unresolved: true }];
    }
  }

  private markOriginalUnavailable(source: SourceRecord) {
    this.db.prepare(`UPDATE book_sources SET availability_status='unavailable'
      WHERE id=? AND source_revision=? AND source_path=?`).run(source.id, source.sourceRevision, source.sourcePath);
  }

  getOriginalPathForReveal(bookId: string) {
    const source = this.books.getSourceForBook(bookId);
    if (!source) throw new ReaderError("BOOK_NOT_FOUND", "找不到这本书。");
    return this.recycleJournal?.holdingFor(source) ?? source.sourcePath;
  }

  private forgetCover(bookId: string) {
    this.coverUrlsByBook.delete(bookId);
    if (this.cachedTxtDocument?.bookId === bookId) {
      this.cachedTxtDocument = null;
    }
  }

  /** Cover URLs can change when thumbnails appear; drop every memoised value. */
  resetCoverCache() {
    this.coverUrlsByBook.clear();
    this.listBooksInFlight = null;
  }

  /** Any mutation that can add or change a book must drop the coalesced list. */
  invalidateBookList() {
    this.listBooksInFlight = null;
  }

  async importTxt(path: string, targetBookId?: string, encoding?: TxtEncoding): Promise<BookSummary> {
    const book = await new LibraryAdmissionService(this.db, { inspectTxt: this.compute.inspectTxt })
      .admitTxt(path, targetBookId, encoding);
    this.forgetCover(book.id);
    this.invalidateBookList();
    return this.presentBook(book);
  }

  async listBooks() {
    if (!this.listBooksInFlight) {
      const pending = Promise.resolve()
        .then(() => this.books.list().map((book) => this.presentBook(book)))
        .finally(() => {
          if (this.listBooksInFlight === pending) this.listBooksInFlight = null;
        });
      this.listBooksInFlight = pending;
    }
    return this.listBooksInFlight;
  }

  async removeBooks(bookIds: string[], options: {
    deleteOriginal?: boolean;
    moveToTrash?: (path: string) => Promise<void>;
    onRecovery?: (recovery: RecycleRecovery) => void;
  } = {}) {
    const uniqueIds = [...new Set(bookIds)];
    if (!uniqueIds.length || uniqueIds.some((id) => !OpaqueBookIdSchema.safeParse(id).success)) {
      throw new ReaderError("INVALID_REQUEST", "至少选择一本有效书目。");
    }
    const placeholders = uniqueIds.map(() => "?").join(",");
    const existing = this.db.prepare(`SELECT id,format FROM books WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as Array<{ id: string; format: BookFormat }>;
    if (!existing.length) return { removed: 0 };

    let removed: typeof existing = existing;
    let failedToDelete = 0;
    if (options.deleteOriginal) {
      if (!options.moveToTrash || !this.recycleJournal) throw new ReaderError("INVALID_REQUEST", "系统回收站不可用。");
      removed = [];
      for (const book of existing) {
        const count = this.db.prepare("SELECT count(*) FROM book_sources WHERE book_id = ?").pluck();
        // A book with multiple source files needs a separate review; never move
        // only one of them while claiming that all originals were deleted.
        const source = this.books.getSourceForBook(book.id);
        if (count.get(book.id) !== 1 || !source || extname(source.sourcePath).toLowerCase() !== `.${book.format}`) {
          failedToDelete += 1;
          continue;
        }
        let recycledEntry: Awaited<ReturnType<OriginalRecycleJournal["begin"]>> = null;
        try {
          const current = () => {
            const stored = this.books.getSourceForBook(book.id);
            return count.get(book.id) === 1 && stored?.id === source.id
              && stored.sourcePath === source.sourcePath && stored.sourceRevision === source.sourceRevision
              && stored.fullContentHash === source.fullContentHash;
          };
          const result = await recycleVerifiedOriginal(source, this.recycleJournal, current, options.moveToTrash, this.relinkRecoveredOriginal);
          if (!result.recycled) {
            if (result.recovery) {
              if (result.recovery.unresolved) this.markOriginalUnavailable(source);
              options.onRecovery?.(result.recovery);
            }
            failedToDelete += 1;
            continue;
          }
          recycledEntry = result.entry;
        } catch {
          failedToDelete += 1;
          continue;
        }
        // The original is now recoverable from the OS recycle bin. Delete its
        // app record only after that succeeds, keeping failed books readable.
        try {
          const deleted = this.db.transaction(() => {
            const result = this.db.prepare(`DELETE FROM books WHERE id = ?
            AND (SELECT count(*) FROM book_sources WHERE book_id = books.id) = 1
            AND EXISTS (SELECT 1 FROM book_sources WHERE book_id = books.id AND id = ?
              AND source_path = ? AND source_revision = ? AND full_content_hash = ?)`)
              .run(book.id, source.id, source.sourcePath, source.sourceRevision, source.fullContentHash);
            if (result.changes === 1) new LibrarySearchService(this.db).removeBook(book.id);
            if (recycledEntry) this.recycleJournal!.commit(recycledEntry);
            return result;
          })();
          if (recycledEntry) await this.recycleJournal.finish(recycledEntry).catch(() => undefined);
          if (deleted.changes !== 1) {
            failedToDelete += 1;
            continue;
          }
        } catch {
          throw new ReaderError("DATABASE_ERROR", "原文件已进入系统回收站，但书目未能移出，请检查系统回收站。");
        }
        removed.push(book);
      }
    } else {
      this.db.transaction(() => {
        this.db.prepare(`DELETE FROM book_search_idx WHERE book_id IN (${placeholders})`).run(...uniqueIds);
        this.db.prepare(`DELETE FROM books WHERE id IN (${placeholders})`).run(...uniqueIds);
      })();
    }
    for (const book of removed) this.forgetCover(book.id);
    this.listBooksInFlight = null;

    if (this.dataRoot) {
      const cacheRoot = join(this.dataRoot, "publications");
      const cacheDirectories = removed
        .filter(book => book.format !== "txt" && OpaqueBookIdSchema.safeParse(book.id).success)
        .map(book => join(cacheRoot, book.id));
      // Prepared EPUBs can contain many files. Cache cleanup is independent of
      // removing the library record and must not hold the confirmation dialog.
      setImmediate(() => {
        if (!cacheDirectories.length) return;
        void lstat(cacheRoot).then(cache => {
          if (!cache.isDirectory() || cache.isSymbolicLink()) return;
          return Promise.all(cacheDirectories.map(path => rm(path, { recursive: true, force: true })));
        }).catch(() => undefined);
      });
    }
    return failedToDelete > 0
      ? { removed: removed.length, failedToDelete }
      : { removed: removed.length };
  }

  async importEpub(path: string, targetBookId?: string): Promise<BookSummary> {
    try {
      return await this.importEpubInternal(path, targetBookId);
    } finally {
      // admitEpub can add a book or flip a revision; never serve a stale list after.
      this.invalidateBookList();
    }
  }

  private async importEpubInternal(path: string, targetBookId?: string): Promise<BookSummary> {
    if (!this.dataRoot) {
      throw new ReaderError("DATABASE_ERROR", "EPUB cache root is unavailable.");
    }
    const admission = new LibraryAdmissionService(this.db);
    const book = await admission.admitEpub(path, targetBookId);
    const source = this.getSourceForBook(book.id);
    const jobs = new BookPreparationJobRepository(this.db);
    let job = jobs.get(book.id);

    if (
      job?.state === "ready"
      && await isRegularFile(this.getPreparedEpubPath(book.id, source.sourceRevision))
    ) {
      return this.presentBook(book);
    }
    if (job?.state === "ready") {
      job = jobs.requeueMissingCache(book.id, source.sourceRevision, new Date().toISOString());
    } else if (job?.state === "error") {
      job = jobs.retry(book.id, source.sourceRevision, new Date().toISOString());
    }
    if (!job || job.sourceRevision !== source.sourceRevision) {
      throw new ReaderError("DATABASE_ERROR", "EPUB preparation job is unavailable.");
    }
    if (job.state === "preparing") return this.getBook(book.id);
    if (job.state !== "queued" || !jobs.markPreparing(
      book.id,
      source.sourceRevision,
      new Date().toISOString(),
    )) {
      throw new ReaderError("DATABASE_ERROR", "EPUB preparation could not start.");
    }

    try {
      await new EpubPreparationService(
        this.db,
        this.dataRoot,
        {
          createCoverThumbnail: this.createCoverThumbnail,
          prepareLegacy: this.prepareLegacy,
          prepareEpub: this.compute.prepareEpub,
          inspectPublication: this.compute.inspectPublication,
          preparePublication: this.compute.preparePublication,
        },
      ).prepare(book.id, source.sourceRevision);
      jobs.markReady(book.id, source.sourceRevision, new Date().toISOString());
      this.forgetCover(book.id);
      return this.getBook(book.id);
    } catch (error) {
      const code = error instanceof ReaderError ? error.code : "INVALID_PACKAGE";
      jobs.markError(book.id, source.sourceRevision, code, new Date().toISOString());
      throw error;
    }
  }

  getPreparedEpubPath(bookId: string, sourceRevision: string): string | null {
    return this.getPreparedPublicationPath(bookId, sourceRevision, "book");
  }

  getPreparedPublicationPath(
    bookId: string,
    sourceRevision: string,
    resource: "book" | "cover" | "cover-thumb",
  ): string | null {
    if (!this.dataRoot) return null;
    const source = this.books.getSourceForBook(bookId);
    if (!source || source.sourceRevision !== sourceRevision) return null;
    const book = this.books.getBook(bookId);
    return book && book.format !== "txt" ? this.preparedResourcePath(bookId, sourceRevision, resource) : null;
  }

  async readPublication(bookId: string) {
    let source = this.getSourceForBook(bookId);
    const book = this.books.getBook(bookId);
    if (!book || book.format === "txt") throw new ReaderError("FORMAT_NOT_SUPPORTED", "这本书没有电子书出版物缓存。");
    const facts = await quickFingerprint(source.sourcePath).catch(() => null);
    if (!facts) throw new ReaderError("SOURCE_UNAVAILABLE", "EPUB 源文件不可用。");
    if (facts.fingerprint !== source.quickFingerprint || facts.fileSize !== source.fileSize || facts.modifiedAt !== source.modifiedAt) {
      await this.importEpub(source.sourcePath);
      source = this.getSourceForBook(bookId);
    }
    const cachePath = this.getPreparedEpubPath(bookId, source.sourceRevision);
    if (!cachePath) throw new ReaderError("SOURCE_UNAVAILABLE", "EPUB 安全缓存不可用。");
    const metadataPath = this.publicationMetadataPath(bookId, source.sourceRevision);
    const cached = await readFile(metadataPath, "utf8")
      .then((value) => PublicationViewSchema.safeParse(JSON.parse(value)))
      .catch(() => null);
    if (cached?.success) return cached.data;
    if (this.compute.inspectPublication) {
      try {
        const { publication } = await this.compute.inspectPublication(cachePath, bookId, source.sourceRevision);
        await this.writePublicationMetadata(publication);
        return publication;
      } catch (error) {
        if (error instanceof EpubPolicyError) throw new ReaderError(readerErrorCode(error.code), error.message);
        throw error;
      }
    }
    const adapter = new EpubBookFormatAdapter(async () => new Uint8Array(await readFile(cachePath)));
    const opened = await adapter.openSource({ bookId, sourceRevision: source.sourceRevision });
    await adapter.close();
    if (!opened.ok) throw new ReaderError(readerErrorCode(opened.code), opened.detail ?? opened.code);
    await this.writePublicationMetadata(opened.value);
    return opened.value;
  }

  getBook(bookId: string) {
    const book = this.books.getBook(bookId);
    if (!book) throw new ReaderError("BOOK_NOT_FOUND", "BOOK_NOT_FOUND");
    return this.presentBook(book);
  }

  updateBookMetadata(bookId: string, input: Omit<LibraryUpdateBookRequest, "bookId">): BookSummary {
    const nextTitle = input.title.trim();
    if (!nextTitle) throw new ReaderError("INVALID_REQUEST", "书名不能为空。");
    const nextAuthor = input.author?.trim() ? input.author.trim() : null;
    const seriesName = input.seriesName?.trim() || null;
    const tags = input.tags === undefined ? undefined : validateTags(input.tags);
    const now = new Date().toISOString();
    this.db.transaction(() => {
      const existing = this.getBookForEdit(bookId);
      this.books.keepEditedMetadata(bookId, existing.title !== nextTitle, existing.author !== nextAuthor);
      this.db.prepare("UPDATE books SET title=?, author=?, updated_at=? WHERE id=?")
        .run(nextTitle, nextAuthor, now, bookId);
      if (input.seriesName !== undefined) this.updatePrimarySeries(bookId, seriesName);
      if (tags !== undefined) this.books.setTags(bookId, tags);
      new LibrarySearchService(this.db).indexBook(bookId);
      try {
        this.db.prepare("UPDATE reading_records SET book_title=?, author=? WHERE book_id=?")
          .run(nextTitle, nextAuthor, bookId);
      } catch {
        // reading_records table is optional in older test schemas
      }
    }).immediate();
    if (this.cachedTxtDocument?.bookId === bookId) {
      this.cachedTxtDocument = null;
    }
    this.invalidateBookList();
    return this.getBook(bookId);
  }

  private updatePrimarySeries(bookId: string, name: string | null) {
    const collections = new CollectionService(this.db);
    const current = this.books.getPrimarySeriesId(bookId);
    const next = name ? collections.createSeries(name).id : null;
    if (current && !next) collections.removeBookFromSeries(current, bookId);
    if (next) collections.lockBookInSeries(next, bookId);
    this.books.setPrimarySeries(bookId, next);
  }

  private getBookForEdit(bookId: string): BookSummary {
    const book = this.books.getBook(bookId);
    if (!book) throw new ReaderError("BOOK_NOT_FOUND", "找不到要修改的书目。");
    return book;
  }

  updateBookTags(bookIds: string[], tags: string[], operation: "add" | "remove"): void {
    const selectedTags = new Set(validateTags(tags));
    this.db.transaction(() => {
      for (const bookId of new Set(bookIds)) {
        const previous = this.getBookForEdit(bookId).tags ?? [];
        const next = operation === "add"
          ? [...new Set([...previous, ...selectedTags])]
          : previous.filter(tag => !selectedTags.has(tag));
        this.books.setTags(bookId, validateTags(next));
      }
    }).immediate();
    this.invalidateBookList();
  }

  setCustomCover(bookId: string, bytes: Uint8Array): BookSummary {
    if (bytes.byteLength > MAX_EPUB_COVER_BYTES || !detectRasterCoverMediaType(bytes)) {
      throw new ReaderError("INVALID_REQUEST", "请选择不超过 8 MiB 的 PNG、JPEG 或 WebP 封面。");
    }
    this.db.transaction(() => {
      this.getBookForEdit(bookId);
      this.books.setCustomCover(bookId, randomUUID(), bytes);
    }).immediate();
    this.invalidateBookList();
    return this.getBook(bookId);
  }

  getCustomCover(bookId: string, coverId: string): Uint8Array | null {
    return this.books.getCustomCover(bookId, coverId);
  }

  clearCustomCover(bookId: string): BookSummary {
    this.db.transaction(() => {
      this.getBookForEdit(bookId);
      this.books.clearCustomCover(bookId);
    }).immediate();
    this.invalidateBookList();
    return this.getBook(bookId);
  }

  refreshAfterSync() {
    this.invalidateBookList();
  }

  setReadingState(bookId: string, state: "unread" | "finished"): BookSummary {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      const existing = this.books.getBook(bookId);
      if (!existing) throw new ReaderError("BOOK_NOT_FOUND", "找不到要更新进度的书目。");
      const source = this.books.getSourceForBook(bookId);
      if (!source) throw new ReaderError("BOOK_NOT_FOUND", "找不到该书目的源文件记录。");
      this.db.prepare("UPDATE reading_sessions SET state='abandoned',ended_at=? WHERE book_id=? AND state='open'")
        .run(now, bookId);
      if (state === "unread") {
        this.db.prepare("DELETE FROM completed_books WHERE book_id=?").run(bookId);
        this.db.prepare("DELETE FROM reading_progress WHERE book_id=?").run(bookId);
      } else {
        this.db.prepare("INSERT OR IGNORE INTO completed_books(book_id) VALUES (?)").run(bookId);
      }
    }).immediate();
    this.invalidateBookList();
    return this.getBook(bookId);
  }

  private publicationMetadataPath(bookId: string, sourceRevision: string) {
    return join(this.dataRoot!, "publications", bookId, sourceRevision, "publication.json");
  }

  private async writePublicationMetadata(publication: PublicationView) {
    const parsed = PublicationViewSchema.parse(publication);
    const path = this.publicationMetadataPath(parsed.bookId, parsed.sourceRevision);
    const partial = `${path}.partial-${randomUUID()}`;
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(partial, JSON.stringify(parsed), "utf8");
      await rename(partial, path);
    } finally {
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }

  private preparedPath(bookId: string, sourceRevision: string) {
    return this.preparedResourcePath(bookId, sourceRevision, "book");
  }

  private preparedResourcePath(
    bookId: string,
    sourceRevision: string,
    resource: "book" | "cover" | "cover-thumb",
  ) {
    const fileName = resource === "book"
      ? "book.epub"
      : resource === "cover"
        ? "cover"
        : COVER_THUMBNAIL_FILE;
    return join(this.dataRoot!, "publications", bookId, sourceRevision, fileName);
  }

  private presentBook(book: BookSummary): BookSummary {
    if (book.coverUrl || book.format === "txt") return book;
    const source = this.books.getSourceForBook(book.id);
    if (!source) return book;

    const cached = this.coverUrlsByBook.get(book.id);
    if (cached && cached.sourceRevision === source.sourceRevision) {
      return { ...book, coverUrl: cached.coverUrl };
    }

    // A published revision directory is written to a staging directory and moved
    // into place with a single rename, so these files are all-or-nothing.
    const coverUrl = this.resolveCoverUrl(book.id, source.sourceRevision);
    if (coverUrl) {
      this.coverUrlsByBook.set(book.id, { sourceRevision: source.sourceRevision, coverUrl });
      return { ...book, coverUrl };
    }
    // Not found: deliberately not remembered. Preparation may still be running, and a
    // cached miss would survive it.
    this.coverUrlsByBook.delete(book.id);
    return book;
  }

  private resolveCoverUrl(bookId: string, sourceRevision: string) {
    // Prefer the downscaled thumbnail; fall back to the original cover when
    // thumbnailing was unavailable for this revision.
    for (const resource of ["cover-thumb", "cover"] as const) {
      const candidate = this.getPreparedPublicationPath(bookId, sourceRevision, resource);
      if (!candidate || !existsSync(candidate)) continue;
      const fileName = resource === "cover-thumb" ? COVER_THUMBNAIL_FILE : "cover";
      const url = `reader-resource://publication/${bookId}/${sourceRevision}/${fileName}`;
      // Validate here rather than at the IPC boundary: a URL the shared contract
      // rejects would fail the entire book list, which the UI can only show as a
      // blank window. Failing on the single book keeps the rest of the shelf usable.
      const parsed = ControlledCoverUrlSchema.safeParse(url);
      if (parsed.success) return parsed.data;
      return null;
    }
    return null;
  }

  getSourceForBook(bookId: string) {
    const source = this.books.getSourceForBook(bookId);
    if (!source) throw new ReaderError("BOOK_NOT_FOUND", "找不到这本书。");
    if (this.recycleJournal?.holdingFor(source)) {
      throw new ReaderError("SOURCE_UNAVAILABLE", "原件正在回收或等待恢复。");
    }
    return source;
  }

  async isSourceCurrent(bookId: string, sourceRevision: string, validateRetainedLayout = false) {
    const source = this.books.getSourceForBook(bookId);
    if (!source || source.sourceRevision !== sourceRevision || this.recycleJournal?.holdingFor(source)) return false;
    if (validateRetainedLayout && this.books.getBook(bookId)?.format === "txt") {
      const settings = new SettingsRepository(this.db);
      const key = JSON.stringify(settings.getTxtPreferences(bookId) ?? settings.getTxtPreferences());
      if (this.cachedTxtDocument?.bookId !== bookId || this.cachedTxtDocument.preferencesKey !== key) return false;
    }
    const facts = await quickFingerprint(source.sourcePath).catch(() => null);
    return Boolean(
      facts
      && facts.isFile
      && facts.fileSize === source.fileSize
      && facts.modifiedAt === source.modifiedAt
      && facts.fingerprint === source.quickFingerprint,
    );
  }

  listManagedSources() {
    return this.books.listSources();
  }

  async replaceSource(bookId: string, path: string) {
    const book = this.books.getBook(bookId);
    if (!book) throw new ReaderError("BOOK_NOT_FOUND", "找不到要更新的书目。");
    return book.format === "txt"
      ? this.importTxt(path, bookId)
      : this.importEpub(path, bookId);
  }

  async readDocument(bookId: string) {
    let source = this.getSourceForBook(bookId);
    try {
      const facts = await quickFingerprint(source.sourcePath);
      if (facts.fingerprint !== source.quickFingerprint || facts.fileSize !== source.fileSize || facts.modifiedAt !== source.modifiedAt) {
        await this.importTxt(source.sourcePath);
        source = this.getSourceForBook(bookId);
      }
      const settings = new SettingsRepository(this.db);
      const preferences = settings.getTxtPreferences(bookId) ?? settings.getTxtPreferences();
      const preferencesKey = JSON.stringify(preferences);
      const cached = this.cachedTxtDocument;
      if (
        cached
        && cached.bookId === bookId
        && cached.preferencesKey === preferencesKey
        && cached.sourceRevision === source.sourceRevision
        && cached.quickFingerprint === source.quickFingerprint
        && cached.fileSize === source.fileSize
        && cached.modifiedAt === source.modifiedAt
      ) {
        return { ...cached.document, sourceRevision: source.sourceRevision };
      }
      const document = await (this.compute.openTxt ?? openTxt)(
        source.sourcePath, source.sourceRevision, settings.getTxtEncoding(source.sourceRevision), preferences?.rule,
      );
      const current = this.getSourceForBook(bookId);
      if (current.sourceRevision !== source.sourceRevision || current.sourcePath !== source.sourcePath) {
        throw new ReaderError("SOURCE_CHANGED", "读取期间源文件已更新，请重新打开。");
      }
      this.cachedTxtDocument = {
        bookId,
        preferencesKey,
        sourceRevision: source.sourceRevision,
        quickFingerprint: source.quickFingerprint,
        fileSize: source.fileSize,
        modifiedAt: source.modifiedAt,
        document,
      };
      return { ...document, sourceRevision: source.sourceRevision };
    }
    catch (error) {
      if (error instanceof ReaderError) throw error;
      this.db.prepare("UPDATE book_sources SET availability_status='unavailable' WHERE id=?").run(source.id);
      throw new ReaderError("SOURCE_UNAVAILABLE", "源文件不可用，请重新定位。");
    }
  }

  async getChapter(bookId: string, chapterId: string): Promise<ChapterContent> {
    const document = await this.readDocument(bookId);
    const chapter = document.chapters.find((item) => item.id === chapterId);
    if (!chapter) throw new ReaderError("BOOK_NOT_FOUND", "找不到指定章节。");
    const settings = new SettingsRepository(this.db);
    const cleanup = (settings.getTxtPreferences(bookId) ?? settings.getTxtPreferences())?.cleanup;
    return {
      bookId, sourceRevision: document.sourceRevision, chapter,
      text: document.text.slice(chapter.startOffset, chapter.endOffset),
      totalCharacters: document.text.length,
      ...(cleanup && { cleanup }),
    };
  }
}
