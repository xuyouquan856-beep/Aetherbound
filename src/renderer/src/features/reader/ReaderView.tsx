import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReaderErrorCode } from "../../../../shared/errors.js";
import type { CSSProperties } from "react";
import type {
  BookDetails,
  ChapterContent,
  EpubBookDetails,
  EpubReadingLocationV1,
  KeyBinding,
  ReaderApi,
  ReaderCommandId,
  ReaderShortcutProfileV1,
  ReadingAppearance,
  ReadingLocationV1,
  TocNode,
  TxtBookDetails,
  TxtReadingLocationV1,
} from "../../../../shared/contracts.js";
import { isTxtBookDetails } from "../../../../shared/contracts.js";
import { readerCanvasColor, readerDimmingOpacity } from "../../../../shared/window-title-bar.js";
import { createTxtLocator } from "../../../../formats/txt/locator.js";
import { InlineNotice } from "../../components/InlineNotice.js";
import { describeReaderError, type ReaderNoticeModel } from "../../errors/public-error.js";
import { EpubRendition, type EpubRenditionHandle } from "../../renditions/EpubRendition.js";
import type { EpubRunnerPhase } from "../../epub-runner/protocol.js";
import { TxtRendition, type TxtRenditionHandle } from "../../renditions/TxtRendition.js";
import { AppearancePanel } from "./AppearancePanel.js";
import { ChapterSidebar } from "./ChapterSidebar.js";
import { EpubImageGalleryPanel } from "./EpubImageGalleryPanel.js";
import { isReaderEditingTarget } from "./reader-shortcuts.js";
import { ReaderHintLayer } from "./ReaderHintLayer.js";
import { useReaderShortcuts } from "./useReaderShortcuts.js";
import { useReaderPreferences } from "./useReaderPreferences.js";
import { useReaderTitleBar } from "./useReaderTitleBar.js";

import { useReaderWorkspace } from "./useReaderWorkspace.js";
import { useReadingTime } from "./useReadingTime.js";
import { useAutoScroll } from "./useAutoScroll.js";
import { ReaderSidebar } from "./ReaderSidebar.js";
import { ReaderTools } from "./ReaderTools.js";
import { RemoteProgressToast } from "./RemoteProgressToast.js";
import { searchTxtBook } from "./reader-book-search.js";

type Props = {
  api: ReaderApi;
  details: BookDetails;
  appearance: ReadingAppearance;
  shortcuts: ReaderShortcutProfileV1;
  onAppearanceChange(next: ReadingAppearance): void;
  onShortcutsChange(next: ReaderShortcutProfileV1): void;
  active?: boolean;
  titleBarVisible?: boolean;
  reducedMotion?: boolean;
  onReady?(): void;
  onOpenError?(error: ReaderNoticeModel): void;
  onOpenPhase?(phase: "rendition-mounted" | EpubRunnerPhase): void;
  onSuspend?(): void;
  onBack(): void;
  initialLocation?: ReadingLocationV1 | null;
  onLocationConsumed?(): void;
  initialSearchTarget?: { query: string; unitIndex: number } | null;
  onSearchTargetConsumed?(): void;
};

export function ReaderView(props: Props) {
  const runtime = useReadingTime(props.api, props.details.book.id, props.details.sessionId, props.active !== false);
  const onOpenPhaseRef = useRef<Props["onOpenPhase"]>(props.onOpenPhase);
  onOpenPhaseRef.current = props.onOpenPhase;
  useEffect(() => {
    onOpenPhaseRef.current?.("rendition-mounted");
  }, []);
  return isTxtBookDetails(props.details)
    ? <TxtReaderView {...props} details={props.details} runtime={runtime} />
    : <EpubReaderView {...props} details={props.details} runtime={runtime} />;
}

function brightnessStyle(appearance: ReadingAppearance): CSSProperties {
  return {
    "--reader-dim": String(readerDimmingOpacity(appearance.brightness)),
  } as CSSProperties;
}

function nextBrightness(appearance: ReadingAppearance, direction: 1 | -1): ReadingAppearance {
  return {
    ...appearance,
    brightness: Math.max(30, Math.min(100, appearance.brightness + direction * 5)),
  };
}

function TxtReaderView({
  runtime,
  api,
  details,
  appearance,
  shortcuts,
  onAppearanceChange,
  onShortcutsChange,
  active = true,
  titleBarVisible = false,
  onReady,
  onSuspend,
  onBack,
  initialLocation,
  onLocationConsumed,
  initialSearchTarget,
  onSearchTargetConsumed,
}: Omit<Props, "details"> & { details: TxtBookDetails; runtime: ReturnType<typeof useReadingTime> }) {
  const rendition = useRef<TxtRenditionHandle>(null);
  const seekSequence = useRef(0);
  const requestedLocation = initialLocation?.format === "txt"
    && initialLocation.sourceRevision === details.sourceRevision
    && details.chapters.some(chapter => chapter.id === initialLocation.primary.chapterId)
    ? initialLocation
    : details.savedLocation;
  const [confirmResume, setConfirmResume] = useState(!!details.approximateResume);
  const candidate = useRef(requestedLocation);
  const [targetLocation, setTargetLocation] = useState<TxtReadingLocationV1 | null>(requestedLocation);
  const searchChapterId = initialSearchTarget ? details.chapters[initialSearchTarget.unitIndex]?.id : undefined;
  const initialId = searchChapterId
    ?? (requestedLocation
      && details.chapters.some((item) => item.id === requestedLocation?.primary.chapterId)
      ? requestedLocation.primary.chapterId
      : details.chapters[0]?.id);
  const [chapterId, setChapterId] = useState(initialId);
  const [content, setContent] = useState<ChapterContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialEdge, setInitialEdge] = useState<"start" | "end">("start");
  const [progress, setProgress] = useState<number | undefined>(details.savedLocation?.progression.total);
  const { queue, visibleAppearance, layoutAppearance, hasBookOverride, setBookOverrideEnabled, updateAppearance, leaveReader, updateShortcuts, settingsError } = useReaderPreferences({
    api, bookId: details.book.id, sessionId: details.sessionId, appearance, onAppearanceChange, onShortcutsChange, onSuspend, onBack,
  });
  useReaderTitleBar(api, titleBarVisible, { format: "txt", theme: visibleAppearance.theme, brightness: visibleAppearance.brightness });
  const tools = useReaderWorkspace({ api, book: details.book, sourceRevision: details.sourceRevision, active,
    hasLocation: location => location.format === "txt" && details.chapters.some(chapter => chapter.id === location.primary.chapterId),
    navigate: location => {
      if (location.format !== "txt") return;
      seekSequence.current++;
      setTargetLocation(location);
      if (location.primary.chapterId === chapterId) rendition.current?.navigateLocation(location);
      else { setInitialEdge("start"); setChapterId(location.primary.chapterId); }
    },
    clearSelection: () => rendition.current?.clearSelection(),
    setMarks: marks => rendition.current?.setMarks(marks),
    search: (query, isCurrent) => searchTxtBook(details.book.id, details.chapters, api.reader.getChapter, query, isCurrent),
  });
  const { panel: openPanel, setPanel: setOpenPanel, appearanceOpen, setAppearanceOpen } = tools;
  const autoScroll = useAutoScroll(active && !openPanel && !appearanceOpen && !tools.selection && progress !== 1
    && (layoutAppearance.txtFlow ?? "scrolled") === "scrolled",
    pixels => rendition.current?.scrollPixels(pixels),
    openPanel || appearanceOpen ? "请先收起侧栏" : tools.selection ? "请先取消选文" : (layoutAppearance.txtFlow ?? "scrolled") !== "scrolled" ? "请先切换为滚动阅读" : progress === 1 ? "已到书末" : "");
  useEffect(() => {
    if (!initialLocation) return;
    tools.jump(initialLocation);
    onLocationConsumed?.();
  }, [initialLocation, onLocationConsumed, tools.jump]);
  useEffect(() => {
    if (!initialSearchTarget) return;
    const preferredChapterId = details.chapters[initialSearchTarget.unitIndex]?.id;
    void tools.searchAndJump(initialSearchTarget.query, preferredChapterId);
    onSearchTargetConsumed?.();
  }, [details.chapters, initialSearchTarget, onSearchTargetConsumed, tools.searchAndJump]);
  const handleReady = useCallback(() => { tools.applyMarks(); onReady?.(); }, [tools.applyMarks, onReady]);

  const chapterIndex = useMemo(
    () => details.chapters.findIndex((chapter) => chapter.id === chapterId),
    [chapterId, details.chapters],
  );

  useEffect(() => {
    if (!chapterId) return;
    let current = true;
    setContent(null);
    setError(null);
    api.reader.getChapter(details.book.id, chapterId)
      .then((next) => current && setContent(next))
      .catch(() => current && setError("这一章暂时无法载入。"));
    return () => { current = false; };
  }, [api, chapterId, details.book.id]);

  const moveAcrossBoundary = useCallback((direction: -1 | 1) => {
    seekSequence.current++;
    const next = details.chapters[chapterIndex + direction];
    if (next) {
      setTargetLocation(null);
      setInitialEdge(direction > 0 ? "start" : "end");
      setChapterId(next.id);
    }
  }, [chapterIndex, details.chapters]);

  const handleEscape = useCallback(() => {
    if (tools.selection) tools.clearSelection();
    else if (tools.appearanceVisible) setAppearanceOpen(false);
    else if (tools.navigationVisible) setOpenPanel(null);
    else if (tools.toolbarOpen) tools.setToolbarOpen(false);
    else tools.requestLeave(()=>void leaveReader());
  }, [leaveReader, tools.appearanceVisible, tools.navigationVisible, appearanceOpen, setAppearanceOpen, openPanel, tools.selection, tools.clearSelection, tools.toolbarOpen, tools.setToolbarOpen, setOpenPanel]);

  const handleCommand = useCallback((command: ReaderCommandId) => {
    if (command === "reader.page.previous") rendition.current?.previousPage();
    if (command === "reader.page.next") rendition.current?.nextPage();
    if (command === "reader.panel.toc.toggle") {
      setOpenPanel((current) => current === "toc" && tools.navigationVisible ? null : "toc");
    }
    if (command === "reader.panel.appearance.toggle") {
      setAppearanceOpen(current => !current || !tools.appearanceVisible);
    }
    if (command === "reader.panel.search.toggle") {
      setOpenPanel((current) => current === "search" && tools.navigationVisible ? null : "search");
    }
    if (command === "reader.brightness.increase") {
      updateAppearance(nextBrightness(visibleAppearance, 1));
    }
    if (command === "reader.brightness.decrease") {
      updateAppearance(nextBrightness(visibleAppearance, -1));
    }
  }, [setOpenPanel, setAppearanceOpen, updateAppearance, visibleAppearance, tools.navigationVisible, tools.appearanceVisible]);

  useReaderShortcuts({
    profile: shortcuts,
    panelOpen: openPanel !== null || appearanceOpen,
    enabled: active && !tools.selection,
    onCommand: handleCommand,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active || event.isComposing || event.code !== "Escape" || isReaderEditingTarget(event.target)) return;
      event.preventDefault();
      handleEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, handleEscape]);

  const handleLocation = useCallback((location: TxtReadingLocationV1) => {
    setProgress(location.progression.total);
    tools.onLocation(location);
    candidate.current = location;
    if (!confirmResume) queue(location);
  }, [confirmResume, queue, tools.onLocation]);

  const chapterTitle = content?.chapter.title ?? "正在载入";
  const nextChapterTitle = chapterIndex >= 0 ? (details.chapters[chapterIndex + 1]?.title ?? null) : null;
  const previousPage = () => { seekSequence.current++; rendition.current?.previousPage(); };
  const nextPage = () => { seekSequence.current++; rendition.current?.nextPage(); };
  const handleSeekProgression = useCallback((ratio: number) => {
    const position = ratio * (details.chapters.at(-1)?.endOffset ?? 0);
    const target = details.chapters.find(chapter => position < chapter.endOffset) ?? details.chapters.at(-1);
    if (!target) return;
    const token = ++seekSequence.current;
    const seek = (chapterContent: ChapterContent) => {
      if (seekSequence.current !== token || chapterContent.sourceRevision !== details.sourceRevision) return;
      const points = [...chapterContent.text];
      const characterOffset = Math.round(((position - target.startOffset) / Math.max(1, target.endOffset - target.startOffset)) * points.length);
      tools.jump(createTxtLocator({
        sourceRevision: chapterContent.sourceRevision, chapter: target, chapterText: chapterContent.text,
        characterOffset, points, totalProgression: ratio,
      }));
    };
    if (content?.chapter.id === target.id) seek(content);
    else void api.reader.getChapter(details.book.id, target.id).then(seek).catch(() => undefined);
  }, [api, content, details.book.id, details.chapters, details.sourceRevision, tools.jump]);

  return (
    <main className="reader-shell" data-theme={visibleAppearance.theme} data-panel-open={openPanel ?? (appearanceOpen ? "appearance" : "none")} data-navigation-open={openPanel !== null} data-appearance-open={tools.appearanceVisible} data-tools-open={tools.toolbarOpen || openPanel !== null || appearanceOpen}
      style={{ backgroundColor: readerCanvasColor("txt", visibleAppearance.theme) }}>
      <section className="reader-stage">
        {error
          ? <div className="reader-message" role="alert">{error}</div>
          : content
            ? <>
                <h1 className="reader-chapter-sr">{content.chapter.title}</h1>
                <TxtRendition
                  ref={rendition}
                  content={content}
                  appearance={layoutAppearance}
                  restoreLocation={content.chapter.id === targetLocation?.primary.chapterId
                    ? targetLocation
                    : null}
                  chapterCount={details.chapters.length}
                  nextChapterTitle={nextChapterTitle}
                  onLocation={handleLocation}
                  onReady={handleReady}
                  onSelection={tools.setSelection}
                  onContentClick={tools.toggleToolbar}
                  onMarkClick={tools.onMarkClick}
                  onBoundary={moveAcrossBoundary}
                  initialEdge={initialEdge}
                />
              </>
            : <div className="reader-message" aria-label="正在载入章节">正在载入章节</div>}
      </section>
      <div
        className="reader-brightness-layer"
        data-testid="reader-brightness"
        style={brightnessStyle(visibleAppearance)}
      />
      <ReaderHintLayer
        readingSeconds={visibleAppearance.showReadingStatus !== false && api.extras ? runtime.seconds : undefined}
        remainingMinutes={visibleAppearance.showReadingStatus !== false && runtime.characters && progress !== undefined
          ? Math.ceil(runtime.characters * (1 - progress) / (visibleAppearance.readingSpeed ?? 400)) : undefined}
        chapter={chapterTitle}
        progression={progress}
        blocked={!active || !!tools.selection}
        onPrevious={previousPage}
        onNext={nextPage}
        onSeekProgression={handleSeekProgression}
      />
      {confirmResume && <div className="reader-tools-feedback" role="status">原书内容已变更。核对位置后可继续保存进度。<button type="button" onClick={() => {
        setConfirmResume(false);
        if (candidate.current) queue(candidate.current);
      }}>从这里续读</button></div>}
      <ReaderTools autoScroll={autoScroll} extras={api.extras} tools={tools} title={details.book.title} author={details.book.author} chapter={chapterTitle} onBack={() => tools.requestLeave(()=>void leaveReader())} saveError={settingsError} />
      <RemoteProgressToast sync={api.sync} bookId={details.book.id} active={active} sourceRevision={details.sourceRevision} getLocation={tools.getLocation} jump={tools.jump} />
      <ReaderSidebar tools={tools} title={details.book.title} epub={false}>
      <ChapterSidebar
        chapters={details.chapters}
        activeId={chapterId}
        open={openPanel === "toc"}
        onSelect={(id) => {
          if (id !== chapterId) tools.rememberLocation();
          seekSequence.current++;
          setInitialEdge("start");
          setTargetLocation(null);
          setChapterId(id);
        }}
        onClose={() => setOpenPanel(null)}
      />
      </ReaderSidebar>
      <AppearancePanel
        extras={api.extras}
        appearance={visibleAppearance}
        open={tools.appearanceVisible}
        onChange={updateAppearance}
        onClose={() => setAppearanceOpen(false)}
        hasBookOverride={hasBookOverride}
        onBookOverrideChange={setBookOverrideEnabled}
        shortcuts={shortcuts}
        onShortcutsChange={(next) => void updateShortcuts(next)}
        saveError={settingsError}
      />
    </main>
  );
}

function flattenToc(
  nodes: TocNode[],
  depth = 0,
): Array<{ id: string; title: string; index: number; depth: number; startOffset: number; endOffset: number }> {
  const result: Array<{ id: string; title: string; index: number; depth: number; startOffset: number; endOffset: number }> = [];
  for (const node of nodes) {
    result.push({
      id: node.href,
      title: node.label,
      depth,
      index: result.length,
      startOffset: 0,
      endOffset: 0,
    });
    result.push(...flattenToc(node.children, depth + 1));
  }
  return result.map((item, index) => ({ ...item, index }));
}

function EpubReaderView({
  reducedMotion = false,
  runtime,
  api,
  details,
  appearance,
  shortcuts,
  onAppearanceChange,
  onShortcutsChange,
  active = true,
  titleBarVisible = false,
  onReady,
  onOpenError,
  onOpenPhase,
  onSuspend,
  onBack,
  initialLocation,
  onLocationConsumed,
  initialSearchTarget,
  onSearchTargetConsumed,
}: Omit<Props, "details"> & { details: EpubBookDetails; runtime: ReturnType<typeof useReadingTime> }) {
  const rendition = useRef<EpubRenditionHandle>(null);
  const chapters = useMemo(() => flattenToc(details.publication.toc), [details.publication.toc]);
  const [activeHref, setActiveHref] = useState(
    details.savedLocation?.primary.spineHref ?? chapters[0]?.id ?? "",
  );
  const [error, setError] = useState<ReaderNoticeModel | null>(null);
  const [publicationBytes, setPublicationBytes] = useState<Uint8Array | null>(null);
  const [progress, setProgress] = useState<number | undefined>(details.savedLocation?.progression.total);
  const [historyState, setHistoryState] = useState({ canGoBack: false, canGoForward: false });
  const { queue, visibleAppearance, layoutAppearance, hasBookOverride, setBookOverrideEnabled, updateAppearance, leaveReader, updateShortcuts, settingsError } = useReaderPreferences({
    api, bookId: details.book.id, sessionId: details.sessionId, appearance, onAppearanceChange, onShortcutsChange, onSuspend, onBack,
  });
  useReaderTitleBar(api, titleBarVisible, { format: "epub", theme: layoutAppearance.theme, brightness: visibleAppearance.brightness });
  const tools = useReaderWorkspace({ api, book: details.book, sourceRevision: details.sourceRevision, active,
    navigate: location => rendition.current?.navigateLocation(location),
    clearSelection: () => rendition.current?.clearSelection(),
    setMarks: marks => rendition.current?.setMarks(marks),
    search: query => rendition.current?.search(query) ?? Promise.resolve([]),
  });
  const { panel: openPanel, setPanel: setOpenPanel, appearanceOpen, setAppearanceOpen } = tools;
  const autoScroll = useAutoScroll(active && !openPanel && !appearanceOpen && !tools.selection && progress !== 1
    && layoutAppearance.epubFlow === "scrolled",
    pixels => rendition.current?.scrollPixels(pixels),
    openPanel || appearanceOpen ? "请先收起侧栏" : tools.selection ? "请先取消选文" : layoutAppearance.epubFlow !== "scrolled" ? "请先切换为滚动阅读" : progress === 1 ? "已到书末" : "");
  const requestedLocation = useRef(initialLocation); requestedLocation.current = initialLocation;
  const requestedSearch = useRef(initialSearchTarget); requestedSearch.current = initialSearchTarget;
  const ready = useRef(false);
  useEffect(() => {
    if (initialLocation && ready.current) { tools.jump(initialLocation); onLocationConsumed?.(); }
  }, [initialLocation, onLocationConsumed, tools.jump]);
  useEffect(() => {
    if (initialSearchTarget && ready.current) {
      const preferredHref = details.publication.spine[initialSearchTarget.unitIndex]?.href;
      void tools.searchAndJump(initialSearchTarget.query, preferredHref);
      onSearchTargetConsumed?.();
    }
  }, [details.publication.spine, initialSearchTarget, onSearchTargetConsumed, tools.searchAndJump]);
  const handleReady = useCallback(() => {
    ready.current = true; tools.applyMarks(); onReady?.();
    if (requestedLocation.current) { tools.jump(requestedLocation.current); onLocationConsumed?.(); }
    if (requestedSearch.current) {
      const preferredHref = details.publication.spine[requestedSearch.current.unitIndex]?.href;
      void tools.searchAndJump(requestedSearch.current.query, preferredHref);
      onSearchTargetConsumed?.();
    }
  }, [details.publication.spine, onReady, onLocationConsumed, onSearchTargetConsumed, tools.applyMarks, tools.jump, tools.searchAndJump]);

  const activeTitle = (chapters.find(chapter => chapter.id === activeHref) ?? chapters.find(
    (chapter) => chapter.id.split("#", 1)[0] === activeHref.split("#", 1)[0],
  ))?.title ?? "EPUB";

  useEffect(() => {
    let current = true;
    setPublicationBytes(null);
    setError(null);
    api.reader.getEpubBinary(details.book.id, details.sourceRevision)
      .then((value) => {
        if (current) setPublicationBytes(value.bytes);
      })
      .catch((reason) => {
        if (current) {
          const notice = describeReaderError(reason, "runner");
          setError(notice);
          onOpenError?.(notice);
        }
      });
    return () => {
      current = false;
    };
  }, [api, details.book.id, details.sourceRevision]);

  const handleEscape = useCallback(() => {
    if (tools.selection) tools.clearSelection();
    else if (tools.appearanceVisible) setAppearanceOpen(false);
    else if (tools.navigationVisible) setOpenPanel(null);
    else if (tools.toolbarOpen) tools.setToolbarOpen(false);
    else tools.requestLeave(()=>void leaveReader());
  }, [leaveReader, tools.appearanceVisible, tools.navigationVisible, appearanceOpen, setAppearanceOpen, openPanel, tools.selection, tools.clearSelection, tools.toolbarOpen, tools.setToolbarOpen, setOpenPanel]);

  const handleCommand = useCallback((command: ReaderCommandId) => {
    if (command === "reader.page.previous") rendition.current?.previous();
    if (command === "reader.page.next") rendition.current?.next();
    if (command === "reader.panel.toc.toggle") {
      setOpenPanel((current) => current === "toc" && tools.navigationVisible ? null : "toc");
    }
    if (command === "reader.panel.appearance.toggle") {
      setAppearanceOpen(current => !current || !tools.appearanceVisible);
    }
    if (command === "reader.panel.search.toggle") {
      setOpenPanel((current) => current === "search" && tools.navigationVisible ? null : "search");
    }
    if (command === "reader.brightness.increase") {
      updateAppearance(nextBrightness(visibleAppearance, 1));
    }
    if (command === "reader.brightness.decrease") {
      updateAppearance(nextBrightness(visibleAppearance, -1));
    }
  }, [setOpenPanel, setAppearanceOpen, updateAppearance, visibleAppearance, tools.navigationVisible, tools.appearanceVisible]);

  const dispatchBinding = useReaderShortcuts({
    profile: shortcuts,
    panelOpen: openPanel !== null || appearanceOpen,
    enabled: active && !tools.selection,
    onCommand: handleCommand,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active || event.isComposing || event.code !== "Escape" || isReaderEditingTarget(event.target)) return;
      event.preventDefault();
      handleEscape();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, handleEscape]);

  const handleRenditionKeystroke = useCallback((binding: KeyBinding) => {
    if (!active) return;
    if (binding.code === "Escape") {
      handleEscape();
      return;
    }
    dispatchBinding(binding);
  }, [active, dispatchBinding, handleEscape]);

  const handleLocation = useCallback((location: EpubReadingLocationV1, tocHref?: string) => {
    const matchingToc = tocHref && chapters.find(chapter => {
      if (chapter.id === tocHref) return true;
      try { return decodeURI(chapter.id) === tocHref; } catch { return false; }
    });
    setActiveHref(matchingToc ? matchingToc.id : location.primary.spineHref);
    setProgress(location.progression.total);
    tools.onLocation(location);
    queue(location);
  }, [chapters, queue, tools.onLocation]);

  const handleRunnerError = useCallback((message: string, code: ReaderErrorCode = "INVALID_PACKAGE") => {
    const notice = describeReaderError(
      new Error(JSON.stringify({ code, message })),
      "runner",
    );
    setError(notice);
    if (!ready.current) onOpenError?.(notice);
  }, [onOpenError]);

  const handleSeekProgression = useCallback((ratio: number) => rendition.current?.seek(ratio), []);

  return (
    <main className="reader-shell" data-theme={visibleAppearance.theme} data-panel-open={openPanel ?? (appearanceOpen ? "appearance" : "none")} data-navigation-open={openPanel !== null} data-appearance-open={tools.appearanceVisible} data-tools-open={tools.toolbarOpen || openPanel !== null || appearanceOpen}
      style={{ backgroundColor: readerCanvasColor("epub", layoutAppearance.theme) }}>
      <section className="reader-stage">
        {error && (
          <div className="reader-message reader-message--overlay">
            <InlineNotice notice={error} />
          </div>
        )}
        <EpubRendition
          reducedMotion={reducedMotion}
          ref={rendition}
          publication={details.publication}
          publicationBytes={publicationBytes}
          appearance={layoutAppearance}
          restoreLocation={details.savedLocation}
          onReady={handleReady}
          onSelection={tools.setSelection}
          onContentClick={tools.toggleToolbar}
          onMarkClick={tools.onMarkClick}
          onPhase={onOpenPhase}
          onLocation={handleLocation}
          onError={handleRunnerError}
          onKeystroke={handleRenditionKeystroke}
          onHistoryState={setHistoryState}
          onUserInput={autoScroll.pause}
        />
        {!publicationBytes && !error && <div
          className="reader-message reader-message--overlay"
          data-testid="epub-binary-loading"
        >正在载入正文</div>}
      </section>
      <div
        className="reader-brightness-layer"
        data-testid="reader-brightness"
        style={brightnessStyle(visibleAppearance)}
      />
      <ReaderHintLayer
        readingSeconds={visibleAppearance.showReadingStatus !== false && api.extras ? runtime.seconds : undefined}
        remainingMinutes={visibleAppearance.showReadingStatus !== false && runtime.characters && progress !== undefined
          ? Math.ceil(runtime.characters * (1 - progress) / (visibleAppearance.readingSpeed ?? 400)) : undefined}
        chapter={activeTitle}
        progression={progress}
        blocked={!active || !!tools.selection}
        historyHint={historyState.canGoBack ? "可返回链接原处" : undefined}
        onPrevious={() => rendition.current?.previous()}
        onNext={() => rendition.current?.next()}
        onSeekProgression={handleSeekProgression}
        stepWithPageTurns
      />
      <RemoteProgressToast sync={api.sync} bookId={details.book.id} active={active} sourceRevision={details.sourceRevision} getLocation={tools.getLocation} jump={tools.jump} />
      <ReaderTools autoScroll={autoScroll} extras={api.extras} tools={tools} title={details.book.title} author={details.book.author} chapter={activeTitle} epub onBack={() => tools.requestLeave(()=>void leaveReader())} saveError={settingsError}
        history={{ ...historyState, back: () => rendition.current?.historyBack(), forward: () => rendition.current?.historyForward() }} />
      <ReaderSidebar tools={tools} title={details.book.title} epub>
      <ChapterSidebar
        chapters={chapters}
        activeId={activeHref}
        open={openPanel === "toc"}
        onOpenImages={() => setOpenPanel("images")}
        onSelect={(href) => {
          setActiveHref(href);
          rendition.current?.navigate(href, true);
        }}
        onClose={() => setOpenPanel(null)}
      />
      <EpubImageGalleryPanel
        publicationBytes={publicationBytes}
        open={openPanel === "images"}
        onChapters={() => setOpenPanel("toc")}
        onNavigate={href => {
          rendition.current?.navigate(href, true);
        }}
        onClose={() => setOpenPanel(null)}
      />
      </ReaderSidebar>
      <AppearancePanel
        extras={api.extras}
        appearance={visibleAppearance}
        open={tools.appearanceVisible}
        onChange={updateAppearance}
        onClose={() => setAppearanceOpen(false)}
        epub
        hasBookOverride={hasBookOverride}
        onBookOverrideChange={setBookOverrideEnabled}
        shortcuts={shortcuts}
        onShortcutsChange={(next) => void updateShortcuts(next)}
        saveError={settingsError}
      />
    </main>
  );
}
