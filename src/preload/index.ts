import { contextBridge, ipcRenderer as electronIpc, webUtils } from "electron";
import { CompanionStateSchema } from "../shared/contracts.js";
import type { IpcRenderer } from "electron";
import type {
  FolderCollectionImportProgress,
  LibraryImportProgress,
  LibraryScanSnapshot,
  PublicPreparationEvent,
  ReaderApi,
  ReaderShortcutProfileV1,
  ReadingAppearance,
  ReadingLocationV1,
  ScanImportProgress,
} from "../shared/contracts.js";
import {
  FolderCollectionImportProgressSchema,
  LibraryImportProgressSchema,
  LibraryScanSnapshotSchema,
  PublicPreparationEventSchema,
  ScanImportProgressSchema,
} from "../shared/contracts.js";
import { channels } from "../shared/ipc.js";
import { formatFromFilename } from "../shared/book-formats.js";
import { extrasChannels } from "../shared/reader-extras.js";
import { ExternalOpenEventSchema } from "../shared/external-open.js";
import { RemoteProgressSchema, SyncStatusSchema } from "../shared/sync.js";

export function createReaderApi(ipc: Pick<IpcRenderer, "invoke" | "on" | "removeListener"> & Partial<Pick<IpcRenderer, "send">>): ReaderApi {
  const closeListeners = new Set<() => Promise<void>>();
  if (ipc.send) ipc.on(channels.appPrepareToClose, async (_event, requestId: unknown) => {
    if (typeof requestId !== "string") return;
    const outcomes = await Promise.allSettled([...closeListeners].map(async listener => listener()));
    ipc.send?.(channels.appReadyToClose, requestId, outcomes.every(outcome => outcome.status === "fulfilled"));
  });
  return {
    sync: {
      get: () => ipc.invoke(channels.syncGet).then(value => SyncStatusSchema.parse(value)),
      save: input => ipc.invoke(channels.syncSave, input).then(value => SyncStatusSchema.parse(value)),
      chooseFolder: () => ipc.invoke(channels.syncChooseFolder),
      test: () => ipc.invoke(channels.syncTest).then(value => SyncStatusSchema.parse(value)),
      run: () => ipc.invoke(channels.syncRun).then(value => SyncStatusSchema.parse(value)),
      setActiveBook: bookId => ipc.invoke(channels.syncActiveBook, bookId),
      onProgress: listener => {
        const handler = (_event: unknown, value: unknown) => {
          const parsed = RemoteProgressSchema.safeParse(value);
          if (parsed.success) listener(parsed.data);
        };
        ipc.on(channels.syncProgress, handler);
        return () => ipc.removeListener(channels.syncProgress, handler);
      },
      onUpdated: listener => {
        const handler = () => listener();
        ipc.on(channels.syncUpdated, handler);
        return () => ipc.removeListener(channels.syncUpdated, handler);
      },
    },
    extras: {
      indexOverview: () => ipc.invoke(extrasChannels.overview),
      retryIndex: () => ipc.invoke(extrasChannels.retry),
      fonts: () => ipc.invoke(extrasChannels.fonts),
      importFont: () => ipc.invoke(extrasChannels.importFont),
      removeFont: id => ipc.invoke(extrasChannels.removeFont, { id }),
      lookup: (word, online = false) => ipc.invoke(extrasChannels.lookup, { word, online }),
      importDictionary: () => ipc.invoke(extrasChannels.importDictionary),
      dictionaryInfo: () => ipc.invoke(extrasChannels.dictionaryInfo),
      statistics: bookId => ipc.invoke(extrasChannels.statistics, { bookId }),
      recordTime: (bookId, sessionId, seconds) => ipc.invoke(extrasChannels.recordTime, { bookId, sessionId, seconds }),
      presets: () => ipc.invoke(extrasChannels.presets),
      savePreset: (name, appearance) => ipc.invoke(extrasChannels.savePreset, { name, appearance }),
      removePreset: name => ipc.invoke(extrasChannels.removePreset, { name }),
    },
    app: {
      getInfo: () => ipc.invoke(channels.appInfo),
      setWindowTitleBar: appearance => ipc.invoke(channels.appSetWindowTitleBar, appearance),
      onExternalOpen: listener => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = ExternalOpenEventSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data);
        };
        ipc.on(channels.appExternalOpen, handler);
        void ipc.invoke(channels.appExternalOpenReady).catch(() => undefined);
        return () => ipc.removeListener(channels.appExternalOpen, handler);
      },
      openExternalUrl: url => ipc.invoke(channels.appOpenExternalUrl, url),
      exportLibraryBackup: preferences => ipc.invoke(channels.appExportLibraryBackup, preferences),
      restoreLibraryBackup: (preferences) => ipc.invoke(channels.appRestoreLibraryBackup, preferences),
      readRestoredPreferences: () => ipc.invoke(channels.appReadRestoredPreferences),
      clearRestoredPreferences: () => ipc.invoke(channels.appClearRestoredPreferences),
    },
    records: {
      list: (filter = {}) => ipc.invoke(channels.readerRecordsList, filter),
      save: (input) => ipc.invoke(channels.readerRecordsSave, input),
      remove: (request) => ipc.invoke(channels.readerRecordsRemove, request),
      sendToObsidian: request => ipc.invoke(channels.readerRecordsSendToObsidian, request),
    },
    library: {
      chooseTxtForEncoding: () => ipc.invoke(channels.libraryChooseTxtForEncoding),
      previewTxtEncoding: encoding => ipc.invoke(channels.libraryPreviewTxtEncoding, encoding),
      importTxtWithEncoding: encoding => ipc.invoke(channels.libraryImportTxtWithEncoding, encoding),
      list: () => ipc.invoke(channels.libraryList),
      importTxt: () => ipc.invoke(channels.libraryImportTxt),
      importEpub: () => ipc.invoke(channels.libraryImportEpub),
      importFiles: () => ipc.invoke(channels.libraryImportMixed),
      onImportProgress: (listener) => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = LibraryImportProgressSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data as LibraryImportProgress);
        };
        ipc.on(channels.libraryImportProgress, handler);
        return () => ipc.removeListener(channels.libraryImportProgress, handler);
      },
      remove: (bookIds, deleteOriginal) => ipc.invoke(channels.libraryRemove, { bookIds, ...(deleteOriginal ? { deleteOriginal } : {}) }),
      relocate: (bookId) => ipc.invoke(channels.libraryRelocate, { bookId }),
      updateBook: (input) => ipc.invoke(channels.libraryUpdateBook, input),
      setReadingState: (input) => ipc.invoke(channels.librarySetReadingState, input),
      setReadingStateBatch: input => ipc.invoke(channels.librarySetReadingStateBatch, input),
      updateTagsBatch: input => ipc.invoke(channels.libraryUpdateTagsBatch, input),
      chooseBookCover: bookId => ipc.invoke(channels.libraryChooseBookCover, { bookId }),
      clearBookCover: bookId => ipc.invoke(channels.libraryClearBookCover, { bookId }),
      listDuplicates: () => ipc.invoke(channels.libraryListDuplicates),
      mergeDuplicates: input => ipc.invoke(channels.libraryMergeDuplicates, input),
      revealInFolder: (bookId) => ipc.invoke(channels.libraryRevealInFolder, { bookId }),
      importDroppedFiles: async (files) => {
        const paths = [...new Set(files.flatMap(file => {
          try {
            const path = webUtils.getPathForFile(file);
            return formatFromFilename(path) ? [path] : [];
          } catch {
            return [];
          }
        }))];
        return paths.length ? ipc.invoke(channels.libraryImportPaths, { paths }) : { status: "cancelled" };
      },
      retryPreparation: (bookId) =>
        ipc.invoke(channels.libraryPreparationRetry, { bookId }),
      onPreparationChanged: (listener) => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = PublicPreparationEventSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data as PublicPreparationEvent);
        };
        ipc.on(channels.libraryPreparationChanged, handler);
        return () => ipc.removeListener(channels.libraryPreparationChanged, handler);
      },
    },
    collections: {
      list: () => ipc.invoke(channels.collectionsList),
      get: (id) => ipc.invoke(channels.collectionsGet, { id }),
      create: (name) => ipc.invoke(channels.collectionsCreate, { name }),
      rename: (id, name) => ipc.invoke(channels.collectionsRename, { id, name }),
      delete: (id) => ipc.invoke(channels.collectionsDelete, { id }),
      addBooks: (id, bookIds) => ipc.invoke(channels.collectionsAddBooks, { id, bookIds }),
      removeBooks: (id, bookIds) => ipc.invoke(channels.collectionsRemoveBooks, { id, bookIds }),
      reorder: (id, bookIds) => ipc.invoke(channels.collectionsReorder, { id, bookIds }),
      getMemberships: (bookIds) => ipc.invoke(channels.collectionsGetMemberships, { bookIds }),
      listUnorganized: () => ipc.invoke(channels.collectionsListUnorganized),
      importFolder: (targetCollectionId) => targetCollectionId
        ? ipc.invoke(channels.collectionsImportFolder, { id: targetCollectionId })
        : ipc.invoke(channels.collectionsImportFolder),
      importOrganizedFolder: () => ipc.invoke(channels.collectionsImportOrganizedFolder),
      importFiles: (id) => ipc.invoke(channels.collectionsImportFiles, { id }),
      onFolderImportProgress: (listener) => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = FolderCollectionImportProgressSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data as FolderCollectionImportProgress);
        };
        ipc.on(channels.collectionsImportFolderProgress, handler);
        return () => ipc.removeListener(channels.collectionsImportFolderProgress, handler);
      },
    },
    reader: {
      onPrepareToClose: (listener) => {
        closeListeners.add(listener);
        return () => { closeListeners.delete(listener); };
      },
      open: (bookId) => ipc.invoke(channels.readerOpen, { bookId }),
      getEpubBinary: (bookId, sourceRevision) =>
        ipc.invoke(channels.readerEpubBinary, { bookId, sourceRevision }),
      canResume: (bookId, sourceRevision) =>
        ipc.invoke(channels.readerCanResume, { bookId, sourceRevision }),
      getChapter: (bookId, chapterId) => ipc.invoke(channels.readerChapter, { bookId, chapterId }),
      saveProgress: (bookId, sessionId, location) =>
        ipc.invoke(channels.readerSaveProgress, { bookId, sessionId, location }),
      closeSession: (bookId, sessionId, location) =>
        ipc.invoke(channels.readerCloseSession, { bookId, sessionId, location }),
    },
    settings: {
      getReadingAnalytics: request => ipc.invoke(channels.readingAnalytics, request),
      exportReadingCard: bytes => ipc.invoke(channels.readingCardExport, bytes),
      getCompanion: () => ipc.invoke(channels.companionGet),
      setCompanion: value => ipc.invoke(channels.companionSet, value),
      onCompanionChanged: listener => {
        const receive = (_event: unknown, value: unknown) => {
          const parsed = CompanionStateSchema.safeParse(value);
          if (parsed.success) listener(parsed.data);
        };
        ipc.on(channels.companionChanged, receive);
        return () => ipc.removeListener(channels.companionChanged, receive);
      },
      getReducedMotion: () => ipc.invoke(channels.settingsReducedMotionGet),
      setReducedMotion: value => ipc.invoke(channels.settingsReducedMotionSet, value),
      getTxtPreferences: (bookId) => ipc.invoke(channels.settingsTxtGet, { bookId }),
      saveTxtPreferences: (bookId, value) => ipc.invoke(channels.settingsTxtSave, { bookId, value }),
      getAppearance: () => ipc.invoke(channels.settingsGet),
      updateAppearance: (value: ReadingAppearance) => ipc.invoke(channels.settingsUpdate, value),
      getShortcuts: () => ipc.invoke(channels.settingsShortcutsGet),
      updateShortcuts: (value: ReaderShortcutProfileV1) =>
        ipc.invoke(channels.settingsShortcutsUpdate, value),
    },
    search: {
      fulltext: (request) => ipc.invoke(channels.searchFulltext, request),
    },
    scan: {
      /**
       * Opens a folder picker in the main process. The chosen path never crosses back
       * here — only a display name — so the renderer cannot learn or leak where the
       * user keeps their books.
       */
      chooseFolder: () => ipc.invoke(channels.scanChooseFolder),
      start: () => ipc.invoke(channels.scanStart),
      active: () => ipc.invoke(channels.scanActive),
      pause: (jobId: string) => ipc.invoke(channels.scanPause, { jobId }),
      resume: (jobId: string) => ipc.invoke(channels.scanResume, { jobId }),
      cancel: (jobId: string) => ipc.invoke(channels.scanCancel, { jobId }),
      overview: () => ipc.invoke(channels.scanOverview),
      findings: (request) => ipc.invoke(channels.scanFindings, request),
      decide: (request) => ipc.invoke(channels.scanDecide, request),
      decideBatch: (request) => ipc.invoke(channels.scanDecideBatch, request),
      files: (request) => ipc.invoke(channels.scanFiles, request),
      importFiles: (request) => ipc.invoke(channels.scanImport, request),
      organize: (request) => ipc.invoke(channels.scanOrganize, request),
      cancelImport: () => ipc.invoke(channels.scanImportCancel),
      activeImport: () => ipc.invoke(channels.scanImportActive),
      onProgress: (listener: (snapshot: LibraryScanSnapshot) => void) => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = LibraryScanSnapshotSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data as LibraryScanSnapshot);
        };
        ipc.on(channels.scanProgress, handler);
        return () => ipc.removeListener(channels.scanProgress, handler);
      },
      onImportProgress: (listener: (progress: ScanImportProgress) => void) => {
        const handler = (_event: unknown, payload: unknown) => {
          const parsed = ScanImportProgressSchema.safeParse(payload);
          if (parsed.success) listener(parsed.data as ScanImportProgress);
        };
        ipc.on(channels.scanImportProgress, handler);
        return () => ipc.removeListener(channels.scanImportProgress, handler);
      },
    },
  };
}

export function shouldExposeReaderApi(isMainFrame: boolean): boolean {
  return isMainFrame;
}

if (shouldExposeReaderApi(process.isMainFrame)) {
  contextBridge.exposeInMainWorld("readerApi", Object.freeze(createReaderApi(electronIpc)));
}
