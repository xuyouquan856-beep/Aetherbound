export const bookDetailStatements = [
  `CREATE TABLE book_primary_series (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    series_id TEXT REFERENCES series(id) ON DELETE SET NULL
  )`,
  "CREATE INDEX series_books_book_idx ON series_books(book_id)",
  `CREATE TABLE book_tags (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    tags_json TEXT NOT NULL CHECK(json_valid(tags_json) AND json_type(tags_json)='array')
  )`,
  `CREATE TABLE book_custom_covers (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    cover_id TEXT NOT NULL,
    image BLOB NOT NULL
  )`,
] as const;
