import { useReaderWidth, readerColumnCount } from "./useReaderWidth.js";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import type { CSSProperties, UIEvent } from "react";
import { readingFontFamily, importedFontCss } from "../../../shared/reading-fonts.js";
import { createWheelPagination } from "./wheel-pagination.js";
import type { ChapterContent, ReadingAppearance, ReadingLocationV1, TxtReadingLocationV1 } from "../../../shared/contracts.js";
import { txtBookProgress, createTxtLocator, indexTxtCodePoints, restoreTxtLocator } from "../../../formats/txt/locator.js";
import type { ReaderMark, ReaderSearchResult, ReaderSelection } from "./reading-tools.js";
import { rangeForTextOffsets, textOffsetInBlock } from "./txt-dom-range.js";
import { createTxtCleanup, displayOffset, sourceOffset } from "../../../formats/txt/cleanup.js";
import { ReadingRecordColorSchema, RecordPalette } from "../../../shared/reading-records.js";

type TextBlock = { id: string; text: string; start: number; end: number };

// Dimension properties round to CSS pixels while scroll offsets can be fractional.
const scrollEdgeTolerance = 2;

function countCodePoints(slice: string): number {
  let count = 0;
  for (let index = 0; index < slice.length; index += 1) {
    const code = slice.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < slice.length) {
      const next = slice.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    count += 1;
  }
  return count;
}

function splitBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const expression = /\S[^\r\n]*(?=\r?\n|$)/g;
  let lastCodeUnit = 0;
  let lastCodePoint = 0;
  for (const match of text.matchAll(expression)) {
    const raw = match[0].trim();
    if (!raw) continue;
    const codeUnitStart = (match.index ?? 0) + match[0].indexOf(raw);
    const start = lastCodePoint + countCodePoints(text.slice(lastCodeUnit, codeUnitStart));
    const end = start + countCodePoints(raw);
    lastCodeUnit = codeUnitStart + raw.length;
    lastCodePoint = end;
    blocks.push({ id: `txt-block-${start}`, text: raw, start, end });
  }
  return blocks.length ? blocks : [{ id: "txt-block-0", text, start: 0, end: countCodePoints(text) }];
}

function isHeadingBlock(blockText: string, chapterTitle: string): boolean {
  const cleaned = blockText.replace(/^#+\s*/, "").replace(/[ \t\u3000]+/g, " ").trim();
  if (!cleaned || cleaned.length > 80) return false;
  if (cleaned === chapterTitle) return true;
  return chapterTitle === "正文" && cleaned.length <= 40 && !/[。！？…；.!?;”」』]$/.test(cleaned);
}

type Props = {
  content: ChapterContent;
  appearance: ReadingAppearance;
  restoreLocation: TxtReadingLocationV1 | null;
  chapterCount: number;
  nextChapterTitle?: string | null;
  onLocation(location: TxtReadingLocationV1): void;
  onReady?(): void;
  onBoundary(direction: -1 | 1): void;
  initialEdge: "start" | "end";
  onSelection?(selection: ReaderSelection | null): void;
  onContentClick?(): void;
  onMarkClick?(id: string): void;
};

export type TxtRenditionHandle = {
  scrollPixels(pixels: number): void;
  previousPage(): void;
  nextPage(): void;
  navigateLocation(location: ReadingLocationV1): void;
  clearSelection(): void;
  search(query: string): Promise<ReaderSearchResult[]>;
  setMarks(marks: ReaderMark[]): void;
};

export const TxtRendition = forwardRef<TxtRenditionHandle, Props>(function TxtRendition({
  content,
  appearance,
  restoreLocation,
  chapterCount,
  nextChapterTitle,
  onLocation,
  onReady,
  onBoundary,
  initialEdge,
  onSelection,
  onContentClick,
  onMarkClick,
}, forwardedRef) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentLocationRef = useRef<TxtReadingLocationV1 | null>(null);
  const marksRef = useRef<ReaderMark[]>([]);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const overscrollRef = useRef(0);
  const wheelPagination = useRef(createWheelPagination());
  const blocks = useMemo(() => {
    const clean = createTxtCleanup(content.cleanup);
    const original = splitBlocks(content.text);
    const visible = original.map(block => ({ ...block, ...clean(block.text) })).filter(block => block.text.trim());
    return visible.length ? visible : [{ ...original[0]!, text: "" }];
  }, [content.text, content.cleanup]);
  const blocksById = useMemo(() => new Map(blocks.map(block => [block.id, block])), [blocks]);
  const paragraphs = useMemo(() => blocks.map((block, index) => (
    <p id={block.id} data-txt-block
      data-chapter-heading={index === 0 && isHeadingBlock(block.text, content.chapter.title) ? "true" : undefined}
      key={block.id}>{block.text}</p>
  )), [blocks, content.chapter.title]);
  const points = useMemo(() => indexTxtCodePoints(content.text), [content.text]);
  const paginated = appearance.txtFlow === "paginated";
  const width = useReaderWidth(scrollerRef);
  const columns = readerColumnCount(appearance.txtColumns ?? "single", width, appearance.fontSize);

  function alignToLocation(scroller: HTMLDivElement, offset: number) {
    if (offset >= points.length && points.length > 0) {
      if (paginated) scroller.scrollLeft = scroller.scrollWidth - scroller.clientWidth;
      else scrollToTop(scroller, scroller.scrollHeight - scroller.clientHeight);
      return;
    }
    const range = rangeAt(offset, Math.min(points.length, offset + 1));
    const viewport = scroller.getBoundingClientRect();
    if (paginated) {
      const rectangle = range?.getClientRects?.()[0];
      if (!rectangle || !scroller.clientWidth) return;
      const x = rectangle.left - viewport.left + scroller.scrollLeft;
      scroller.scrollLeft = Math.max(0, Math.floor(x / scroller.clientWidth) * scroller.clientWidth);
      return;
    }
    const rectangle = range?.getBoundingClientRect?.();
    if (rectangle?.height) {
      const anchorY = Math.min(96, Math.max(24, scroller.clientHeight * 0.22));
      scrollToTop(scroller, scroller.scrollTop + rectangle.top + rectangle.height / 2 - viewport.top - anchorY);
    } else {
      range?.startContainer.parentElement?.scrollIntoView?.({ block: "center" });
    }
  }

  function locator(characterOffset: number) {
    return createTxtLocator({
      sourceRevision: content.sourceRevision,
      chapter: content.chapter,
      chapterText: content.text,
      characterOffset,
      points,
      totalProgression: txtBookProgress(content.chapter, characterOffset / Math.max(1, points.length), content.totalCharacters),
    });
  }

  function findBlockForOffset(offset: number) {
    let low = 0;
    let high = blocks.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (blocks[middle]!.end < offset) low = middle + 1;
      else high = middle;
    }
    return blocks[low] ?? blocks.at(-1);
  }

  function rangeAt(start: number, end: number) {
    const scroller = scrollerRef.current;
    if (!scroller) return null;
    const first = findBlockForOffset(start);
    const last = findBlockForOffset(end);
    if (!first || !last) return null;
    const firstNode = scroller.querySelector<HTMLElement>(`#${first.id}`);
    const lastNode = scroller.querySelector<HTMLElement>(`#${last.id}`);
    if (!firstNode || !lastNode) return null;
    const startOffset = displayOffset(first, Math.max(0, Math.min(first.end - first.start, start - first.start)));
    const endOffset = displayOffset(last, Math.max(0, Math.min(last.end - last.start, end - last.start)), true);
    const startRange = rangeForTextOffsets(firstNode, startOffset, startOffset);
    const endRange = rangeForTextOffsets(lastNode, endOffset, endOffset);
    if (!startRange || !endRange) return null;
    const range = document.createRange();
    range.setStart(startRange.startContainer, startRange.startOffset);
    range.setEnd(endRange.endContainer, endRange.endOffset);
    return range;
  }

  function paintMarks(marks: ReaderMark[]) {
    const highlights = (globalThis.CSS as (typeof CSS & { highlights?: Map<string, unknown> }) | undefined)?.highlights;
    if (!highlights || typeof Highlight === "undefined") return;
    for (const color of ReadingRecordColorSchema.options) {
      const ranges = marks.filter((mark) => mark.color === color && mark.location.format === "txt"
        && mark.location.primary.chapterId === content.chapter.id).map((mark) => {
          if (mark.location.format !== "txt") return null;
          const end = mark.endLocation?.format === "txt" ? mark.endLocation.primary.characterOffset : mark.location.primary.characterOffset + 1;
          return rangeAt(mark.location.primary.characterOffset, end);
        }).filter((range): range is Range => !!range);
      if (ranges.length) highlights.set(`reader-${color}`, new Highlight(...ranges));
      else highlights.delete(`reader-${color}`);
    }
  }

  const stepPreviousPage = () => {
    const node = scrollerRef.current;
    if (!node) return;
    if (paginated) {
      if (node.scrollLeft <= scrollEdgeTolerance) {
        onBoundary(-1);
        return;
      }
      node.scrollLeft = Math.max(0, Math.round(node.scrollLeft / node.clientWidth - 1) * node.clientWidth);
      return;
    }
    if (node.scrollTop <= scrollEdgeTolerance) {
      onBoundary(-1);
      return;
    }
    node.scrollTop = Math.max(0, node.scrollTop - node.clientHeight * 0.88);
  };

  const stepNextPage = () => {
    const node = scrollerRef.current;
    if (!node) return;
    if (paginated) {
      const maximum = Math.max(0, node.scrollWidth - node.clientWidth);
      if (node.scrollLeft >= maximum - scrollEdgeTolerance) {
        if (content.chapter.index === chapterCount - 1) onLocation({ ...locator(points.length), endReached: true });
        onBoundary(1);
        return;
      }
      node.scrollLeft = Math.min(maximum, Math.round(node.scrollLeft / node.clientWidth + 1) * node.clientWidth);
      return;
    }
    const maximum = Math.max(0, node.scrollHeight - node.clientHeight);
    if (node.scrollTop >= maximum - scrollEdgeTolerance) {
      if (content.chapter.index === chapterCount - 1) onLocation({ ...locator(points.length), endReached: true });
      onBoundary(1);
      return;
    }
    node.scrollTop = Math.min(maximum, node.scrollTop + node.clientHeight * 0.88);
  };

  useImperativeHandle(forwardedRef, () => ({
    scrollPixels(pixels) {
      const node = scrollerRef.current;
      if (!node || paginated) return;
      if (node.scrollTop >= node.scrollHeight - node.clientHeight - scrollEdgeTolerance) stepNextPage();
      else node.scrollBy({ top: pixels, behavior: "smooth" });
    },
    previousPage: stepPreviousPage,
    nextPage: stepNextPage,
    navigateLocation(location) {
      if (location.format !== "txt" || location.primary.chapterId !== content.chapter.id) return;
      const offset = restoreTxtLocator(content.text, location, points).characterOffset;
      const scroller = scrollerRef.current;
      if (scroller) alignToLocation(scroller, offset);
      currentLocationRef.current = location;
      onLocation(location);
    },
    clearSelection() { window.getSelection()?.removeAllRanges(); onSelection?.(null); },
    async search(query) {
      const needle = query.trim();
      if (!needle) return [];
      const results: ReaderSearchResult[] = [];
      const expression = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
      for (const match of content.text.matchAll(expression)) {
        if (results.length >= 2000) break;
        const index = match.index;
        const start = points.codePointOffsetAt(index);
        const end = points.codePointOffsetAt(index + match[0].length);
        results.push({ id: `${content.chapter.id}:${start}`, text: content.text.slice(Math.max(0, index - 40), index + match[0].length + 40), location: locator(start), endLocation: locator(end) });
      }
      return results;
    },
    setMarks(marks) { marksRef.current = marks; paintMarks(marks); },
  }), [onBoundary, content, chapterCount, points.length, blocks, onSelection, onLocation, paginated]);

  useEffect(() => {
    currentLocationRef.current = restoreLocation?.primary.chapterId === content.chapter.id ? restoreLocation : null;
    overscrollRef.current = 0;
  }, [content.chapter.id, restoreLocation]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (paginated) syncPageExtent(scroller);
    const location = currentLocationRef.current;
    if (!location || location.primary.chapterId !== content.chapter.id) {
      const atEnd = initialEdge === "end";
      const characterOffset = atEnd ? points.length : 0;
      if (paginated) {
        scroller.scrollTop = 0;
        scroller.scrollLeft = atEnd
          ? Math.max(0, scroller.scrollWidth - scroller.clientWidth)
          : 0;
      } else {
        scroller.scrollLeft = 0;
        scrollToTop(scroller, atEnd ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0);
      }
      const start = createTxtLocator({
        sourceRevision: content.sourceRevision,
        chapter: content.chapter,
        chapterText: content.text,
        characterOffset,
        points,
        totalProgression: txtBookProgress(content.chapter, (atEnd ? 1 : 0), content.totalCharacters),
      });
      currentLocationRef.current = start;
      onLocation(start);
      return;
    }
    alignToLocation(scroller, restoreTxtLocator(content.text, location, points).characterOffset);
  }, [appearance.firstLineIndent, appearance.fontFamily, appearance.systemFont, appearance.customFontId, appearance.cjkFont, appearance.cjkCustomFontId, appearance.fontWeight, appearance.textAlign, appearance.wordSpacing, appearance.fontSize, appearance.letterSpacing, appearance.lineHeight, appearance.measure, appearance.paragraphSpacing, paginated, columns, blocks, chapterCount, content.chapter, content.sourceRevision, content.text, initialEdge, onLocation, points]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    let previousWidth = scroller.clientWidth;
    let previousHeight = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === previousWidth && scroller.clientHeight === previousHeight) return;
      previousWidth = scroller.clientWidth;
      previousHeight = scroller.clientHeight;
      if (paginated) syncPageExtent(scroller);
      const location = currentLocationRef.current;
      if (location?.primary.chapterId !== content.chapter.id) return;
      alignToLocation(scroller, restoreTxtLocator(content.text, location, points).characterOffset);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [content, blocks, points.length, paginated]);

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts?.addEventListener) return;
    const reflow = () => {
      const node = scrollerRef.current;
      const location = currentLocationRef.current;
      if (!node || location?.primary.chapterId !== content.chapter.id) return;
      if (paginated) syncPageExtent(node);
      alignToLocation(node, restoreTxtLocator(content.text, location, points).characterOffset);
      paintMarks(marksRef.current);
    };
    fonts.addEventListener("loadingdone", reflow);
    return () => fonts.removeEventListener("loadingdone", reflow);
  }, [content, blocks, paginated]);

  useEffect(() => {
    paintMarks(marksRef.current);
    return () => {
      const highlights = (globalThis.CSS as (typeof CSS & { highlights?: Map<string, unknown> }) | undefined)?.highlights;
      for (const color of ReadingRecordColorSchema.options) highlights?.delete(`reader-${color}`);
    };
  }, [content.chapter.id, blocks, appearance.fontFamily, appearance.systemFont, appearance.customFontId, appearance.cjkFont, appearance.cjkCustomFontId, appearance.fontWeight, appearance.textAlign, appearance.wordSpacing, appearance.fontSize]);

  useEffect(() => {
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => onReady?.());
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, [
    appearance.fontSize,
    appearance.fontFamily, appearance.systemFont, appearance.customFontId, appearance.cjkFont, appearance.cjkCustomFontId, appearance.fontWeight, appearance.textAlign, appearance.wordSpacing,
    appearance.firstLineIndent,
    appearance.letterSpacing,
    appearance.lineHeight,
    appearance.measure,
    appearance.paragraphSpacing,
    content.chapter.id,
    content.sourceRevision,
    onReady,
  ]);

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    const characterOffset = characterOffsetAtViewport(node, blocks, blocksById, paginated);
    const progression = points.length ? characterOffset / points.length : 0;
    const location = createTxtLocator({
      sourceRevision: content.sourceRevision,
      chapter: content.chapter,
      chapterText: content.text,
      characterOffset,
      points,
      totalProgression: txtBookProgress(content.chapter, progression, content.totalCharacters),
    });
    currentLocationRef.current = location;
    onLocation(location);
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const node = event.currentTarget;
    if (paginated) {
      const direction = wheelPagination.current(event);
      if (direction > 0) stepNextPage();
      else if (direction < 0) stepPreviousPage();
      return;
    }
    const maximum = Math.max(0, node.scrollHeight - node.clientHeight);
    if (event.deltaY > 0 && node.scrollTop >= maximum - scrollEdgeTolerance) {
      overscrollRef.current = Math.max(0, overscrollRef.current) + event.deltaY;
      if (overscrollRef.current >= 110) {
        overscrollRef.current = 0;
        if (content.chapter.index === chapterCount - 1) onLocation({ ...locator(points.length), endReached: true });
        onBoundary(1);
      }
    } else if (event.deltaY < 0 && node.scrollTop <= scrollEdgeTolerance) {
      overscrollRef.current = Math.min(0, overscrollRef.current) + event.deltaY;
      if (overscrollRef.current <= -110) {
        overscrollRef.current = 0;
        onBoundary(-1);
      }
    } else {
      overscrollRef.current = 0;
    }
  }

  function handleSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) { onSelection?.(null); return; }
    const range = selection.getRangeAt(0);
    const article = scrollerRef.current?.querySelector(".txt-rendition");
    if (!article?.contains(range.startContainer) || !article.contains(range.endContainer)) return;
    const first = (range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement)?.closest<HTMLElement>("[data-txt-block]");
    const last = (range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer as Element : range.endContainer.parentElement)?.closest<HTMLElement>("[data-txt-block]");
    const firstBlock = first && blocksById.get(first.id);
    const lastBlock = last && blocksById.get(last.id);
    if (!first || !last || !firstBlock || !lastBlock) return;
    const start = firstBlock.start + sourceOffset(firstBlock, textOffsetInBlock(first, range.startContainer, range.startOffset));
    const end = lastBlock.start + sourceOffset(lastBlock, textOffsetInBlock(last, range.endContainer, range.endOffset), true);
    if (end <= start) return;
    const rectangle = range.getBoundingClientRect();
    onSelection?.({ text: selection.toString(), location: locator(start), endLocation: locator(end), rect: {
      x: rectangle.x, y: rectangle.y, width: rectangle.width, height: rectangle.height,
    } });
  }

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    const start = pointerStartRef.current;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return;
    if (window.getSelection()?.toString().trim()) return;
    const target = event.target as Element;
    if (target.closest("a[href], button")) return;
    const marked = marksRef.current.find((mark) => {
      if (mark.location.format !== "txt" || mark.location.primary.chapterId !== content.chapter.id) return false;
      const end = mark.endLocation?.format === "txt" ? mark.endLocation.primary.characterOffset : mark.location.primary.characterOffset + 1;
      const range = rangeAt(mark.location.primary.characterOffset, end);
      return [...(range?.getClientRects() ?? [])].some((rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom);
    });
    if (marked) onMarkClick?.(marked.id);
    else onContentClick?.();
  }

  const style = {
    "--reader-font-size": `${appearance.fontSize}px`,
    "--reader-line-height": String(appearance.lineHeight),
    "--reader-measure": `${appearance.measure}px`,
    "--reader-font-family": readingFontFamily(appearance),
    "--reader-font-weight": String(appearance.fontWeight ?? 400),
    "--reader-text-align": appearance.textAlign ?? "start",
    "--reader-word-spacing": `${appearance.wordSpacing ?? 0}em`,
    "--reader-paragraph-spacing": `${appearance.paragraphSpacing}em`,
    "--reader-first-line-indent": appearance.firstLineIndent === "two-em" ? "2em" : "0",
    "--reader-letter-spacing": `${appearance.letterSpacing}em`,
    "--reader-columns": String(columns),
  } as CSSProperties;

  return (
    <div
      className="reading-scroller"
      data-testid="reading-scroller"
      data-flow={paginated ? "paginated" : "scrolled"}
      data-columns={columns}
      ref={scrollerRef}
      onScroll={handleScroll}
      onWheel={handleWheel}
      onPointerDown={(event) => { pointerStartRef.current = { x: event.clientX, y: event.clientY }; }}
      onPointerUp={handleSelection}
      onKeyUp={handleSelection}
      onClick={handleClick}
    >
      <style>{ReadingRecordColorSchema.options.map(color => `::highlight(reader-${color}){background:${RecordPalette[color].hex}66}`).join(" ")}</style>
      <style>{importedFontCss(appearance)}</style>
      <article className="txt-rendition" aria-label="正文" style={style}>
        {paragraphs}
        {!paginated && nextChapterTitle && (
          <footer className="txt-chapter-footer">
            <button type="button" className="txt-next-chapter" onClick={() => onBoundary(1)}>
              继续阅读：{nextChapterTitle}
            </button>
          </footer>
        )}
      </article>
    </div>
  );
});

function scrollToTop(scroller: HTMLDivElement, top: number) {
  if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top, behavior: "instant" });
  else scroller.scrollTop = top;
}

/** Pad the last spread to a complete viewport so it shares the same alignment. */
function syncPageExtent(scroller: HTMLDivElement) {
  const last = scroller.querySelector("[data-txt-block]:last-child");
  const width = scroller.clientWidth;
  if (!last || !width) return;
  const origin = scroller.getBoundingClientRect().left - scroller.scrollLeft;
  const end = Array.from(last.getClientRects()).reduce((right, rect) => Math.max(right, rect.right - origin), 0);
  scroller.style.setProperty("--txt-page-extent", `${Math.max(1, Math.ceil(end / width)) * width}px`);
}

function characterOffsetAtViewport(scroller: HTMLDivElement, blocks: TextBlock[], blocksById: ReadonlyMap<string, TextBlock>, paginated: boolean) {
  const scrollerRect = scroller.getBoundingClientRect();
  const article = scroller.querySelector<HTMLElement>(".txt-rendition");
  const articleRect = article?.getBoundingClientRect();
  if (paginated && article) {
    const inset = Number.parseFloat(getComputedStyle(article).paddingLeft) || 0;
    const startX = scrollerRect.left + inset;
    const first = document.caretPositionFromPoint?.(startX + 2, scrollerRect.top + (Number.parseFloat(getComputedStyle(article).paddingTop) || 0) + 4);
    const node = first?.offsetNode;
    const paragraph = node?.parentElement?.closest<HTMLElement>("[data-txt-block]");
    const block = paragraph ? blocksById.get(paragraph.id) : undefined;
    if (node && block && first && node.nodeType === Node.TEXT_NODE) {
      return block.start + sourceOffset(block, countCodePoints(node.textContent?.slice(0, first.offset) ?? ""));
    }
    const firstVisible = firstBlockAfter(blocks, (block) => {
      const element = scroller.ownerDocument.getElementById(block.id);
      const rects = element?.getClientRects();
      return (rects?.[rects.length - 1]?.right ?? -Infinity) > startX;
    });
    if (firstVisible) return firstVisible.start;
  }
  const x = articleRect ? articleRect.left + Math.min(24, Math.max(4, articleRect.width / 4)) : scrollerRect.left + 24;
  const y = scrollerRect.top + Math.min(96, Math.max(24, scroller.clientHeight * 0.22));
  const caret = document.caretPositionFromPoint?.(x, y);
  if (caret) {
    const element = caret.offsetNode.nodeType === Node.ELEMENT_NODE
      ? (caret.offsetNode as Element)
      : caret.offsetNode.parentElement;
    const paragraph = element?.closest<HTMLElement>("[data-txt-block]");
    const block = paragraph ? blocksById.get(paragraph.id) : undefined;
    if (block && caret.offsetNode.nodeType === Node.TEXT_NODE) {
      const codeUnits = caret.offsetNode.textContent?.slice(0, caret.offset) ?? "";
      return Math.min(block.end, block.start + sourceOffset(block, countCodePoints(codeUnits)));
    }
    if (block) return block.start;
  }
  const visible = firstBlockAfter(blocks, (block) => {
    const rectangle = scroller.ownerDocument.getElementById(block.id)?.getBoundingClientRect();
    return rectangle ? rectangle.bottom > scrollerRect.top + 32 : false;
  });
  return visible?.start ?? blocks[0]?.start ?? 0;
}

function firstBlockAfter(blocks: TextBlock[], matches: (block: TextBlock) => boolean) {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (matches(blocks[middle]!)) high = middle;
    else low = middle + 1;
  }
  return blocks[low];
}
