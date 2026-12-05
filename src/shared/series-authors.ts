export function seriesAuthorKey(author: string | null | undefined): string {
  return author?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase() ?? "";
}

export function splitSeriesByAuthor<T>(entries: T[], getAuthor: (entry: T) => string | null | undefined): T[][] {
  const knownAuthors = new Map<string, T[]>();
  for (const entry of entries) {
    const key = seriesAuthorKey(getAuthor(entry));
    if (!key) continue;
    const existing = knownAuthors.get(key);
    if (existing) existing.push(entry);
    else knownAuthors.set(key, [entry]);
  }
  // Once distinct authors are known, an unattributed volume needs manual assignment.
  return knownAuthors.size > 1 ? [...knownAuthors.values()] : [entries];
}
