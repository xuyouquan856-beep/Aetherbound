import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell, type IpcMainInvokeEvent, type WebContents } from "electron";
import { z } from "zod";
import { extrasChannels, FontEntrySchema, DictionaryEntrySchema, IndexOverviewSchema, ReadingStatisticsSchema } from "../../shared/reader-extras.js";
import {
  AppInfoSchema, BookDetailsSchema, BookSummarySchema, ChapterContentSchema,
  SaveTxtPreferencesSchema, TxtPreferencesScopeSchema,
  CollectionBookIdsRequestSchema, CollectionCreateRequestSchema,
  CollectionDetailsSchema, CollectionIdRequestSchema, CollectionMembershipSchema,
  CollectionMembershipsRequestSchema, CollectionRenameRequestSchema,
  CollectionSummarySchema, FolderCollectionImportProgressSchema,
  FolderCollectionImportResultSchema,
  EpubBinaryRequestSchema, EpubBinaryResponseSchema, EpubBookSummarySchema,
  FulltextSearchRequestSchema, FulltextSearchResponseSchema,
  LibraryImportBatchResultSchema,
  LibraryBackupPreferencesSchema,
  LibraryImportPathsRequestSchema,
  LibraryImportProgressSchema,
  LibraryRemoveRequestSchema, LibraryRemoveResultSchema,
  LibrarySetReadingStateRequestSchema,
  LibraryBatchReadingStateSchema, LibraryBatchTagsSchema, LibraryDuplicateGroupSchema,
  LibraryMergeDuplicatesResultSchema, LibraryMergeDuplicatesSchema,
  LibraryUpdateBookRequestSchema,
  PublicPreparationEventSchema,
  ReaderShortcutProfileSchema, ReadingAppearanceSchema, ReadingLocationSchema, ReducedMotionSchema, CompanionPreferencesSchema, CompanionStateSchema,
  ReadingAnalyticsRequestSchema, ReadingAnalyticsSchema, ReadingCardPngSchema,
  RetainedReaderRequestSchema,
  LibraryScanJobRequestSchema,
  LibraryScanSnapshotSchema,
  ScanFolderSelectionSchema,
  ScanOverviewSchema,
  ScanFindingListRequestSchema,
  ScanFindingListSchema,
  ScanDecisionRequestSchema,
  ScanDecisionResultSchema,
  ScanBatchDecisionRequestSchema,
  ScanBatchDecisionResultSchema,
  ScanFileListRequestSchema,
  ScanFileListSchema,
  ScanImportRequestSchema,
  ScanOrganizeRequestSchema,
  ScanImportProgressSchema,
} from "../../shared/contracts.js";
import { channels } from "../../shared/ipc.js";
import { ListReadingRecordsSchema, ObsidianHandoffRequestSchema, ReadingRecordSchema, RemoveReadingRecordSchema, SaveReadingRecordSchema } from "../../shared/reading-records.js";
import { publicError, ReaderError } from "../../shared/errors.js";
import { resolveTxtChapterLayout } from "../../formats/txt/locator.js";
import { basename, extname } from "node:path";
import { open, realpath, stat, writeFile } from "node:fs/promises";
import type { Services } from "../bootstrap/services.js";
import { moveFileToRecycleBin } from "../trash/recycle-bin.js";
import { validatedHandler } from "./validated-handler.js";
import { runBackupTask } from "../run-backup-task.js";
import { TxtEncodings } from "../../shared/txt-encodings.js";
import { TxtPreferencesSchema } from "../../shared/txt-chapter-rule.js";
import { BookFormats, formatFromExtension, type BookFormat } from "../../shared/book-formats.js";
import { decodeTxt } from "../../formats/txt/decode.js";
import { sendRecordToObsidian } from "../obsidian-handoff.js";
import { WindowTitleBarAppearanceSchema } from "../../shared/window-title-bar.js";
import { setWindowTitleBar } from "../window-title-bar.js";
import { showOriginalRecovery } from "../trash/original-recovery-notice.js";
import type { RecycleRecovery } from "../../backend/library/recycle-original.js";
import { BookDuplicatesService } from "../../backend/library/book-duplicates-service.js";
import { MAX_EPUB_COVER_BYTES } from "../../formats/epub/cover.js";
import { readingAnalytics } from "../../backend/sessions/reading-analytics.js";
import { runTxtOpenTask } from "../run-reader-compute-task.js";
import { SaveSyncConfigurationSchema, SyncStatusSchema } from "../../shared/sync.js";

const bookIdSchema = z.string().min(1).max(128).regex(/^[^\\/:]+$/);
const bookRequest = z.object({ bookId: bookIdSchema }).strict();
const chapterRequest = z.object({ bookId: z.string().min(1), chapterId: z.string().min(1) }).strict();
const saveRequest = z.object({ bookId: z.string().min(1), sessionId: z.string().min(1), location: ReadingLocationSchema }).strict();
const closeRequest = z.object({ bookId: z.string().min(1), sessionId: z.string().min(1), location: ReadingLocationSchema.nullable() }).strict();

function register(
  channel: string,
  handler: (payload: unknown, event: IpcMainInvokeEvent) => Promise<unknown>,
) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      assertTrustedSender(event);
      return await handler(payload, event);
    }
    catch (error) {
      // The renderer only ever receives a stable public code, so without this the
      // real cause of an IPC failure is unrecoverable from a user report.
      logIpcFailure(channel, error);
      throw new Error(JSON.stringify(publicError(error)));
    }
  });
}

const MAX_LOGGED_STACK_LENGTH = 4000;

function logIpcFailure(channel: string, error: unknown) {
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`[ipc] ${channel} failed: ${detail.slice(0, MAX_LOGGED_STACK_LENGTH)}`);
}

export function isTrustedRendererUrl(urlStr: string): boolean {
  try {
    const url = new URL(urlStr);
    const isBundledRenderer = url.protocol === "reader-app:" && url.hostname === "bundle" && url.pathname === "/index.html";
    if (app.isPackaged) return isBundledRenderer;
    if (process.env.ELECTRON_RENDERER_URL) {
      const expected = new URL(process.env.ELECTRON_RENDERER_URL);
      return url.origin === expected.origin;
    }
    return isBundledRenderer;
  } catch {
    return false;
  }
}

function assertTrustedSender(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) throw new ReaderError("INVALID_REQUEST", "Untrusted IPC frame.");
  if (!isTrustedRendererUrl(frame.url)) {
    throw new ReaderError("INVALID_REQUEST", "Untrusted IPC origin.");
  }
}

export function registerIpc(services: Services, rendererReady?: (sender: WebContents) => void, companion?: import("../companion-window.js").CompanionWindow) {
  register(channels.syncGet, validatedHandler(z.void(), SyncStatusSchema, () => services.sync.get()));
  register(channels.syncSave, validatedHandler(SaveSyncConfigurationSchema, SyncStatusSchema, input => services.sync.save(input)));
  register(channels.syncTest, validatedHandler(z.void(), SyncStatusSchema, () => services.sync.test()));
  register(channels.syncRun, validatedHandler(z.void(), SyncStatusSchema, () => services.sync.syncNow()));
  register(channels.syncActiveBook, validatedHandler(bookIdSchema.nullable(), z.void(), bookId => services.sync.setActiveBook(bookId)));
  register(channels.syncChooseFolder, (payload, event) => validatedHandler(z.void(), z.string().max(2048).nullable(), async () => {
    const options = { title: "选择本地同步目录", properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const selection = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    if (selection.canceled || !selection.filePaths[0]) return null;
    return services.sync.authorizeFolder(await realpath(selection.filePaths[0]));
  })(payload));
  register(channels.readingAnalytics, validatedHandler(ReadingAnalyticsRequestSchema, ReadingAnalyticsSchema, request => readingAnalytics(services.db.db, request)));
  register(channels.readingCardExport, (payload, event) => validatedHandler(ReadingCardPngSchema, z.boolean(), async bytes => {
    const buffer = Buffer.from(bytes);
    if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || buffer.toString("ascii", 12, 16) !== "IHDR"
      || buffer.readUInt32BE(16) !== 1000 || buffer.readUInt32BE(20) !== 720 || nativeImage.createFromBuffer(buffer).isEmpty()) {
      throw new ReaderError("INVALID_REQUEST", "阅读卡片图像无效。");
    }
    const options = { title: "导出星海阅读卡片", defaultPath: "星海阅读卡片.png", filters: [{ name: "PNG 图像", extensions: ["png"] }] };
    const parent = BrowserWindow.fromWebContents(event.sender);
    const selection = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (selection.canceled || !selection.filePath) return false;
    await writeFile(selection.filePath, buffer);
    return true;
  })(payload));
  if (companion) {
    register(channels.companionGet, validatedHandler(z.void(), CompanionStateSchema, () => companion.get()));
    register(channels.companionSet, validatedHandler(CompanionPreferencesSchema.partial(), CompanionStateSchema, value => companion.update(value)));
  }
  let duplicates: BookDuplicatesService | undefined;
  const duplicateService = () => duplicates ??= new BookDuplicatesService(services.db.db, { openTxt: runTxtOpenTask });
  const extras = services.readerExtras;
  register(extrasChannels.fonts, validatedHandler(z.void(), z.object({ system: z.array(z.string().max(200)), custom: z.array(FontEntrySchema) }).strict(), () => extras.fonts()));
  register(extrasChannels.importFont, validatedHandler(z.void(), FontEntrySchema.nullable(), () => extras.importFont()));
  register(extrasChannels.removeFont, validatedHandler(z.object({ id: z.string().uuid() }).strict(), z.void(), ({ id }) => extras.removeFont(id)));
  register(extrasChannels.lookup, validatedHandler(z.object({ word: z.string().trim().min(1).max(200), online: z.boolean() }).strict(), DictionaryEntrySchema.nullable(), ({ word, online }) => extras.lookup(word, online)));
  register(extrasChannels.importDictionary, validatedHandler(z.void(), z.number().nullable(), () => extras.importDictionary()));
  register(extrasChannels.dictionaryInfo, validatedHandler(z.void(), z.object({ entries:z.number().int().min(0).max(50_000) }).strict(), () => extras.dictionaryInfo()));
  register(extrasChannels.statistics, validatedHandler(z.object({ bookId: bookIdSchema.optional() }).strict(), ReadingStatisticsSchema, ({ bookId }) => extras.statistics(bookId)));
  register(extrasChannels.recordTime, validatedHandler(z.object({ bookId: bookIdSchema, sessionId: z.string().min(1).max(128), seconds: z.number().min(0).max(366 * 86400) }).strict(), z.void(), ({ bookId, sessionId, seconds }) => extras.recordTime(bookId, sessionId, seconds)));
  const preset = z.object({ name: z.string().trim().min(1).max(40), appearance: ReadingAppearanceSchema }).strict();
  register(extrasChannels.presets, validatedHandler(z.void(), z.array(preset), () => extras.presets()));
  register(extrasChannels.savePreset, validatedHandler(preset, z.void(), ({ name, appearance }) => extras.savePreset(name, appearance)));
  register(extrasChannels.removePreset, validatedHandler(z.object({ name: z.string().min(1).max(40) }).strict(), z.void(), ({ name }) => extras.removePreset(name)));
  const indexOverview = async () => {
    const books = await services.library.listBooks();
    const overview = { ready: 0, pending: 0, error: 0, total: books.length };
    for (const book of books) {
      const index = services.textIndexer.getIndexState(book.id);
      let revision: string | undefined;
      try { revision = services.library.getSourceForBook(book.id).sourceRevision; } catch { /* Unavailable originals stay outside the ready count. */ }
      const state = index?.sourceRevision === revision ? index?.state : undefined;
      if (state === "ready") overview.ready++;
      else if (state === "error") overview.error++;
      else overview.pending++;
    }
    return overview;
  };
  register(extrasChannels.overview, validatedHandler(z.void(), IndexOverviewSchema, indexOverview));
  register(extrasChannels.retry, validatedHandler(z.void(), z.void(), async () => {
    for (const book of await services.library.listBooks()) {
      if (book.availabilityStatus === "available" && (book.format === "txt" || book.preparationStatus === "ready")) services.textIndexer.enqueue(book.id);
    }
  }));
  register(channels.appSetWindowTitleBar, (payload, event) =>
    validatedHandler(WindowTitleBarAppearanceSchema, z.void(), appearance => {
      setWindowTitleBar(BrowserWindow.fromWebContents(event.sender), appearance);
      if (appearance.kind === "library") {
        services.sync?.schedule(5000);
      }
    })(payload));
  register(channels.appExternalOpenReady, (payload, event) =>
    validatedHandler(z.void(), z.void(), () => rendererReady?.(event.sender))(payload));
  const encodingSources = new WeakMap<IpcMainInvokeEvent["sender"], string>();
  const encodingSchema = z.enum(TxtEncodings);
  const getEncodingSource = (sender: IpcMainInvokeEvent["sender"]) => {
    const source = encodingSources.get(sender);
    if (!source) throw new ReaderError("INVALID_REQUEST", "请先选择 TXT 文件。");
    return source;
  };
  register(channels.libraryChooseTxtForEncoding, async (payload, event) =>
    validatedHandler(z.void(), z.string().max(260).nullable(), async () => {
      encodingSources.delete(event.sender);
      const selection = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "TXT 书籍", extensions: ["txt"] }] });
      const path = selection.filePaths[0];
      if (selection.canceled || !path) return null;
      if (extname(path).toLowerCase() !== ".txt") throw new ReaderError("FORMAT_NOT_SUPPORTED", "请选择 TXT 文件。");
      encodingSources.set(event.sender, path);
      return basename(path);
    })(payload));
  register(channels.libraryPreviewTxtEncoding, async (payload, event) =>
    validatedHandler(encodingSchema, z.string().max(2000), async encoding => {
      const handle = await open(getEncodingSource(event.sender), "r");
      try {
        const buffer = Buffer.alloc(8192);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        return decodeTxt(buffer.subarray(0, bytesRead), encoding).text.slice(0, 2000);
      } finally { await handle.close(); }
    })(payload));
  register(channels.libraryImportTxtWithEncoding, async (payload, event) =>
    validatedHandler(encodingSchema, BookSummarySchema, async encoding => {
      const book = await services.library.importTxt(getEncodingSource(event.sender), undefined, encoding);
      encodingSources.delete(event.sender);
      services.textIndexer.enqueue(book.id);
      return book;
    })(payload));
  services.preparations.subscribe((value) => {
    const event = PublicPreparationEventSchema.parse(value);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!isTrustedRendererUrl(window.webContents.getURL())) continue;
      window.webContents.send(channels.libraryPreparationChanged, event);
    }
  });
  services.scan.jobs.subscribe((value) => {
    // Re-validated on the way out as well as in the preload: a scan snapshot is built
    // from database rows and counters, and this is the boundary it crosses.
    const parsed = LibraryScanSnapshotSchema.safeParse(value);
    if (!parsed.success) return;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!isTrustedRendererUrl(window.webContents.getURL())) continue;
      window.webContents.send(channels.scanProgress, parsed.data);
    }
  });
  services.scan.imports.subscribe((value) => {
    const parsed = ScanImportProgressSchema.safeParse(value);
    if (!parsed.success) return;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!isTrustedRendererUrl(window.webContents.getURL())) continue;
      window.webContents.send(channels.scanImportProgress, parsed.data);
    }
  });
  async function chooseAndImportMixed(event: IpcMainInvokeEvent) {
    const selection = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "书籍文件", extensions: [...BookFormats] }],
    });
    if (selection.canceled || selection.filePaths.length === 0) {
      return { status: "cancelled" as const };
    }
    const files = selection.filePaths.map((path) => ({
      path,
      format: formatFromExtension(extname(path)) ?? "txt",
    }));
    const items = await services.importer.importMixedFiles(files, (progress) => {
      event.sender.send(channels.libraryImportProgress, LibraryImportProgressSchema.parse(progress));
    });
    return { status: "completed" as const, items };
  }
  register(channels.appOpenExternalUrl, validatedHandler(
    z.string().max(2048).url().refine(value => ["http:", "https:"].includes(new URL(value).protocol)),
    z.void(), async url => { await shell.openExternal(url); },
  ));
  register(channels.appInfo, validatedHandler(z.void(), AppInfoSchema, () => ({ name: "Aetherbound", version: app.getVersion(), platform: process.platform })));
  register(channels.appExportLibraryBackup, validatedHandler(LibraryBackupPreferencesSchema, z.boolean(), async preferences => {
    const selection = await dialog.showSaveDialog({
      title: "备份书库",
      defaultPath: `Aetherbound-${new Date().toISOString().slice(0, 10)}.db`,
      filters: [{ name: "Aetherbound 书库", extensions: ["db"] }],
    });
    if (selection.canceled || !selection.filePath) return false;
    await runBackupTask("export", services.db, selection.filePath, preferences);
    return true;
  }));
  register(channels.appRestoreLibraryBackup, validatedHandler(LibraryBackupPreferencesSchema, z.boolean(), async preferences => {
    const selection = await dialog.showOpenDialog({
      title: "选择书库备份", properties: ["openFile"],
      filters: [{ name: "Aetherbound 书库", extensions: ["db"] }],
    });
    if (selection.canceled || !selection.filePaths[0]) return false;
    const confirmation = await dialog.showMessageBox({
      type: "warning",
      title: "还原书库",
      message: "要在下次启动时还原这份书库吗？",
      detail: "还原会换回备份中的书目、进度、记录和设置。应用会保留当前数据库的快照，原始书籍文件仍在原目录。",
      buttons: ["取消", "下次启动时还原"], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (confirmation.response !== 1) return false;
    await runBackupTask("restore", services.db, selection.filePaths[0], preferences);
    return true;
  }));
  register(channels.appReadRestoredPreferences, validatedHandler(z.void(), LibraryBackupPreferencesSchema.nullable(), () => {
    const raw = services.db.db.prepare("SELECT value_json FROM settings WHERE key='restoredLocalPreferences'").pluck().get();
    return typeof raw === "string" ? JSON.parse(raw) : null;
  }));
  register(channels.appClearRestoredPreferences, validatedHandler(z.void(), z.void(), () => {
    services.db.db.prepare("DELETE FROM settings WHERE key='restoredLocalPreferences'").run();
  }));
  register(channels.libraryList, validatedHandler(z.void(), z.array(BookSummarySchema), () => services.library.listBooks()));
  register(channels.libraryImportTxt, validatedHandler(z.void(), LibraryImportBatchResultSchema, async () => {
    const selection = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "TXT 小说", extensions: ["txt"] }],
    });
    if (selection.canceled || selection.filePaths.length === 0) {
      return { status: "cancelled" as const };
    }
    return services.importer.importFiles(selection.filePaths, "txt");
  }));
  register(channels.libraryImportEpub, validatedHandler(z.void(), LibraryImportBatchResultSchema, async () => {
    const selection = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "EPUB 电子书", extensions: ["epub"] }],
    });
    if (selection.canceled || selection.filePaths.length === 0) {
      return { status: "cancelled" as const };
    }
    return services.importer.importFiles(selection.filePaths, "epub");
  }));
  register(channels.libraryImportMixed, async (payload, event) =>
    validatedHandler(z.void(), LibraryImportBatchResultSchema, () => chooseAndImportMixed(event))(payload),
  );
  register(channels.libraryRemove, validatedHandler(
    LibraryRemoveRequestSchema,
    LibraryRemoveResultSchema,
    async ({ bookIds, deleteOriginal }) => {
      const recoveries: RecycleRecovery[] = [];
      const result = await services.library.removeBooks(bookIds, {
        deleteOriginal,
        moveToTrash: moveFileToRecycleBin,
        onRecovery: recovery => recoveries.push(recovery),
      });
      if (recoveries.length) void showOriginalRecovery(recoveries).catch(() => undefined);
      return result;
    },
  ));
  register(channels.libraryPreparationRetry, validatedHandler(
    bookRequest,
    z.void(),
    ({ bookId }) => services.preparations.retry(bookId),
  ));
  register(channels.libraryRelocate, validatedHandler(
    bookRequest,
    BookSummarySchema.nullable(),
    async ({ bookId }) => {
      const book = services.library.getBook(bookId);
      const selection = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: [{ name: `${book.format.toUpperCase()} 书籍`, extensions: [book.format] }],
      });
      if (selection.canceled || selection.filePaths.length === 0) {
        return null;
      }
      const updated = await services.library.replaceSource(bookId, selection.filePaths[0]);
      if (updated.format === "txt") services.textIndexer.enqueue(updated.id);
      return updated;
    },
  ));
  register(channels.libraryUpdateBook, validatedHandler(
    LibraryUpdateBookRequestSchema,
    BookSummarySchema,
    ({ bookId, ...metadata }) => services.library.updateBookMetadata(bookId, metadata),
  ));
  register(channels.librarySetReadingState, validatedHandler(
    LibrarySetReadingStateRequestSchema,
    BookSummarySchema,
    ({ bookId, state }) => services.library.setReadingState(bookId, state),
  ));
  register(channels.librarySetReadingStateBatch, validatedHandler(
    LibraryBatchReadingStateSchema, z.void(), ({ bookIds, state }) => {
      services.db.db.transaction(() => {
        for (const bookId of bookIds) services.library.setReadingState(bookId, state);
      })();
    },
  ));
  register(channels.libraryUpdateTagsBatch, validatedHandler(
    LibraryBatchTagsSchema, z.void(), ({ bookIds, tags, operation }) =>
      services.library.updateBookTags(bookIds, tags, operation),
  ));
  register(channels.libraryChooseBookCover, validatedHandler(
    bookRequest, BookSummarySchema.nullable(), async ({ bookId }) => {
      const selection = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: [{ name: "书籍封面", extensions: ["png", "jpg", "jpeg", "webp"] }],
      });
      const path = selection.filePaths[0];
      if (selection.canceled || !path) return null;
      const file = await open(path, "r");
      try {
        const facts = await file.stat();
        if (!facts.isFile() || facts.size <= 0 || facts.size > MAX_EPUB_COVER_BYTES) {
          throw new ReaderError("INVALID_REQUEST", "封面应为不超过 8 MiB 的图片文件。");
        }
        const buffer = new Uint8Array(facts.size);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
          if (bytesRead === 0) throw new ReaderError("FILE_NOT_READABLE", "封面文件发生变化，请重新选择。");
          offset += bytesRead;
        }
        return services.library.setCustomCover(bookId, buffer);
      } finally { await file.close(); }
    },
  ));
  register(channels.libraryClearBookCover, validatedHandler(
    bookRequest, BookSummarySchema, ({ bookId }) => services.library.clearCustomCover(bookId),
  ));
  register(channels.libraryListDuplicates, validatedHandler(
    z.void(), z.array(LibraryDuplicateGroupSchema), () => duplicateService().list(),
  ));
  register(channels.libraryMergeDuplicates, validatedHandler(
    LibraryMergeDuplicatesSchema, LibraryMergeDuplicatesResultSchema, async input => {
      const result = await duplicateService().merge(input);
      for (const bookId of input.duplicateBookIds) services.textIndexer.removeBook(bookId);
      services.library.resetCoverCache();
      return result;
    },
  ));
  register(channels.libraryRevealInFolder, validatedHandler(
    bookRequest,
    z.boolean(),
    async ({ bookId }) => {
      const path = services.library.getOriginalPathForReveal(bookId);
      const present = await stat(path).then((s) => s.isFile()).catch(() => false);
      if (!present) return false;
      shell.showItemInFolder(path);
      return true;
    },
  ));
  register(channels.libraryImportPaths, async (payload, event) =>
    validatedHandler(
      LibraryImportPathsRequestSchema,
      LibraryImportBatchResultSchema,
      async ({ paths }) => {
        const validFiles: Array<{ path: string; format: BookFormat }> = [];
        for (const rawPath of paths) {
          const format = formatFromExtension(extname(rawPath));
          if (!format) continue;
          validFiles.push({
            path: rawPath,
            format,
          });
        }
        if (validFiles.length === 0) {
          return { status: "cancelled" as const };
        }
        const items = await services.importer.importMixedFiles(validFiles, (progress) => {
          event.sender.send(channels.libraryImportProgress, LibraryImportProgressSchema.parse(progress));
        });
        return { status: "completed" as const, items };
      },
    )(payload),
  );
  register(channels.collectionsList, validatedHandler(
    z.void(),
    z.array(CollectionSummarySchema),
    () => services.collections.list(),
  ));
  register(channels.collectionsGet, validatedHandler(
    CollectionIdRequestSchema,
    CollectionDetailsSchema,
    ({ id }) => services.collections.get(id),
  ));
  register(channels.collectionsCreate, validatedHandler(
    CollectionCreateRequestSchema,
    CollectionDetailsSchema,
    ({ name }) => services.collections.create(name),
  ));
  register(channels.collectionsRename, validatedHandler(
    CollectionRenameRequestSchema,
    CollectionDetailsSchema,
    ({ id, name }) => services.collections.rename(id, name),
  ));
  register(channels.collectionsDelete, validatedHandler(
    CollectionIdRequestSchema,
    z.void(),
    ({ id }) => services.collections.delete(id),
  ));
  register(channels.collectionsAddBooks, validatedHandler(
    CollectionBookIdsRequestSchema,
    CollectionDetailsSchema,
    ({ id, bookIds }) => services.collections.addBooks(id, bookIds),
  ));
  register(channels.collectionsRemoveBooks, validatedHandler(
    CollectionBookIdsRequestSchema,
    CollectionDetailsSchema,
    ({ id, bookIds }) => services.collections.removeBooks(id, bookIds),
  ));
  register(channels.collectionsReorder, validatedHandler(
    CollectionBookIdsRequestSchema,
    CollectionDetailsSchema,
    ({ id, bookIds }) => services.collections.reorder(id, bookIds),
  ));
  register(channels.collectionsGetMemberships, validatedHandler(
    CollectionMembershipsRequestSchema,
    z.array(CollectionMembershipSchema),
    ({ bookIds }) => services.collections.getMemberships(bookIds),
  ));
  register(channels.collectionsListUnorganized, validatedHandler(
    z.void(),
    z.array(BookSummarySchema),
    () => services.collections.listUnorganized(),
  ));
  register(channels.collectionsImportFolder, async (payload, event) =>
    validatedHandler(
      z.union([z.void(), CollectionIdRequestSchema]),
      FolderCollectionImportResultSchema,
      async (request) => {
        const selection = await dialog.showOpenDialog({ properties: ["openDirectory"] });
        if (selection.canceled || selection.filePaths.length === 0) {
          return { status: "cancelled" as const };
        }
        return services.folderCollectionImporter.import(selection.filePaths[0], (progress) => {
          const safe = FolderCollectionImportProgressSchema.parse(progress);
          event.sender.send(channels.collectionsImportFolderProgress, safe);
        }, request?.id);
      },
    )(payload),
  );
  register(channels.collectionsImportOrganizedFolder, async (payload, event) =>
    validatedHandler(z.void(), FolderCollectionImportResultSchema, async () => {
      const selection = await dialog.showOpenDialog({ properties: ["openDirectory"] });
      if (selection.canceled || selection.filePaths.length === 0) {
        return { status: "cancelled" as const };
      }
      return services.folderCollectionImporter.importOrganized(selection.filePaths[0], (progress) => {
        event.sender.send(channels.collectionsImportFolderProgress, FolderCollectionImportProgressSchema.parse(progress));
      });
    })(payload),
  );
  register(channels.collectionsImportFiles, async (payload, event) =>
    validatedHandler(CollectionIdRequestSchema, LibraryImportBatchResultSchema, async ({ id }) => {
      await services.collections.get(id);
      const result = await chooseAndImportMixed(event);
      if (result.status === "completed") {
        const ids = [...new Set(result.items.flatMap((item) =>
          item.status === "imported" || item.status === "duplicate" ? [item.book.id] : []))];
        for (let index = 0; index < ids.length; index += 1000) {
          await services.collections.addBooks(id, ids.slice(index, index + 1000));
        }
      }
      return result;
    })(payload),
  );

  register(channels.readerOpen, validatedHandler(bookRequest, BookDetailsSchema, async ({ bookId }) => {
    const book = services.library.getBook(bookId);
    if (book.format !== "txt") {
      await services.preparations.ensureReady(bookId);
      const publication = await services.library.readPublication(bookId);
      const source = services.library.getSourceForBook(bookId);
      const persisted = services.progress.get(bookId);
      const savedLocation = persisted?.format === "epub" ? persisted : null;
      const sessionId = services.sessions.openSession(bookId, source.sourceRevision, savedLocation);
      return { book: EpubBookSummarySchema.parse(services.library.getBook(bookId)), sourceRevision: source.sourceRevision, publication, savedLocation, sessionId };
    }
    const document = await services.library.readDocument(bookId);
    const source = services.library.getSourceForBook(bookId);
    if (source.sourceRevision !== document.sourceRevision) {
      throw new ReaderError("SOURCE_CHANGED", "读取期间源文件已更新，请重新打开。");
    }
    services.textIndexer.enqueue(bookId);
    const persistedLocation = services.progress.get(bookId);
    let savedLocation = persistedLocation?.format === "txt" ? persistedLocation : null;
    let approximateResume = false;
    if (savedLocation) {
      const resolved = resolveTxtChapterLayout(document.chapters, document.text, savedLocation, source.sourceRevision);
      const changed = savedLocation.sourceRevision !== resolved.location.sourceRevision
        || savedLocation.primary.chapterId !== resolved.location.primary.chapterId;
      savedLocation = resolved.location;
      approximateResume = resolved.approximate;
      if (changed && !approximateResume) services.progress.save(bookId, savedLocation, new Date().toISOString());
    }
    const sessionId = services.sessions.openSession(bookId, source.sourceRevision, savedLocation);
    return { book, sourceRevision: source.sourceRevision, chapters: document.chapters, savedLocation, sessionId, ...(approximateResume && { approximateResume }) };
  }));
  register(channels.readerEpubBinary, validatedHandler(
    EpubBinaryRequestSchema,
    EpubBinaryResponseSchema,
    (request) => services.epubBinary.read(request),
  ));
  register(channels.readerCanResume, validatedHandler(
    RetainedReaderRequestSchema,
    z.boolean(),
    ({ bookId, sourceRevision }) => services.library.isSourceCurrent(bookId, sourceRevision, true),
  ));
  register(channels.readerChapter, validatedHandler(chapterRequest, ChapterContentSchema, ({ bookId, chapterId }) => services.library.getChapter(bookId, chapterId)));
  register(channels.readerSaveProgress, validatedHandler(saveRequest, z.void(), ({ bookId, sessionId, location }) => services.sessions.heartbeat(sessionId, bookId, location)));
  register(channels.readerCloseSession, validatedHandler(closeRequest, z.void(), async ({ bookId, sessionId, location }) => {
    await services.sessions.closeSession(sessionId, bookId, location);
    services.sync?.schedule(5000);
  }));
  register(channels.readerRecordsList, validatedHandler(
    ListReadingRecordsSchema, z.array(ReadingRecordSchema),
    (filter) => services.records.list(filter),
  ));
  register(channels.readerRecordsSave, validatedHandler(
    SaveReadingRecordSchema, ReadingRecordSchema,
    (input) => services.records.save(input),
  ));
  register(channels.readerRecordsRemove, validatedHandler(
    RemoveReadingRecordSchema, z.void(),
    (request) => services.records.remove(request),
  ));
  register(channels.readerRecordsSendToObsidian, validatedHandler(
    ObsidianHandoffRequestSchema, z.void(), request => sendRecordToObsidian(
      request, id => services.records.get(id), async url => {
        if (!app.getApplicationNameForProtocol("obsidian://")) throw new Error("Missing Obsidian protocol handler.");
        await shell.openExternal(url);
      },
    ),
  ));
  register(channels.settingsGet, validatedHandler(z.void(), ReadingAppearanceSchema, () => services.settings.getAppearance()));
  register(channels.settingsReducedMotionGet, validatedHandler(z.void(), ReducedMotionSchema, () => services.settings.getReducedMotion()));
  register(channels.settingsReducedMotionSet, validatedHandler(ReducedMotionSchema, ReducedMotionSchema, value => services.settings.saveReducedMotion(value)));
  register(channels.settingsTxtGet, validatedHandler(
    TxtPreferencesScopeSchema, TxtPreferencesSchema.nullable(),
    ({ bookId }) => services.settings.getTxtPreferences(bookId),
  ));
  register(channels.settingsTxtSave, validatedHandler(
    SaveTxtPreferencesSchema, z.void(),
    ({ bookId, value }) => {
      if (bookId && services.library.getBook(bookId).format !== "txt") {
        throw new ReaderError("INVALID_REQUEST", "这项设置仅适用于 TXT。");
      }
      services.settings.saveTxtPreferences(bookId, value);
    },
  ));
  register(channels.settingsUpdate, validatedHandler(ReadingAppearanceSchema, ReadingAppearanceSchema, (value) => services.settings.saveAppearance(value)));
  register(channels.settingsShortcutsGet, validatedHandler(
    z.void(),
    ReaderShortcutProfileSchema,
    () => services.settings.getShortcuts(),
  ));
  register(channels.settingsShortcutsUpdate, validatedHandler(
    ReaderShortcutProfileSchema,
    ReaderShortcutProfileSchema,
    (value) => services.settings.saveShortcuts(value),
  ));
  register(channels.searchFulltext, validatedHandler(
    FulltextSearchRequestSchema, FulltextSearchResponseSchema,
    async ({ query, limit, offset, format }) => {
      const results = services.textIndexer.search(query, limit, offset, format);
      return results.map(r => ({
        bookId: r.bookId,
        title: r.title,
        matchSnippet: r.matchSnippet,
        unitIndex: r.unitIndex,
      }));
    }
  ));
  registerScan(services);
}

/**
 * The folder-scan surface.
 *
 * Two rules hold across all of it. First, every handler goes through the same
 * `register` wrapper as everything else, so `assertTrustedSender` runs and a caller
 * from a non-main frame or an untrusted origin is rejected before the filesystem is
 * touched. Second, no handler accepts or returns a filesystem path: the folder is
 * chosen through a main-process dialog, and the renderer afterwards refers to it only
 * by the opaque root the main process remembers. A compromised renderer therefore
 * cannot point the scanner at an arbitrary directory, because it has no way to name
 * one.
 */
function registerScan(services: Services) {
  const { scan } = services;

  register(channels.scanChooseFolder, validatedHandler(
    z.void(),
    ScanFolderSelectionSchema,
    async () => {
      const selection = await dialog.showOpenDialog({
        title: "选择要扫描的书籍文件夹",
        properties: ["openDirectory"],
      });
      if (selection.canceled || selection.filePaths.length === 0) {
        return { status: "cancelled" as const };
      }

      const chosen = selection.filePaths[0];
      let canonical: string;
      try {
        canonical = await realpath(chosen);
      } catch {
        throw new ReaderError("FILE_NOT_READABLE", "无法读取所选文件夹。");
      }
      const facts = await stat(canonical).catch(() => null);
      if (!facts?.isDirectory()) {
        throw new ReaderError("INVALID_REQUEST", "所选项目不是文件夹。");
      }

      const now = new Date().toISOString();
      const displayName = basename(canonical) || canonical;
      // `countForPath` has to run before `ensureRoot`, which would otherwise create
      // the row and make every folder look like one we have seen before.
      const alreadyAuthorized = scan.roots.countForPath(canonical) > 0;
      scan.roots.ensureRoot(canonical, displayName, now);
      return { status: "selected" as const, displayName, alreadyAuthorized };
    },
  ));

  register(channels.scanStart, validatedHandler(
    z.void(),
    LibraryScanSnapshotSchema,
    () => scan.jobs.start(),
  ));

  register(channels.scanActive, validatedHandler(
    z.void(),
    LibraryScanSnapshotSchema.nullable(),
    () => scan.jobs.getActive(),
  ));

  register(channels.scanPause, validatedHandler(
    LibraryScanJobRequestSchema,
    LibraryScanSnapshotSchema,
    ({ jobId }) => scan.jobs.pause(jobId),
  ));

  register(channels.scanResume, validatedHandler(
    LibraryScanJobRequestSchema,
    LibraryScanSnapshotSchema,
    ({ jobId }) => scan.jobs.resume(jobId),
  ));

  register(channels.scanCancel, validatedHandler(
    LibraryScanJobRequestSchema,
    LibraryScanSnapshotSchema,
    ({ jobId }) => scan.jobs.cancel(jobId),
  ));

  register(channels.scanFindings, validatedHandler(
    ScanFindingListRequestSchema,
    ScanFindingListSchema,
    (request) => {
      const root = scan.review.requireActiveRoot();
      return scan.review.listFindings(root.id, request);
    },
  ));

  register(channels.scanOverview, validatedHandler(
    z.void(),
    ScanOverviewSchema,
    () => {
      const root = scan.review.requireActiveRoot();
      return scan.review.overview(root.id, root.rootPath);
    },
  ));

  register(channels.scanDecide, validatedHandler(
    ScanDecisionRequestSchema,
    ScanDecisionResultSchema,
    ({ findingId, decision }) => {
      const root = scan.review.requireActiveRoot();
      return scan.review.decide(root.id, root.rootPath, findingId, decision);
    },
  ));

  register(channels.scanDecideBatch, validatedHandler(
    ScanBatchDecisionRequestSchema,
    ScanBatchDecisionResultSchema,
    ({ kind, decision }) => {
      const root = scan.review.requireActiveRoot();
      return scan.review.decideBatch(root.id, root.rootPath, kind, decision);
    },
  ));

  register(channels.scanFiles, validatedHandler(
    ScanFileListRequestSchema,
    ScanFileListSchema,
    (request) => {
      const root = scan.review.requireActiveRoot();
      return scan.review.listFiles(root.id, root.rootPath, request);
    },
  ));

  register(channels.scanImport, validatedHandler(
    ScanImportRequestSchema,
    ScanImportProgressSchema,
    (request) => scan.imports.start({
      inventoryIds: request.scope === "all-unimported" ? null : request.inventoryIds,
    }),
  ));

  register(channels.scanOrganize, validatedHandler(
    ScanOrganizeRequestSchema,
    ScanImportProgressSchema,
    async ({ inventoryIds, collectionId, newCollectionName }) => {
      const collection = await scan.review.prepareCollection(newCollectionName, collectionId);
      return scan.imports.start({ inventoryIds, collection });
    },
  ));

  register(channels.scanImportCancel, validatedHandler(
    z.void(),
    ScanImportProgressSchema.nullable(),
    () => scan.imports.cancel(),
  ));

  register(channels.scanImportActive, validatedHandler(
    z.void(),
    ScanImportProgressSchema.nullable(),
    () => scan.imports.active(),
  ));
}
