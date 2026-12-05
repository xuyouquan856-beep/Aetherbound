export const bookMetadataOverrideStatements = [
  `CREATE TABLE book_metadata_overrides (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    keep_title INTEGER NOT NULL CHECK(keep_title IN (0,1)),
    keep_author INTEGER NOT NULL CHECK(keep_author IN (0,1))
  )`,
  // Older releases did not record metadata provenance. Keep established shelf
  // labels, while still extracting metadata for untouched EPUB admissions.
  `INSERT INTO book_metadata_overrides(book_id,keep_title,keep_author)
  SELECT b.id,1,1 FROM books b
  LEFT JOIN book_preparation_jobs j ON j.book_id=b.id
  WHERE b.format='txt' OR b.author IS NOT NULL OR b.updated_at<>b.created_at
    OR j.state='ready'
    OR (j.book_id IS NULL AND EXISTS (
      SELECT 1 FROM book_sources s WHERE s.book_id=b.id AND s.full_content_hash IS NOT NULL
    ))`,
] as const;
