import type { BookSummary, CollectionSummary } from "../../../../shared/contracts.js";
import { seriesAuthorKey, splitSeriesByAuthor } from "../../../../shared/series-authors.js";

export type SeriesSuggestion = {
  key: string;
  name: string;
  bookIds: string[];
  targetCollectionId: string | null;
  ambiguousBookIds: string[];
  author?: string;
};

type ParsedTitle = {
  key: string;
  name: string;
  volumeLabel: string | null;
  volumeIndex: number | null;
};

const PROMO_TAG = /電子|电子|特典|限定|書籍化|书籍化|漫画化|コミカライズ|web版|网页版|发售|発売|完結|完结/iu;
const EDITION_TAG = /文庫|文库|ノベル|books|出版社|レーベル|特典|電子|电子|限定版/iu;
const CHINESE_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};
const VolumeCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function cleanTitle(value: string): string {
  let title = value.normalize("NFKC").trim();
  for (let index = 0; index < 3; index += 1) {
    const leading = title.match(/^[【\[]([^】\]]+)[】\]]\s*/u);
    if (!leading || !PROMO_TAG.test(leading[1]!)) break;
    title = title.slice(leading[0].length).trim();
  }
  for (let index = 0; index < 2; index += 1) {
    const trailing = title.match(/\s*[（(]([^()（）]+)[)）]\s*$/u);
    if (!trailing || !EDITION_TAG.test(trailing[1]!)) break;
    title = title.slice(0, -trailing[0].length).trim();
  }
  return title;
}

function keyOf(value: string): string {
  return cleanTitle(value).toLocaleLowerCase().replace(/[\s\u3000·・～〜~_:：.,，。!！?？'’"“”「」『』—–-]+/gu, "");
}

function numberOf(value: string): number | null {
  if (/^\d{1,3}$/u.test(value)) return Number(value);
  if (CHINESE_DIGITS[value] !== undefined) return CHINESE_DIGITS[value]!;
  if (value === "十一") return 11;
  if (/^十[一二三四五六七八九]$/u.test(value)) return 10 + CHINESE_DIGITS[value[1]!]!;
  if (/^[一二三四五六七八九]十[一二三四五六七八九]?$/u.test(value)) {
    return CHINESE_DIGITS[value[0]!]! * 10 + (CHINESE_DIGITS[value[2]!] ?? 0);
  }
  return null;
}

export function parseSeriesTitle(title: string): ParsedTitle {
  const cleaned = cleanTitle(title);
  const numbered = [
    /^(.*?)\s*第([零一二三四五六七八九十百千万\d]+)\s*[卷巻册冊部](?:$|[\s:：～〜~（(])/u,
    /^(.*?)\s*(?:vol(?:ume)?\.?\s*)(\d{1,3})(?:$|[\s:：～〜~（(])/iu,
    /^(.*?)[（(](\d{1,3})[)）](?:$|[\s:：～〜~])/u,
    /^(.*?)(?:[\s_:：-]+)(\d{1,3})(?:$|[\s:：～〜~])/u,
    /^(.*?)(\d{1,3})(?:$|[\s～〜~])/u,
  ];
  for (const pattern of numbered) {
    const match = cleaned.match(pattern);
    if (!match) continue;
    const name = match[1]!.trim().replace(/[\s_:：-]+$/u, "");
    const volumeIndex = numberOf(match[2]!);
    if (name.length < 2 || volumeIndex === null || volumeIndex > 200) continue;
    return { key: keyOf(name), name, volumeLabel: match[2]!, volumeIndex };
  }
  const part = cleaned.match(/^(.*?)\s*([上中下])\s*(?:卷|巻|篇)?$/u);
  if (part && part[1]!.trim().length >= 2) {
    const name = part[1]!.trim();
    return { key: keyOf(name), name, volumeLabel: part[2]!, volumeIndex: { 上: 1, 中: 2, 下: 3 }[part[2]!] ?? null };
  }
  return { key: keyOf(cleaned), name: cleaned, volumeLabel: null, volumeIndex: null };
}

type SeriesBook = { book: BookSummary; parsed: ParsedTitle };

function parseBook(book: BookSummary): SeriesBook {
  return { book, parsed: parseSeriesTitle(book.title) };
}

function compareVolumes(left: SeriesBook, right: SeriesBook): number {
  const a = left.parsed;
  const b = right.parsed;
  return VolumeCollator.compare(a.key, b.key) || a.key.localeCompare(b.key)
    || (a.volumeIndex ?? Number.MAX_SAFE_INTEGER) - (b.volumeIndex ?? Number.MAX_SAFE_INTEGER)
    || VolumeCollator.compare(left.book.title, right.book.title) || left.book.id.localeCompare(right.book.id);
}

export function sortBooksByVolume(books: readonly BookSummary[]): BookSummary[] {
  return books.map(parseBook).sort(compareVolumes).map(entry => entry.book);
}

function matchesAuthor(members: readonly SeriesBook[], author: string, authorConflict = false): boolean {
  const memberAuthors = new Set(members.map(({ book }) => seriesAuthorKey(book.author)).filter(Boolean));
  if (memberAuthors.size === 0) return !authorConflict;
  return memberAuthors.size === 1 && (!author || memberAuthors.has(author));
}

export function findSeriesSuggestions(
  books: readonly BookSummary[],
  collections: readonly CollectionSummary[],
): SeriesSuggestion[] {
  const collectionsByKey = new Map<string, Array<{ id: string; members: SeriesBook[] }>>();
  for (const collection of collections) {
    const members = collection.previewBooks.map(parseBook);
    const keys = new Set([keyOf(collection.name), ...members.filter(({ parsed }) => parsed.volumeLabel !== null)
      .map(({ parsed }) => parsed.key)]);
    for (const key of keys) {
      if (!key) continue;
      const targets = collectionsByKey.get(key) ?? [];
      targets.push({ id: collection.id, members: members.filter(({ parsed }) => parsed.key === key) });
      collectionsByKey.set(key, targets);
    }
  }
  const groups = new Map<string, SeriesBook[]>();
  for (const book of books) {
    const entry = parseBook(book);
    const { parsed } = entry;
    if (parsed.key.length < 2) continue;
    const group = groups.get(parsed.key) ?? [];
    group.push(entry);
    groups.set(parsed.key, group);
  }
  const suggestions: SeriesSuggestion[] = [];
  for (const [key, entries] of groups) {
    const authorGroups = splitSeriesByAuthor(entries, ({ book }) => book.author);
    const authorConflict = authorGroups.length > 1;
    for (const group of authorGroups) {
      const numbered = group.find(({ parsed }) => parsed.volumeIndex !== null);
      if (!numbered) continue;
      const author = group.find(({ book }) => seriesAuthorKey(book.author))?.book.author;
      const authorKey = seriesAuthorKey(author);
      const targets = collectionsByKey.get(key)?.filter(({ members }) => matchesAuthor(members, authorKey, authorConflict));
      const target = targets?.length === 1 ? targets[0] : undefined;
      const volumeCounts = new Map<number, number>();
      for (const { parsed } of group) {
        const volume = parsed.volumeIndex;
        if (volume !== null) volumeCounts.set(volume, (volumeCounts.get(volume) ?? 0) + 1);
      }
      if (volumeCounts.size < 2 && !target) continue;
      const existingVolumes = new Set(target?.members.map(({ parsed }) => parsed.volumeIndex));
      const ambiguousBookIds = group.filter(({ parsed }) => parsed.volumeIndex !== null
        && (volumeCounts.get(parsed.volumeIndex)! > 1 || existingVolumes.has(parsed.volumeIndex)))
        .map(({ book }) => book.id);
      suggestions.push({
        key: authorConflict ? `${key}:${authorKey}` : key,
        name: numbered.parsed.name,
        bookIds: group.sort(compareVolumes).map(({ book }) => book.id),
        targetCollectionId: target?.id ?? null,
        ambiguousBookIds,
        ...(authorConflict && author ? { author } : {}),
      });
    }
  }
  return suggestions.sort((left, right) => {
    if (Boolean(left.targetCollectionId) !== Boolean(right.targetCollectionId)) {
      return left.targetCollectionId ? -1 : 1;
    }
    return right.bookIds.length - left.bookIds.length || left.name.localeCompare(right.name);
  });
}

export function suggestCollectionAdditions(
  collection: Pick<CollectionSummary, "name"> & { books?: BookSummary[]; previewBooks?: BookSummary[] },
  libraryBooks: readonly BookSummary[],
): string[] {
  const members = collection.books ?? collection.previewBooks ?? [];
  const memberIds = new Set(members.map((book) => book.id));
  const seriesMembers = new Map<string, SeriesBook[]>([[keyOf(collection.name), []]]);
  for (const entry of members.map(parseBook)) {
    const group = seriesMembers.get(entry.parsed.key) ?? [];
    group.push(entry);
    seriesMembers.set(entry.parsed.key, group);
  }
  return libraryBooks.map(parseBook).filter(({ book, parsed }) => {
    if (memberIds.has(book.id)) return false;
    const group = seriesMembers.get(parsed.key);
    if (!group || !matchesAuthor(group, seriesAuthorKey(book.author))) return false;
    return parsed.volumeIndex !== null
      ? !group.some(({ parsed: member }) => member.volumeIndex === parsed.volumeIndex)
      : group.some(({ parsed: member }) => member.volumeIndex !== null);
  }).sort(compareVolumes).map(({ book }) => book.id);
}
