import { readFile } from "node:fs/promises";
import type Database from "better-sqlite3";
import { EpubBookFormatAdapter } from "../../formats/epub/adapter.js";
import { openTxt } from "../../formats/txt/adapter.js";
import { ReaderError } from "../../shared/errors.js";
import type { TextUnit } from "./text-indexer.js";
import { SettingsRepository } from "../storage/settings-repository.js";
import type { BookFormat } from "../../shared/book-formats.js";
import type { TxtEncoding } from "../../shared/txt-encodings.js";

const SEGMENT_SIZE = 8192;

export type IndexSource = {
  path: string;
  bookId: string;
  sourceRevision: string;
} & ({ format: "txt"; encoding?: TxtEncoding } | { format: "epub" });

/** Split extracted content into the consecutive units used by full-text search. */
export async function* extractBookSourceText(source: IndexSource): AsyncIterable<TextUnit> {
  let unitIndex = 0;
  function* splitText(text: string): Generator<TextUnit> {
    for (let offset = 0; offset < text.length; offset += SEGMENT_SIZE) {
      const content = text.slice(offset, offset + SEGMENT_SIZE);
      yield { unitIndex: unitIndex++, content, charCount: content.length };
    }
  }

  if (source.format === "txt") {
    const document = await openTxt(source.path, source.sourceRevision, source.encoding);
    for (const para of document.text.split(/\n{2,}/)) {
      yield* splitText(para.trim());
    }
    return;
  }

  const adapter = new EpubBookFormatAdapter(async () => new Uint8Array(await readFile(source.path)));
  try {
    const opened = await adapter.openSource({ bookId: source.bookId, sourceRevision: source.sourceRevision });
    if (!opened.ok) {
      throw new ReaderError(opened.code === "UNSUPPORTED_FORMAT" ? "FORMAT_NOT_SUPPORTED" : opened.code, "EPUB could not be opened for indexing");
    }
    for await (const unit of adapter.extractTextUnits()) {
      yield* splitText(unit.text.trim());
    }
  } finally {
    await adapter.close();
  }
}

export function createBookTextExtractor(
  db: Database.Database,
  resolvePreparedPath: (bookId: string, sourceRevision: string) => string | null = () => null,
  extract: (source: IndexSource, signal?: AbortSignal) => AsyncIterable<TextUnit> = extractBookSourceText,
) {
  return async function* (bookId: string, revision?: string, signal?: AbortSignal): AsyncIterable<TextUnit> {
    const source = db.prepare(
      "SELECT bs.source_path, b.format, bs.source_revision FROM book_sources bs " +
      "JOIN books b ON b.id = bs.book_id " +
      "WHERE bs.book_id = ? AND bs.availability_status = 'available' " +
      "AND (? IS NULL OR bs.source_revision = ?) " +
      "ORDER BY bs.verified_at DESC, bs.id ASC LIMIT 1",
    ).get(bookId, revision ?? null, revision ?? null) as { source_path: string; format: BookFormat; source_revision: string } | undefined;
    if (!source) throw new ReaderError("FILE_NOT_READABLE", "No available source for indexing");

    const { source_path: path, format, source_revision: sourceRevision } = source;
    if (format === "txt") {
      const encoding = new SettingsRepository(db).getTxtEncoding(sourceRevision);
      yield* extract({ bookId, sourceRevision, path, format, encoding }, signal);
      return;
    }

    const preparedPath = resolvePreparedPath(bookId, sourceRevision);
    if (!preparedPath) throw new ReaderError("SOURCE_UNAVAILABLE", "Prepared publication unavailable for indexing");
    yield* extract({ bookId, sourceRevision, path: preparedPath, format: "epub" }, signal);
  };
}
