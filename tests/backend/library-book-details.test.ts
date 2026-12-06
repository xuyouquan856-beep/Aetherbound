import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CollectionService } from "../../src/backend/library/collection-service.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";
import { MAX_EPUB_COVER_BYTES } from "../../src/formats/epub/cover.js";

async function withLibrary(run: (fixture: {
  library: LibraryService;
  opened: ReturnType<typeof openDatabase>;
  addBook(title: string): ReturnType<LibraryService["importTxt"]>;
}) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "reader-book-details-"));
  const opened = openDatabase(root);
  const library = new LibraryService(opened.db, root);
  try {
    await run({
      library,
      opened,
      async addBook(title) {
        const path = join(root, title + ".txt");
        await writeFile(path, title + "\n\nText.");
        return library.importTxt(path);
      },
    });
  } finally {
    opened.close();
    await rm(root, { recursive: true, force: true });
  }
}

describe("book details", () => {
  it("uses existing series membership and locks it without overwriting volume details", () => withLibrary(async ({ library, opened, addBook }) => {
    const book = await addBook("Book");
    const collections = new CollectionService(opened.db);
    const primary = collections.createSeries("Primary");
    const other = collections.createSeries("Other");
    collections.addBookToSeries(primary.id, book.id, { volumeIndex: 2, volumeLabel: "Book II", source: "automatic", confidence: 0.8 });
    collections.addBookToSeries(other.id, book.id, { volumeIndex: 3, source: "manual", confidence: 1 });

    expect(library.updateBookMetadata(book.id, { title: book.title, author: null, seriesName: "Primary" })).toMatchObject({ seriesName: "Primary" });
    expect(collections.getSeries(primary.id)?.books[0]).toMatchObject({ volumeIndex: 2, volumeLabel: "Book II", manualLock: 1 });
    expect(library.updateBookMetadata(book.id, { title: book.title, author: null, seriesName: "New primary" })).toMatchObject({ seriesName: "New primary" });
    expect(library.updateBookMetadata(book.id, { title: book.title, author: null, seriesName: null })).toMatchObject({ seriesName: null });
    expect(collections.getSeries(primary.id)?.books[0]).toMatchObject({ bookId: book.id, volumeIndex: 2, volumeLabel: "Book II" });
    expect(collections.getSeries(other.id)?.books[0]).toMatchObject({ bookId: book.id, volumeIndex: 3 });
  }));

  it("normalizes tags and rolls back an invalid batch", () => withLibrary(async ({ library, addBook }) => {
    const first = await addBook("First");
    const second = await addBook("Second");
    library.updateBookMetadata(first.id, { title: first.title, author: null, tags: [" Ａ ", "A"] });
    library.updateBookTags([first.id, second.id], ["B"], "add");
    expect(library.getBook(first.id).tags).toEqual(["A", "B"]);
    expect(library.getBook(second.id).tags).toEqual(["B"]);
    expect(() => library.updateBookTags([first.id, "missing"], ["B"], "remove")).toThrow();
    expect(library.getBook(first.id).tags).toEqual(["A", "B"]);
    library.updateBookTags([first.id, second.id], ["B"], "remove");
    expect(library.getBook(first.id).tags).toEqual(["A"]);
    expect(library.getBook(second.id).tags).toBeUndefined();
  }));

  it("serves valid custom TXT covers by versioned key and discards stale keys", () => withLibrary(async ({ library, addBook }) => {
    const book = await addBook("Book");
    const cover = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XEtcAAAAASUVORK5CYII=", "base64");
    expect(() => library.setCustomCover(book.id, new Uint8Array([1, 2, 3]))).toThrow();
    const oversized = Buffer.alloc(MAX_EPUB_COVER_BYTES + 1);
    cover.copy(oversized);
    expect(() => library.setCustomCover(book.id, oversized)).toThrow();

    const firstUrl = library.setCustomCover(book.id, cover).coverUrl!;
    const key = new URL(firstUrl).pathname.split("/")[2]!;
    expect(firstUrl).toMatch(/\/custom-cover$/);
    expect(library.getCustomCover(book.id, key)).toEqual(cover);
    expect((await library.listBooks())[0]?.coverUrl).toBe(firstUrl);

    const replacement = library.setCustomCover(book.id, cover).coverUrl!;
    expect(replacement).not.toBe(firstUrl);
    expect(library.getCustomCover(book.id, key)).toBeNull();
    expect(library.clearCustomCover(book.id).coverUrl).toBeNull();
    expect(library.getCustomCover(book.id, new URL(replacement).pathname.split("/")[2]!)).toBeNull();
  }));
});
