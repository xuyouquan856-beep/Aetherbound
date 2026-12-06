import type { ChapterSummary, TxtReadingLocationV1 } from "../../shared/contracts.js";

type CreateInput = {
  sourceRevision: string;
  chapter: ChapterSummary;
  chapterText: string;
  characterOffset: number;
  totalProgression?: number;
  points?: Pick<readonly string[], "length" | "slice">;
};

const checkpointSize = 1024;

export function indexTxtCodePoints(text: string) {
  const checkpoints = [0];
  let length = 0;
  let units = 0;
  for (const point of text) {
    length++;
    units += point.length;
    if (length % checkpointSize === 0) checkpoints.push(units);
  }
  function codeUnitAt(offset: number) {
    const bounded = Math.min(length, Math.max(0, offset));
    const checkpoint = Math.floor(bounded / checkpointSize);
    let unit = checkpoints[checkpoint]!;
    for (let point = checkpoint * checkpointSize; point < bounded; point++) {
      unit += text.codePointAt(unit)! > 0xffff ? 2 : 1;
    }
    return unit;
  }
  function codePointOffsetAt(offset: number) {
    const bounded = Math.min(text.length, Math.max(0, offset));
    let low = 0;
    let high = checkpoints.length;
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      if (checkpoints[middle]! <= bounded) low = middle;
      else high = middle;
    }
    let unit = checkpoints[low]!;
    let point = low * checkpointSize;
    while (unit < bounded) {
      const next = unit + (text.codePointAt(unit)! > 0xffff ? 2 : 1);
      if (next > bounded) break;
      unit = next;
      point++;
    }
    return point;
  }
  return {
    length,
    slice(start = 0, end = length) {
      return Array.from(text.slice(codeUnitAt(start), codeUnitAt(end)));
    },
    codeUnitAt,
    codePointOffsetAt,
  };
}

export function createTxtLocator(input: CreateInput): TxtReadingLocationV1 {
  const points = input.points ?? [...input.chapterText];
  const offset = Math.max(0, Math.min(points.length, input.characterOffset));
  const exact = points.slice(offset, offset + 16).join("");
  const exactLength = Math.min(16, Math.max(0, points.length - offset));
  return {
    locatorVersion: 1,
    sourceRevision: input.sourceRevision,
    format: "txt",
    primary: { kind: "txt", chapterId: input.chapter.id, characterOffset: offset },
    progression: { resource: points.length ? offset / points.length : 0, total: input.totalProgression },
    text: {
      exact,
      prefix: points.slice(Math.max(0, offset - 32), offset).join(""),
      suffix: points.slice(offset + exactLength, offset + exactLength + 32).join(""),
    },
  };
}

export function restoreTxtLocator(chapterText: string, locator: TxtReadingLocationV1, points = indexTxtCodePoints(chapterText)) {
  const { exact, prefix, suffix } = locator.text;
  const offset = Math.min(locator.primary.characterOffset, points.length);
  const exactLength = [...exact].length;
  if (exact && chapterText.startsWith(exact, points.codeUnitAt(offset))) {
    return { status: "exact" as const, characterOffset: offset };
  }
  const target = locator.progression.resource * points.length;
  let codeUnit = 0;
  let characterOffset = 0;
  let best: { offset: number; distance: number; contextual: boolean } | undefined;
  // Matches arrive in document order, so each code point is counted at most once.
  for (let hit = exact ? chapterText.indexOf(exact) : -1; hit >= 0; hit = chapterText.indexOf(exact, hit + exact.length)) {
    while (codeUnit < hit) {
      codeUnit += chapterText.codePointAt(codeUnit)! > 0xffff ? 2 : 1;
      characterOffset++;
    }
    if (codeUnit !== hit) continue;
    const contextual = chapterText.endsWith(prefix, hit) && chapterText.startsWith(suffix, hit + exact.length);
    if (!contextual && exactLength < 4) continue;
    const distance = Math.abs(characterOffset - target);
    if (!best || (contextual && !best.contextual) || (contextual === best.contextual && distance < best.distance)) {
      best = { offset: characterOffset, distance, contextual };
    }
  }
  return best
    ? { status: "quote" as const, characterOffset: best.offset }
    : { status: "progression" as const, characterOffset: Math.round(target) };
}

type ChapterText = { chapter: ChapterSummary; text: string };

export function resolveTxtChapterLayout(
  chapters: ChapterSummary[],
  text: string,
  locator: TxtReadingLocationV1,
  sourceRevision: string,
) {
  const previousIndex = locator.sourceRevision === sourceRevision
    ? chapters.findIndex(chapter => chapter.id === locator.primary.chapterId)
    : -1;
  if (previousIndex >= 0) {
    // A retained ID identifies the original chapter start even when its end has moved.
    let offset = locator.primary.characterOffset;
    for (let index = previousIndex; index < chapters.length; index++) {
      const chapter = chapters[index]!;
      const chapterText = text.slice(chapter.startOffset, chapter.endOffset);
      const points = indexTxtCodePoints(chapterText);
      if (offset < points.length || (offset === points.length && (!locator.text.exact || index === chapters.length - 1))) {
        const resource = offset / Math.max(1, points.length);
        const location = createTxtLocator({
          chapter, chapterText, sourceRevision, points, characterOffset: offset,
          totalProgression: txtBookProgress(chapter, resource, text.length),
        });
        return { approximate: false, location: { ...location, ...(locator.endReached && { endReached: true as const }) } };
      }
      offset -= points.length;
    }
  }
  return resolveTxtRevision(chapters.map(chapter => ({
    chapter, text: text.slice(chapter.startOffset, chapter.endOffset),
  })), locator, sourceRevision);
}

export function resolveTxtRevision(chapters: ChapterText[], locator: TxtReadingLocationV1, sourceRevision: string) {
  if (!chapters.length) throw new Error("Cannot reanchor a TXT location without chapters.");
  const length = chapters.at(-1)!.chapter.endOffset;
  const target = Math.round((locator.progression.total ?? 0) * length);
  const fallback = chapters.find(item => item.chapter.endOffset > target) ?? chapters.at(-1)!;
  let selected = fallback;
  let offset = Math.max(0, Math.min(fallback.text.length, target - fallback.chapter.startOffset));
  let bestScore = -1;
  let ties = 0;
  const { exact, prefix, suffix } = locator.text;
  for (const item of chapters) {
    if (!exact) break;
    for (let hit = item.text.indexOf(exact); hit >= 0; hit = item.text.indexOf(exact, hit + 1)) {
      let before = 0;
      let after = 0;
      while (before < prefix.length && prefix[prefix.length - 1 - before] === item.text[hit - 1 - before]) before++;
      while (after < suffix.length && suffix[after] === item.text[hit + exact.length + after]) after++;
      const score = before + after;
      if (score < bestScore) continue;
      if (score > bestScore) ties = 0;
      ties++;
      if (ties === 1 || Math.abs(item.chapter.startOffset + hit - target) < Math.abs(selected.chapter.startOffset + offset - target)) {
        selected = item;
        offset = hit;
      }
      bestScore = score;
    }
  }
  const points = indexTxtCodePoints(selected.text);
  const characterOffset = [...selected.text.slice(0, offset)].length;
  return {
    approximate: ties !== 1 || (bestScore === 0 && [...exact].length < 4),
    location: createTxtLocator({
      chapter: selected.chapter, chapterText: selected.text, sourceRevision, points, characterOffset,
      totalProgression: txtBookProgress(selected.chapter, characterOffset / Math.max(1, points.length), length),
    }),
  };
}

export function reanchorTxtLocation(chapters: ChapterText[], locator: TxtReadingLocationV1, revision: string) {
  return resolveTxtRevision(chapters, locator, revision).location;
}

// Chapter boundaries use UTF-16 offsets. Within a chapter, locators use Unicode code points.
export function txtBookProgress(chapter: ChapterSummary, fraction: number, totalCharacters: number) {
  return Math.min(1, (chapter.startOffset + fraction * (chapter.endOffset - chapter.startOffset)) / Math.max(1, totalCharacters));
}
