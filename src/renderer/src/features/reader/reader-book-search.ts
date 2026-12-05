import type { ChapterContent, ChapterSummary } from "../../../../shared/contracts.js";
import { txtBookProgress, createTxtLocator } from "../../../../formats/txt/locator.js";
import type { ReaderSearchResult } from "../../renditions/reading-tools.js";

/** Read chapters sequentially, yielding between them; never load the entire book at once. */
export async function searchTxtBook(
  bookId: string,
  chapters: ChapterSummary[],
  getChapter: (bookId: string, chapterId: string) => Promise<ChapterContent>,
  query: string,
  isCurrent = () => true,
): Promise<ReaderSearchResult[]> {
  const needle = query.trim();
  if (!needle) return [];
  const expression = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const results: ReaderSearchResult[] = [];
  for (const chapter of chapters) {
    if (!isCurrent()) return [];
    const content = await getChapter(bookId, chapter.id);
    if (!isCurrent()) return [];
    let points: string[] | null = null;
    let lastCodeUnit = 0;
    let lastCodePoint = 0;
    for (const match of content.text.matchAll(expression)) {
      const found = match.index;
      const end = found + match[0].length;
      const chapterPoints = (points ??= [...content.text]);
      const offset = lastCodePoint + [...content.text.slice(lastCodeUnit, found)].length;
      lastCodeUnit = found;
      lastCodePoint = offset;
      const makeLocation = (characterOffset: number) => createTxtLocator({
        sourceRevision: content.sourceRevision,
        chapter,
        chapterText: content.text,
        characterOffset,
        points: chapterPoints,
        totalProgression: txtBookProgress(chapter, characterOffset / Math.max(1, chapterPoints.length), content.totalCharacters),
      });
      results.push({
        id: `${chapter.id}:${offset}`,
        text: `${chapter.title} · ${content.text.slice(Math.max(0, found - 35), end + 65)}`,
        location: makeLocation(offset),
        endLocation: makeLocation(offset + [...match[0]].length),
      });
      if (results.length >= 200) break;
    }
    if (results.length >= 200) break;
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return results;
}
