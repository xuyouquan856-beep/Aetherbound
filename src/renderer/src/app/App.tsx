import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type {
  BookSummary,
  CompanionState, CompanionPreferences,
  CollectionDetails,
  CollectionSummary,
  FolderCollectionImportProgress,
  FolderCollectionImportResult,
  LibraryImportBatchResult,
  LibraryImportProgress,
  LibraryUpdateBookRequest,
  LibraryMergeDuplicatesRequest,
  LibraryBatchTagsRequest,
  ReaderApi,
  ReaderShortcutProfileV1,
  ReadingAppearance,
  ReadingLocationV1,
} from "../../../shared/contracts.js";
import type { ReadingRecord, ReadingRecordsApi } from "../../../shared/reading-records.js";
import {
  DefaultReaderShortcutProfile,
  DefaultReadingAppearance,
} from "../../../shared/contracts.js";
import { AllBooksView } from "../features/library/AllBooksView.js";
import { FulltextSearchPage } from "../features/library/FulltextSearchPage.js";
import { BookDetailsDialog } from "../features/library/BookDetailsDialog.js";
import { RemoveBooksDialog } from "../features/library/RemoveBooksDialog.js";
import { CollectionDetailPage } from "../features/library/CollectionDetailPage.js";
import { CollectionsPage } from "../features/library/CollectionsPage.js";
import { FolderImportSummary } from "../features/library/FolderImportSummary.js";
import { FileImportSummary } from "../features/library/FileImportSummary.js";
import { TxtEncodingDialog } from "../features/library/TxtEncodingDialog.js";
import { formatFromFilename } from "../../../shared/book-formats.js";
import { LibraryHome } from "../features/library/LibraryHome.js";
import { UncategorizedPage } from "../features/library/UncategorizedPage.js";
import { ScanPage } from "../features/scan/ScanPage.js";
import { ReaderView } from "../features/reader/ReaderView.js";
import { ReaderPreparingGate } from "../features/reader/ReaderPreparingGate.js";
import { EpubRunnerPrewarm } from "../renditions/EpubRunnerPrewarm.js";
import { ReaderStage } from "../features/reader/ReaderStage.js";
import {
  InitialReaderLifecycleState,
  transitionReader,
  type ReaderOpenTarget,
} from "../features/reader/reader-lifecycle.js";
import { readerOpenTraces } from "../features/reader/reader-open-trace.js";
import { AppShell, type AppPage } from "../features/shell/AppShell.js";
import { LibraryDialogsEnabled } from "../features/shell/LibraryDialog.js";
import { describeReaderError, type ReaderNoticeModel } from "../errors/public-error.js";
import { InlineNotice } from "../components/InlineNotice.js";
import { QuoteLibrary } from "../features/quotes/QuoteLibrary.js";
import { useExternalOpen } from "./useExternalOpen.js";
import { StartupIntro } from "../features/shell/StartupIntro.js";
import { CompanionReaderControls, CompanionSettings } from "../features/shell/CompanionSettings.js";
import { ReadingAnalyticsPage } from "../features/statistics/ReadingAnalyticsPage.js";

type Props = { api?: ReaderApi };

const LibraryCommandPalette = lazy(() => import("../features/shell/LibraryCommandPalette.js"));

function claimStartupReveal() {
  if (window.location.hash === "#external-startup" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  const key = "aetherbound:startup-reveal-done";
  try {
    if (window.sessionStorage.getItem(key) === "1") return false;
    window.sessionStorage.setItem(key, "1");
    return true;
  } catch { return false; }
}

export function App({ api = window.readerApi }: Props) {
  const [page, setPage] = useState<AppPage>("home");
  const [lastLibraryPage, setLastLibraryPage] = useState<AppPage>("home");
  const [bookQuery, setBookQuery] = useState("");
  const [collectionQuery, setCollectionQuery] = useState("");
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [unorganizedBooks, setUnorganizedBooks] = useState<BookSummary[]>([]);
  const [folderImportProgress, setFolderImportProgress] =
    useState<FolderCollectionImportProgress | null>(null);
  const [folderImportResult, setFolderImportResult] =
    useState<FolderCollectionImportResult | null>(null);
  const [folderImporting, setFolderImporting] = useState(false);
  const [fileImportProgress, setFileImportProgress] = useState<LibraryImportProgress | null>(null);
  const [fileImportResult, setFileImportResult] = useState<LibraryImportBatchResult | null>(null);
  const [encodingFileName, setEncodingFileName] = useState<string | null>(null);
  const [fileImporting, setFileImporting] = useState(false);
  const [appearance, setAppearance] = useState<ReadingAppearance>(DefaultReadingAppearance);
  const [shortcuts, setShortcuts] = useState<ReaderShortcutProfileV1>(DefaultReaderShortcutProfile);
  const [readerState, dispatchReader] = useReducer(
    transitionReader,
    InitialReaderLifecycleState,
  );
  const [loading, setLoading] = useState(true);
  const [reducedMotion, setReducedMotion] = useState<boolean | null>(null);
  const [companion, setCompanion] = useState<CompanionState | null>(null);
  useEffect(() => {
    let mounted = true;
    const unsubscribe = api.settings.onCompanionChanged?.(setCompanion);
    void api.settings.getCompanion?.().then(value => { if (mounted) setCompanion(value); }).catch(() => undefined);
    return () => { mounted = false; unsubscribe?.(); };
  }, [api]);
  function updateCompanion(patch: Partial<CompanionPreferences>) {
    void api.settings.setCompanion?.(patch).then(setCompanion).catch(error => setNotice(describeReaderError(error, "library-load")));
  }
  const [systemReducedMotion, setSystemReducedMotion] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const [externalStartup, setExternalStartup] = useState(() => window.location.hash === "#external-startup");
  const [startupReveal, setStartupReveal] = useState(claimStartupReveal);
  const [startupFrameReady, setStartupFrameReady] = useState(false);
  const [startupIntroFinished, finishStartupIntro] = useState(false);
  const [startupOverlayFinished, finishStartupOverlay] = useState(false);
  const reduceMotion = reducedMotion === true || systemReducedMotion;
  useEffect(() => {
    if (window.location.hash !== "#external-startup") return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }, []);
  const stageTransition = useRef<ViewTransition | null>(null);

  function transitionStage(update: () => void) {
    if (reduceMotion || externalStartup || typeof document.startViewTransition !== "function") {
      update();
      return;
    }
    stageTransition.current?.skipTransition();
    const root = document.documentElement;
    root.dataset.readerTransition = "active";
    const transition = document.startViewTransition(() => flushSync(update));
    stageTransition.current = transition;
    void transition.finished.catch(() => undefined).then(() => {
      if (stageTransition.current !== transition) return;
      stageTransition.current = null;
      delete root.dataset.readerTransition;
    });
  }
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ReaderNoticeModel | null>(null);
  const [collectionToast, setCollectionToast] = useState(false);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [collectionNotebookOpen, setCollectionNotebookOpen] = useState(false);
  const [seriesReviewKey, setSeriesReviewKey] = useState<string | null>(null);
  const [settingsSubpage, setSettingsSubpage] = useState<"quotes" | "reading" | null>(null);
  const [openingBook, setOpeningBook] = useState<BookSummary | null>(null);
  const [openingNavigation, setOpeningNavigation] = useState(false);
  const [externalNotice, setExternalNotice] = useState<ReaderNoticeModel | null>(null);
  const [externalRecord, setExternalRecord] = useState<ReadingRecord | null>(null);
  const [detailsBookId, setDetailsBookId] = useState<string | null>(null);
  const [removingSingleBook, setRemovingSingleBook] = useState<{ id: string; bookId: string } | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [quoteRevision, setQuoteRevision] = useState(0);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const libraryVisible = !readerState.slot || readerState.slot.phase === "suspended";
  const readerActive = readerState.slot?.phase === "active";
  useEffect(() => {
    let live = true;
    const unsubscribe = api.sync?.onUpdated(() => {
      void Promise.all([api.library.list(), api.collections.list(), api.collections.listUnorganized()]).then(([books, collections, unorganized]) => {
        if (!live) return;
        setBooks(books);
        setCollections(collections);
        setUnorganizedBooks(unorganized);
        setQuoteRevision(value => value + 1);
      }).catch(() => {});
      if (libraryVisible) void api.settings.getAppearance().then(value => { if (live) setAppearance(value); }).catch(() => {});
    });
    return () => { live = false; unsubscribe?.(); };
  }, [api, libraryVisible]);
  const [chromeHidden, setChromeHidden] = useState(false);
  const canOpenCommands = !loading && !openingNavigation && libraryVisible;
  const recordsApi = (api as ReaderApi & { records?: ReadingRecordsApi }).records;
  const openingAttempt = useRef<{ bookId: string; cancelled: boolean } | null>(null);
  const gridVisibility = useRef(new Map<string, number>());
  const dragDepthRef = useRef(0);

  useEffect(() => {
    setChromeHidden(false);
    if (!readerActive) return;
    let timer: ReturnType<typeof setTimeout>;
    const hide = () => setChromeHidden(true);
    const schedule = () => { clearTimeout(timer); timer = setTimeout(hide, 2_000); };
    const reveal = () => { setChromeHidden(false); schedule(); };
    const pointer = (event: PointerEvent) => {
      if (event.clientY <= 24 || event.clientY >= window.innerHeight - 24) reveal();
      else schedule();
    };
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest?.(".reader-stage")) hide();
    };
    schedule();
    window.addEventListener("pointermove", pointer);
    window.addEventListener("pointerdown", pointer);
    window.addEventListener("wheel", wheel, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("pointerdown", pointer);
      window.removeEventListener("wheel", wheel);
    };
  }, [readerActive]);
  const detailsBook = useMemo(
    () => books.find((item) => item.id === detailsBookId) ?? null,
    [books, detailsBookId],
  );
  const hydratedCollections = useMemo(() => {
    const currentBooks = new Map(books.map((book) => [book.id, book]));
    return collections.map((collection) => ({
      ...collection,
      previewBooks: collection.previewBooks.map((book) =>
        currentBooks.get(book.id) ?? book),
    }));
  }, [books, collections]);

  useEffect(() => {
    let current = true;
    void Promise.resolve(api.settings.getReducedMotion?.() ?? false)
      .catch(() => false)
      .then(value => { if (current) setReducedMotion(value); });
    Promise.all([
      api.library.list(),
      api.collections.list(),
      api.collections.listUnorganized(),
      api.settings.getAppearance(),
      api.settings.getShortcuts(),
    ])
      .then(([
        nextBooks,
        nextCollections,
        nextUnorganizedBooks,
        nextAppearance,
        nextShortcuts,
      ]) => {
        if (!current) return;
        setBooks(nextBooks);
        setCollections(nextCollections);
        setUnorganizedBooks(nextUnorganizedBooks);
        setAppearance(nextAppearance);
        setShortcuts(nextShortcuts);
      })
      .catch((error) => current && setNotice(describeReaderError(error, "library-load")))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [api]);

  useEffect(() => {
    if (!collectionToast) return;
    const timer = setTimeout(() => setCollectionToast(false), 3_000);
    return () => clearTimeout(timer);
  }, [collectionToast]);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const change = () => setSystemReducedMotion(media?.matches ?? false);
    media?.addEventListener?.("change", change);
    return () => media?.removeEventListener?.("change", change);
  }, []);

  const startupAllowed = !reduceMotion && page === "home" && libraryVisible;
  const startupPending = startupReveal && startupAllowed && !startupIntroFinished;
  const startupIntroVisible = startupPending && reducedMotion !== null;
  useEffect(() => {
    if (!startupIntroVisible) return;
    // Paint the brand before starting the choreography or its countdown.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setStartupFrameReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [startupIntroVisible]);
  useEffect(() => {
    if (!startupIntroVisible || !startupFrameReady) return;
    const timer = setTimeout(() => finishStartupIntro(true), 860);
    return () => clearTimeout(timer);
  }, [startupFrameReady, startupIntroVisible]);

  const libraryStartupReveal = startupReveal && startupAllowed && !startupPending && !loading;
  const showStartupOverlay = startupReveal && startupAllowed && reducedMotion === false && !startupOverlayFinished;
  useEffect(() => {
    if (!startupReveal) return;
    if (!startupAllowed) { setStartupReveal(false); return; }
    if (!libraryStartupReveal) return;
    performance.mark("aetherbound-startup-reveal");
    const timer = setTimeout(() => setStartupReveal(false), 1680);
    return () => clearTimeout(timer);
  }, [libraryStartupReveal, startupAllowed, startupReveal]);

  useEffect(() => api.collections.onFolderImportProgress((value) => {
    setFolderImportProgress(value);
  }), [api]);

  useEffect(() => api.library.onImportProgress(setFileImportProgress), [api]);

  useEffect(() => api.library.onPreparationChanged((event) => {
    const updateMatching = (items: BookSummary[]) => items.map((book) =>
      book.id === event.bookId
        ? {
            ...book,
            preparationStatus: event.state,
            preparationErrorCode: event.errorCode,
          }
        : book);
    setBooks(updateMatching);
    setUnorganizedBooks(updateMatching);
    setOpeningBook((book) => book?.id === event.bookId
      ? {
          ...book,
          preparationStatus: event.state,
          preparationErrorCode: event.errorCode,
        }
      : book);
    if (event.state === "ready") {
      void api.library.list().then((fresh) => {
        const prepared = fresh.find((book) => book.id === event.bookId);
        if (!prepared || prepared.preparationStatus !== "ready") return;
        setBooks((current) => current.map((book) =>
          book.id === event.bookId ? prepared : book));
      }).catch(() => undefined);
    }
  }), [api]);

  useEffect(() => {
    if (!canOpenCommands) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229
        || event.altKey || event.shiftKey || event.ctrlKey === event.metaKey || event.key.toLowerCase() !== "k") return;
      if (!commandPaletteOpen && hasOpenLibraryDialog()) return;
      event.preventDefault();
      setCommandPaletteOpen(!commandPaletteOpen);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canOpenCommands, commandPaletteOpen]);

  const { chooseTxtForEncoding, previewTxtEncoding, importTxtWithEncoding } = api.library;
  const canChooseEncoding = Boolean(chooseTxtForEncoding && previewTxtEncoding && importTxtWithEncoding);
  async function chooseTxtEncoding() {
    if (!chooseTxtForEncoding || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const name = await chooseTxtForEncoding();
      if (name) setEncodingFileName(name);
    } catch (error) {
      setNotice(describeReaderError(error, "import-txt"));
    } finally {
      setBusy(false);
    }
  }

  async function importFiles(targetCollectionId?: string): Promise<LibraryImportBatchResult> {
    setBusy(true);
    setFileImporting(true);
    setFileImportProgress(null);
    setFileImportResult(null);
    setNotice(null);
    try {
      const result = targetCollectionId
        ? await api.collections.importFiles(targetCollectionId)
        : await api.library.importFiles();
      if (result.status === "completed") {
        setFileImportResult(result);
        await refreshLibraryAndCollections();
      }
      return result;
    } catch (error) {
      setNotice(describeReaderError(error, "import-txt"));
      return { status: "cancelled" };
    } finally {
      setFileImporting(false);
      setFileImportProgress(null);
      setBusy(false);
    }
  }

  async function importDroppedFiles(files: File[]): Promise<void> {
    if (!files.length || !api.library.importDroppedFiles || busy) return;
    setBusy(true);
    setFileImporting(true);
    setFileImportProgress(null);
    setFileImportResult(null);
    setNotice(null);
    try {
      const result = await api.library.importDroppedFiles(files);
      if (result.status === "completed") {
        setFileImportResult(result);
        if (selectedCollectionId) {
          const importedIds = result.items
            .flatMap((item) => (item.status === "imported" || item.status === "duplicate") ? [item.book.id] : []);
          if (importedIds.length > 0) {
            await api.collections.addBooks(selectedCollectionId, importedIds).catch(() => undefined);
          }
        }
        await refreshLibraryAndCollections();
      }
    } catch (error) {
      setNotice(describeReaderError(error, "import-txt"));
    } finally {
      setFileImporting(false);
      setFileImportProgress(null);
      setBusy(false);
    }
  }

  async function updateBookMetadata(input: LibraryUpdateBookRequest): Promise<BookSummary | null> {
    if (api.library.updateBook) {
      const updated = await api.library.updateBook(input);
      await refreshLibraryAndCollections();
      return updated;
    }
    let updatedBook: BookSummary | null = null;
    const applyPatch = (book: BookSummary): BookSummary => {
      if (book.id !== input.bookId) return book;
      const next: BookSummary = {
        ...book,
        title: input.title,
        author: input.author,
        ...(input.seriesName !== undefined && { seriesName: input.seriesName }),
        ...(input.tags !== undefined && { tags: input.tags }),
        updatedAt: new Date().toISOString(),
      };
      updatedBook = next;
      return next;
    };
    setBooks((current) => current.map(applyPatch));
    setUnorganizedBooks((current) => current.map(applyPatch));
    return updatedBook;
  }

  async function setSingleBookReadingState(input: {
    bookId: string;
    state: "unread" | "finished";
  }): Promise<BookSummary | null> {
    if (api.library.setReadingState) {
      const updated = await api.library.setReadingState(input);
      dispatchReader({ type: "evict", bookId: input.bookId });
      await refreshLibraryAndCollections();
      return updated;
    }
    await setBooksReadingState([input.bookId], input.state);
    return books.find((item) => item.id === input.bookId) ?? null;
  }

  async function setBooksReadingState(
    bookIds: string[],
    state: "unread" | "finished",
  ): Promise<void> {
    if (!bookIds.length) return;
    const batchUpdate = api.library.setReadingStateBatch;
    const singleUpdate = api.library.setReadingState;
    if (batchUpdate || singleUpdate) {
      setBusy(true);
      setNotice(null);
      let failed = 0;
      try {
        const batchSize = batchUpdate ? 200 : 1;
        for (let offset = 0; offset < bookIds.length; offset += batchSize) {
          const batch = bookIds.slice(offset, offset + batchSize);
          try {
            if (batchUpdate) await batchUpdate({ bookIds: batch, state });
            else await singleUpdate!({ bookId: batch[0]!, state });
            for (const bookId of batch) dispatchReader({ type: "evict", bookId });
          } catch {
            failed += batch.length;
          }
        }
        await refreshLibraryAndCollections();
        if (failed) setNotice({
          code: "DATABASE_ERROR",
          title: "部分阅读状态更新失败",
          detail: `${bookIds.length - failed} 本已更新，${failed} 本更新失败。`,
        });
      } catch (error) {
        setNotice(describeReaderError(error, "library-load"));
      } finally {
        setBusy(false);
      }
      return;
    }
    const idSet = new Set(bookIds);
    const now = new Date().toISOString();
    const applyState = (book: BookSummary): BookSummary =>
      idSet.has(book.id)
        ? {
            ...book,
            finished: state === "finished",
            progress: state === "finished" ? book.progress : 0,
            lastReadAt: state === "finished" ? book.lastReadAt : null,
            updatedAt: now,
          }
        : book;
    setBooks((current) => current.map(applyState));
    setUnorganizedBooks((current) => current.map(applyState));
  }

  async function updateBookCover(bookId: string, clear: boolean) {
    const action = clear ? api.library.clearBookCover : api.library.chooseBookCover;
    if (!action) return null;
    const book = await action(bookId);
    if (book) await refreshLibraryAndCollections();
    return book;
  }

  async function updateBookTags(input: LibraryBatchTagsRequest) {
    if (!api.library.updateTagsBatch) return;
    try {
      for (let offset = 0; offset < input.bookIds.length; offset += 200) {
        await api.library.updateTagsBatch({ ...input, bookIds: input.bookIds.slice(offset, offset + 200) });
      }
    } finally {
      await refreshLibraryAndCollections();
    }
  }

  async function mergeDuplicateBooks(input: LibraryMergeDuplicatesRequest) {
    if (!api.library.mergeDuplicates) return;
    await api.library.mergeDuplicates(input);
    for (const bookId of [input.keepBookId, ...input.duplicateBookIds]) dispatchReader({ type: "evict", bookId });
    await refreshLibraryAndCollections();
  }

  async function revealBookInFolder(bookId: string): Promise<boolean> {
    if (!api.library.revealInFolder) return false;
    try {
      return await api.library.revealInFolder(bookId);
    } catch (error) {
      setNotice(describeReaderError(error, "open-book"));
      return false;
    }
  }

  async function relocateBook(bookId: string): Promise<BookSummary | null> {
    if (!api.library.relocate) return null;
    setBusy(true);
    setNotice(null);
    try {
      const relocated = await api.library.relocate(bookId);
      if (relocated) await refreshLibraryAndCollections();
      return relocated;
    } catch (error) {
      setNotice(describeReaderError(error, "open-book"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function openBook(
    book: BookSummary,
    targetLocation?: ReadingLocationV1 | null,
    searchTarget?: { query: string; unitIndex: number } | null,
  ) {
    if (book.availabilityStatus !== "available") {
      setExternalStartup(false);
      await relocateBook(book.id);
      return;
    }
    if (openingAttempt.current) return;
    const retained = readerState.slot;
    const target: ReaderOpenTarget | undefined = targetLocation ? { location: targetLocation }
      : searchTarget ? { search: searchTarget } : undefined;
    if (retained?.details.book.id === book.id && retained.phase !== "suspended") {
      if (target) dispatchReader({ type: "retarget", sessionId: retained.details.sessionId, target });
      return;
    }
    const traceId = readerOpenTraces.start(book.id);
    const attempt = { bookId: book.id, cancelled: false };
    openingAttempt.current = attempt;
    setOpeningNavigation(true);
    if (
      book.format !== "txt"
      && (
        book.preparationStatus === "queued"
        || book.preparationStatus === "preparing"
        || book.preparationStatus === "error"
      )
    ) {
      setOpeningBook(book);
    }
    setLastLibraryPage(page);
    setNotice(null);
    try {
      if (retained?.details.book.id === book.id) {
        const reusable = await api.reader.canResume(book.id, retained.details.sourceRevision).catch(() => false);
        if (openingAttempt.current !== attempt || attempt.cancelled) return;
        if (reusable) {
          transitionStage(() => dispatchReader({ type: "resume", traceId, target }));
          return;
        }
        dispatchReader({ type: "evict", bookId: book.id });
      }
      if (book.preparationStatus === "error") {
        await api.library.retryPreparation(book.id);
        if (openingAttempt.current !== attempt || attempt.cancelled) return;
      }
      const details = await api.reader.open(book.id);
      if (openingAttempt.current !== attempt || attempt.cancelled) {
        await api.reader.closeSession(details.book.id, details.sessionId, null).catch(() => undefined);
        return;
      }
      readerOpenTraces.mark(traceId, "details-ready");
      dispatchReader({ type: "prepare", details, traceId, target });
    } catch (error) {
      if (openingAttempt.current !== attempt || attempt.cancelled) return;
      setNotice(describeReaderError(error, "open-book"));
      setExternalStartup(false);
      void api.library.list().then(setBooks).catch(() => undefined);
    } finally {
      if (openingAttempt.current === attempt) {
        openingAttempt.current = null;
        setOpeningBook(null);
        setOpeningNavigation(false);
      }
    }
  }

  function dismissOpeningBook() {
    const attempt = openingAttempt.current;
    if (attempt) attempt.cancelled = true;
    openingAttempt.current = null;
    setOpeningBook(null);
    setOpeningNavigation(false);
  }

  async function removeBooks(bookIds: string[], deleteOriginal = false) {
    setBusy(true);
    setNotice(null);
    try {
      const result = deleteOriginal
        ? await api.library.remove(bookIds, true)
        : await api.library.remove(bookIds);
      await refreshLibraryAndCollections();
      if (result.failedToDelete) {
        setNotice({
          code: "FILE_NOT_READABLE",
          title: "部分原文件未能移入系统回收站",
          detail: `${result.failedToDelete} 本书仍保留在书架。可取消“同时删除原始文件”后只移出书目。`,
        });
        return false;
      }
      return true;
    } catch (error) {
      setNotice(describeReaderError(error, "library-remove"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createCollection(name: string): Promise<CollectionDetails> {
    const created = await api.collections.create(name);
    setCollections(await api.collections.list());
    return created;
  }

  async function refreshCollectionsAndUnorganized() {
    const [nextCollections, nextUnorganizedBooks] = await Promise.all([
      api.collections.list(),
      api.collections.listUnorganized(),
    ]);
    setCollections(nextCollections);
    setUnorganizedBooks(nextUnorganizedBooks);
  }

  async function refreshLibraryAndCollections() {
    const [nextBooks, nextCollections, nextUnorganizedBooks] = await Promise.all([
      api.library.list(),
      api.collections.list(),
      api.collections.listUnorganized(),
    ]);
    setBooks(nextBooks);
    setCollections(nextCollections);
    setUnorganizedBooks(nextUnorganizedBooks);
  }

  async function addBooksToCollection(
    collectionId: string,
    bookIds: string[],
  ): Promise<CollectionDetails> {
    const updated = await api.collections.addBooks(collectionId, bookIds);
    await refreshCollectionsAndUnorganized();
    setCollectionToast(true);
    return updated;
  }

  async function removeBooksFromCollection(
    collectionId: string,
    bookIds: string[],
  ): Promise<CollectionDetails> {
    const updated = await api.collections.removeBooks(collectionId, bookIds);
    await refreshCollectionsAndUnorganized();
    return updated;
  }

  async function importCollectionFolder(targetCollectionId?: string): Promise<FolderCollectionImportResult> {
    return runFolderImport(() => api.collections.importFolder(targetCollectionId));
  }

  async function importOrganizedFolder(): Promise<FolderCollectionImportResult> {
    return runFolderImport(() => api.collections.importOrganizedFolder());
  }

  async function runFolderImport(operation: () => Promise<FolderCollectionImportResult>): Promise<FolderCollectionImportResult> {
    setBusy(true);
    setNotice(null);
    setFolderImporting(true);
    setFolderImportProgress(null);
    setFolderImportResult(null);
    try {
      const result = await operation();
      if (result.status === "completed") {
        await refreshLibraryAndCollections();
        selectCollection(result.collection.id);
        setSeriesReviewKey(null);
        setPage("collections");
      } else if (result.status === "organized") {
        await refreshLibraryAndCollections();
        selectCollection(null);
        setSeriesReviewKey(null);
        setPage("collections");
      }
      if (result.status !== "cancelled") setFolderImportResult(result);
      return result;
    } catch (error) {
      setNotice(describeReaderError(error, "import-folder"));
      throw error;
    } finally {
      setFolderImportProgress(null);
      setFolderImporting(false);
      setBusy(false);
    }
  }

  function suspendReader() {
    if (readerState.slot?.phase !== "active") return;
    transitionStage(() => dispatchReader({ type: "suspend" }));
    setQuoteRevision(value => value + 1);
    setPage(lastLibraryPage);
    void api.library.list()
      .then(setBooks)
      .catch(() => undefined);
  }

  function selectCollection(id: string | null) {
    setSelectedCollectionId(id);
    setCollectionNotebookOpen(false);
  }

  function handleNavigate(next: AppPage) {
    selectCollection(null);
    if (next !== page) setSeriesReviewKey(null);
    setSettingsSubpage(null);
    setNotice(null);
    setPage(next);
  }

  function showQuoteLibrary() {
    handleNavigate("settings");
    setSettingsSubpage("quotes");
  }

  function openQuoteSource(record: ReadingRecord) {
    const book = books.find((item) => item.id === record.bookId && item.availabilityStatus === "available");
    if (book && record.location) void openBook(book, record.location);
  }

  const readerSlot = readerState.slot;
  const openTarget = readerSlot?.target;
  const consumeOpenTarget = useCallback(() => {
    if (openTarget) dispatchReader({ type: "consume-target", target: openTarget });
  }, [openTarget]);

  useExternalOpen(api.app.onExternalOpen, !loading && !openingNavigation &&
    (libraryVisible || readerSlot?.phase === "active"), async event => {
    setCommandPaletteOpen(false);
    setExternalNotice(null);
    try {
      if (event.kind === "book") {
        setBooks(current => [event.book, ...current.filter(book => book.id !== event.book.id)]);
        await openBook(event.book);
      } else if (event.kind === "record") {
        setExternalStartup(false);
        const currentBooks = await api.library.list();
        setBooks(currentBooks);
        const book = currentBooks.find(item => item.id === event.record.bookId && item.availabilityStatus === "available");
        if (book && event.record.location) {
          await openBook(book, event.record.location);
        } else {
          if (readerSlot?.phase === "active") dispatchReader({ type: "suspend" });
          showQuoteLibrary();
          setExternalRecord(event.record);
        }
      } else {
        setExternalStartup(false);
        setExternalNotice(describeReaderError({ code: event.code, message: "" }, "open-book"));
      }
    } catch (error) {
      setExternalStartup(false);
      setExternalNotice(describeReaderError(error, "open-book"));
    }
  });

  const regularPageContent = selectedCollectionId ? (
    <CollectionDetailPage
      notebookOpen={collectionNotebookOpen}
      onNotebookChange={setCollectionNotebookOpen}
      renderNotebook={recordsApi ? members => <QuoteLibrary scoped api={recordsApi} books={members} revision={quoteRevision}
        onOpenSource={openQuoteSource} onOpenUrl={api.app.openExternalUrl} onChanged={() => setQuoteRevision(value => value + 1)} /> : undefined}
      collectionId={selectedCollectionId}
      collectionSummary={collections.find(collection => collection.id === selectedCollectionId)}
      libraryBooks={books}
      busy={busy}
      onGet={api.collections.get}
      onRename={api.collections.rename}
      onDelete={api.collections.delete}
      onAddBooks={api.collections.addBooks}
      onRemoveBooks={api.collections.removeBooks}
      onReorder={api.collections.reorder}
      onImportFolder={importCollectionFolder}
      onImportFiles={importFiles}
      onOpen={openBook}
      onOpenDetails={(book) => setDetailsBookId(book.id)}
      onBack={() => selectCollection(null)}
      onDeleted={() => selectCollection(null)}
      onChanged={refreshCollectionsAndUnorganized}
    />
  ) : page === "home" ? (
    <LibraryHome
      books={books}
      collections={hydratedCollections}
      unorganizedCount={unorganizedBooks.length}
      onOpen={openBook}
      onOpenDetails={(book) => setDetailsBookId(book.id)}
      onNavigateToBooks={() => setPage("books")}
      onImportFirstBooks={() => void importFiles()}
      onImportFirstFolder={() => void importCollectionFolder()}
      importing={busy}
      onNavigateToCollections={(collectionId) => {
        setPage("collections");
        selectCollection(collectionId ?? null);
      }}
      onNavigateUnorganized={() => setPage("uncategorized")}
      recordsApi={recordsApi}
      quoteRevision={quoteRevision}
      onManageQuotes={showQuoteLibrary}
    />
  ) : page === "settings" ? (
    <QuoteLibrary onOpenUrl={api.app.openExternalUrl} api={recordsApi} books={books} revision={quoteRevision}
      initialRecord={externalRecord} onInitialRecordConsumed={() => setExternalRecord(null)}
      onOpenSource={openQuoteSource} onChanged={() => setQuoteRevision((value) => value + 1)} />
  ) : page === "statistics" ? (
    <ReadingAnalyticsPage api={api} collections={hydratedCollections} />
  ) : page === "search" ? (
    <FulltextSearchPage active={libraryVisible} books={books} extras={api.extras}
      onSearch={(query, offset = 0, format) => api.search.fulltext({ query, offset, limit: 20, ...(format && { format }) })}
      onOpenBook={id => { const book = books.find(book => book.id === id); if (book) void openBook(book); }}
      onOpenResult={(result, query) => { const book = books.find(book => book.id === result.bookId); if (book) void openBook(book, null, { query, unitIndex: result.unitIndex }); }} />
  ) : page === "books" ? (
    <AllBooksView
      books={books}
      collections={hydratedCollections}
      query={bookQuery}
      visibilityStore={gridVisibility.current}
      busy={busy}
      notice={notice}
      onImportFiles={importFiles}
      onNavigateUnorganized={() => setPage("uncategorized")}
      onOpen={openBook}
      onOpenDetails={(book) => setDetailsBookId(book.id)}
      onBatchSetReadingState={setBooksReadingState}
      onRemove={removeBooks}
      onGetMemberships={api.collections.getMemberships}
      onCreateCollection={createCollection}
      onAddBooksToCollection={addBooksToCollection}
      onRemoveBooksFromCollection={removeBooksFromCollection}
      onUpdateBookTags={api.library.updateTagsBatch ? updateBookTags : undefined}
      onListDuplicates={api.library.listDuplicates}
      onMergeDuplicates={api.library.mergeDuplicates ? mergeDuplicateBooks : undefined}
    />
  ) : page === "collections" ? (
    <CollectionsPage
      collections={hydratedCollections}
      query={collectionQuery}
      busy={busy}
      onCreate={createCollection}
      onImportFolder={importCollectionFolder}
      onSelect={selectCollection}
    />
  ) : page === "uncategorized" ? (
    <UncategorizedPage
      onSeriesReviewChange={setSeriesReviewKey}
      books={unorganizedBooks}
      libraryBooks={books}
      collections={hydratedCollections}
      busy={busy}
      onOpen={openBook}
      onOpenDetails={(book) => setDetailsBookId(book.id)}
      onGetMemberships={api.collections.getMemberships}
      onGetCollection={api.collections.get}
      onCreateCollection={createCollection}
      onAddBooksToCollection={addBooksToCollection}
    />
  ) : page === "scan" ? (
    <ScanPage
      api={api.scan}
      onNavigateUnorganized={() => setPage("uncategorized")}
      onImportFolder={() => void importCollectionFolder().catch(() => undefined)}
      onImportOrganizedFolder={() => void importOrganizedFolder().catch(() => undefined)}
      collections={hydratedCollections.map((collection) => ({
        id: collection.id,
        name: collection.name,
      }))}
      onCreateCollection={async (name) => {
        const created = await createCollection(name);
        return { id: created.id, name: created.name };
      }}
      onLibraryChanged={() => void refreshLibraryAndCollections().catch(() => undefined)}
    />
  ) : null;

  const pageContent = openingBook ? (
    <ReaderPreparingGate book={openingBook} onBack={dismissOpeningBook} />
  ) : regularPageContent;

  const libraryContent = (
    <>
      {notice && page !== "books" && <InlineNotice notice={notice} />}
      {pageContent}
    </>
  );

  const importNotices = (
    <>
      <FolderImportSummary
        active={folderImporting}
        progress={folderImportProgress}
        result={folderImportResult}
        onDismiss={() => setFolderImportResult(null)}
      />
      <FileImportSummary
        active={fileImporting}
        progress={fileImportProgress}
        result={fileImportResult}
        onDismiss={() => setFileImportResult(null)}
        onChooseEncoding={canChooseEncoding ? () => void chooseTxtEncoding() : undefined}
      />
    </>
  );

  const libraryDialogs = (
    <>
      {encodingFileName && previewTxtEncoding && importTxtWithEncoding && (
        <TxtEncodingDialog fileName={encodingFileName} preview={previewTxtEncoding}
          onImport={async (encoding) => {
            await importTxtWithEncoding(encoding);
            setFileImportResult(null);
            setNotice(null);
            await refreshLibraryAndCollections().catch(error => setNotice(describeReaderError(error, "import-txt")));
          }}
          onClose={() => setEncodingFileName(null)} />
      )}
      {detailsBook && (
        <BookDetailsDialog
          key={detailsBook.id}
          book={detailsBook}
          collections={hydratedCollections}
          recordsApi={recordsApi}
          busy={busy}
          onClose={() => setDetailsBookId(null)}
          onOpen={(book, location) => {
            setDetailsBookId(null);
            void openBook(book, location);
          }}
          onUpdateMetadata={updateBookMetadata}
          onChooseCover={api.library.chooseBookCover ? bookId => updateBookCover(bookId, false) : undefined}
          onClearCover={api.library.clearBookCover ? bookId => updateBookCover(bookId, true) : undefined}
          onSetReadingState={setSingleBookReadingState}
          onRevealInFolder={api.library.revealInFolder ? revealBookInFolder : undefined}
          onRelocate={api.library.relocate ? relocateBook : undefined}
          onRequestRemove={(book) => {
            setDetailsBookId(null);
            setRemovingSingleBook({ id: crypto.randomUUID(), bookId: book.id });
          }}
          onGetMemberships={api.collections.getMemberships}
          onCreateCollection={createCollection}
          onAddBooksToCollection={addBooksToCollection}
          onRemoveBooksFromCollection={removeBooksFromCollection}
        />
      )}
      {removingSingleBook && (
        <RemoveBooksDialog
          key={removingSingleBook.id}
          count={1}
          busy={busy}
          onCancel={() => setRemovingSingleBook(null)}
          onConfirm={async (deleteOriginal) => {
            const target = removingSingleBook;
            await removeBooks([target.bookId], deleteOriginal);
            setRemovingSingleBook(null);
          }}
        />
      )}
    </>
  );

  let libraryViewKey: string = page;
  if (selectedCollectionId) {
    libraryViewKey = `collection:${selectedCollectionId}:${collectionNotebookOpen ? "notebook" : "books"}`;
  } else if (page === "books") {
    libraryViewKey = `books:${bookQuery}`;
  } else if (page === "collections") {
    libraryViewKey = `collections:${collectionQuery}`;
  } else if (page === "settings" && settingsSubpage) {
    libraryViewKey = `settings:${settingsSubpage}`;
  } else if (page === "uncategorized" && seriesReviewKey) {
    libraryViewKey = `uncategorized:review:${seriesReviewKey}`;
  }

  const libraryView = (
    <AppShell
      importNotices={importNotices}
      page={selectedCollectionId ? "collections" : page}
      viewKey={libraryViewKey}
      reducedMotion={reduceMotion}
      companionSettings={companion && <CompanionSettings state={companion} update={updateCompanion} />}
      onReducedMotionChange={api.settings.setReducedMotion ? next => {
        setReducedMotion(next);
        void api.settings.setReducedMotion?.(next).catch(error => {
          setReducedMotion(!next);
          setNotice(describeReaderError(error, "library-load"));
        });
      } : undefined}
      scrollFrozen={Boolean(openingBook) || readerState.slot?.phase === "presenting" || readerState.slot?.phase === "active"}
      books={books}
      settingsSubpage={settingsSubpage}
      onSettingsSubpageChange={setSettingsSubpage}
      appearance={appearance}
      onAppearanceChange={(next) => {
        setAppearance(next);
        void api.settings.updateAppearance(next).catch(() => undefined);
      }}
      shortcuts={shortcuts}
      onShortcutsChange={(next) => {
        setShortcuts(next);
        void api.settings.updateShortcuts(next).catch(() => undefined);
      }}
      search={selectedCollectionId ? undefined : page === "books" ? {
        query: bookQuery,
        placeholder: "搜索书名或作者…",
        label: "搜索全部书籍",
        onChange: setBookQuery,
      } : page === "collections" ? {
        query: collectionQuery,
        placeholder: "搜索珍藏名称…",
        label: "搜索珍藏",
        onChange: setCollectionQuery,
      } : undefined}
      busy={busy}
      onOpenCommands={canOpenCommands ? () => {
        if (!hasOpenLibraryDialog()) setCommandPaletteOpen(true);
      } : undefined}
      onNavigate={handleNavigate}
      onImportFiles={importFiles}
      onImportFolder={() => void importCollectionFolder().catch(() => undefined)}
      onImportOrganizedFolder={() => void importOrganizedFolder().catch(() => undefined)}
      onChooseEncoding={canChooseEncoding ? () => void chooseTxtEncoding() : undefined}
    >
      {libraryContent}
    </AppShell>
  );

  return (
    <LibraryDialogsEnabled value={libraryVisible}>
    <div
      className="app"
      data-reduced-motion={reduceMotion ? "true" : undefined}
      data-reader-chrome-hidden={readerActive && chromeHidden ? "true" : undefined}
      data-companion-minimal={readerActive && companion?.preferences.minimal ? "true" : undefined}
      data-startup-reveal={libraryStartupReveal ? "active" : undefined}
      data-theme={appearance.theme}
      onDragEnter={(event) => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        dragDepthRef.current += 1;
        setDraggingFiles(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (!event.dataTransfer?.types?.includes("Files")) return;
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDraggingFiles(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer?.files?.length) return;
        event.preventDefault();
        dragDepthRef.current = 0;
        setDraggingFiles(false);
        const files = Array.from(event.dataTransfer.files);
        void importDroppedFiles(files.filter(file => formatFromFilename(file.name)));
      }}
    >
      <EpubRunnerPrewarm />
      {libraryDialogs}
      {externalNotice && <div className="external-open-notice">
        <InlineNotice notice={externalNotice} />
        <button className="button" type="button" onClick={() => setExternalNotice(null)}>关闭打开提示</button>
      </div>}
      {canOpenCommands && commandPaletteOpen && <Suspense fallback={null}><LibraryCommandPalette
        books={books}
        commands={[
          { id: "books", label: "全部书籍", keywords: "书架 library", run: () => handleNavigate("books") },
          { id: "search", label: "全库搜索", keywords: "全文 正文 search", run: () => handleNavigate("search") },
          { id: "collections", label: "我的珍藏", keywords: "书单 collections", run: () => handleNavigate("collections") },
          { id: "quotes", label: "语句库", keywords: "摘录 笔记 quotes", run: showQuoteLibrary },
          ...(!busy ? [{ id: "import", label: "导入书籍文件", keywords: "导入 TXT EPUB import", run: () => void importFiles() }] : []),
        ]}
        onOpenBook={book => void openBook(book)}
        onClose={() => setCommandPaletteOpen(false)}
      /></Suspense>}
      {draggingFiles && (
        <div className="drop-import-overlay" role="status" aria-label="拖拽导入提示">
          <div className="drop-import-overlay__card">
            <strong>释放以导入书籍</strong>
            <span>支持拖入 TXT、EPUB、AZW3、MOBI 与 FB2 文件{selectedCollectionId ? "（将自动加入当前珍藏）" : ""}</span>
          </div>
        </div>
      )}
      {collectionToast && <div className="reader-action-toast library-themed" role="status">已加入珍藏</div>}
      {readerActive && companion && <CompanionReaderControls state={companion} update={updateCompanion} />}
      {showStartupOverlay && (
        <StartupIntro
          playing={startupFrameReady}
          exiting={libraryStartupReveal}
          onSkip={() => finishStartupIntro(true)}
          onExited={() => finishStartupOverlay(true)}
        />
      )}
      {loading || startupPending ? <main className="library-shell" aria-label="正在载入书库" aria-busy="true" /> : (
        <ReaderStage
          phase={readerState.slot?.phase ?? "library"}
          reducedMotion={reduceMotion}
          externalStartup={externalStartup}
          warmPaper={appearance.theme === "paper"}
          library={libraryView}
          reader={readerState.slot ? (
            <ReaderView
              key={`${readerState.slot.details.book.id}:${readerState.slot.details.sessionId}`}
              api={api}
              details={readerState.slot.details}
              appearance={appearance}
              shortcuts={shortcuts}
              active={readerState.slot.phase === "active"}
              titleBarVisible={readerState.slot.phase === "presenting" || readerState.slot.phase === "active"}
              reducedMotion={reduceMotion}
              initialLocation={openTarget && "location" in openTarget ? openTarget.location : null}
              onLocationConsumed={consumeOpenTarget}
              initialSearchTarget={openTarget && "search" in openTarget ? openTarget.search : null}
              onSearchTargetConsumed={consumeOpenTarget}
              onAppearanceChange={setAppearance}
              onShortcutsChange={setShortcuts}
              onReady={() => {
                if (readerState.slot?.phase !== "preparing") return;
                readerOpenTraces.mark(readerState.slot.traceId, "stable-paint");
                transitionStage(() => {
                  dispatchReader({ type: "ready" });
                  dispatchReader({ type: "present" });
                });
              }}
              onOpenPhase={(phase) => {
                if (!readerState.slot) return;
                readerOpenTraces.mark(readerState.slot.traceId, phase);
              }}
              onOpenError={(error) => {
                if (readerState.slot?.phase !== "preparing") return;
                const details = readerState.slot.details;
                void api.reader.closeSession(details.book.id, details.sessionId, null).catch(() => undefined);
                dispatchReader({ type: "fail" });
                setExternalStartup(false);
                setNotice(error);
              }}
              onSuspend={suspendReader}
              onBack={suspendReader}
            />
          ) : null}
          onPresented={() => {
            if (readerState.slot?.phase !== "presenting") return;
            readerOpenTraces.mark(readerState.slot.traceId, "interactive");
            dispatchReader({ type: "presented" });
            setExternalStartup(false);
          }}
        />
      )}
    </div>
    </LibraryDialogsEnabled>
  );
}

function hasOpenLibraryDialog() {
  return document.querySelector('dialog[open], [aria-modal="true"]:not([inert] *)') !== null;
}
