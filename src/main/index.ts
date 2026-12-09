import { app, BrowserWindow, dialog, globalShortcut, Menu, protocol, session } from "electron";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { extname, join } from "node:path";
import { activateRecoveredReaderProfile, resolveActiveReaderProfile, resolveReaderDataRoot } from "./data-root-location.js";
import { createServices } from "./bootstrap/services.js";
import { isTrustedRendererUrl, registerIpc } from "./ipc/register-ipc.js";
import { createPublicationResponse } from "./protocols/publication-protocol.js";
import { createBundleResponse } from "./protocols/bundle-protocol.js";
import { coverThumbnailer } from "./covers/cover-thumbnail.js";
import { backfillCoverThumbnails } from "../backend/library/cover-thumbnail-backfill.js";
import { restoreLibraryIntoEmptyProfile } from "../backend/storage/database.js";
import { RestoreAttemptError } from "../backend/storage/library-backup.js";
import { channels } from "../shared/ipc.js";
import { libraryTitleBarOverlay } from "../shared/window-title-bar.js";
import { ExternalOpenQueue, openExternalTarget, parseExternalOpenArguments } from "./external-open.js";
import { setWindowTitleBar } from "./window-title-bar.js";
import { installWindowZoom } from "./window-zoom.js";
import { showOriginalRecovery } from "./trash/original-recovery-notice.js";
import { CompanionWindow } from "./companion-window.js";
import { RemoteProgressSchema } from "../shared/sync.js";

protocol.registerSchemesAsPrivileged([
  { scheme: "reader-app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: "reader-resource", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: "reader-rendition", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let services: ReturnType<typeof createServices> | undefined;
let companion: CompanionWindow | undefined;
let shutdownStarted = false;
let shutdownComplete = false;
let quitWhenMainCloses = false;
let mainWindow: BrowserWindow | undefined;
const externalOpens = new ExternalOpenQueue(async target => services
  ? openExternalTarget(target, services)
  : { kind: "error", code: "DATABASE_ERROR" });

const baseDataRoot = resolveReaderDataRoot(app.getPath("userData"), process.env.READER_DATA_ROOT);
let dataRoot = baseDataRoot;
let profileError: { cause: unknown } | undefined;

function createWindow() {
  const devUrl = getTrustedDevelopmentUrl();
  const applicationUrl = devUrl ?? "reader-app://bundle/index.html";
  const window = new BrowserWindow({
    title: "Aetherbound",
    icon: app.isPackaged ? process.execPath : join(app.getAppPath(), "build", "reader-icon-v2.ico"),
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 360,
    show: false,
    backgroundColor: libraryTitleBarOverlay.color,
    titleBarStyle: "hidden",
    titleBarOverlay: libraryTitleBarOverlay,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
    },
  });
  window.setMenu(null);
  installWindowZoom(window);
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") {
      event.preventDefault();
      window.setFullScreen(!window.isFullScreen());
    }
  });
  mainWindow = window;
  companion?.attach(window);
  window.webContents.on("did-start-navigation", details => {
    if (mainWindow === window && details.isMainFrame && !details.isSameDocument) {
      externalOpens.detach();
      setWindowTitleBar(window, { kind: "library" });
    }
  });
  window.webContents.on("render-process-gone", () => {
    if (mainWindow === window) {
      externalOpens.detach();
      setWindowTitleBar(window, { kind: "library" });
    }
  });
  let closing = false;
  let savedForClose = false;
  window.on("close", (event) => {
    if (savedForClose || window.webContents.isDestroyed() || !isTrustedRendererUrl(window.webContents.getURL())) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    const contents = window.webContents;
    const requestId = randomUUID();
    const finish = (saved: boolean) => {
      if (savedForClose) return;
      clearTimeout(deadline);
      contents.ipc.removeListener(channels.appReadyToClose, acknowledge);
      savedForClose = true;
      if (!saved) console.warn("Reading session did not acknowledge final save before close.");
      if (!window.isDestroyed()) window.close();
    };
    const acknowledge: Parameters<typeof contents.ipc.on>[1] = (reply, id, saved) => {
      if (reply.senderFrame && reply.senderFrame === contents.mainFrame && isTrustedRendererUrl(reply.senderFrame.url)
        && id === requestId && typeof saved === "boolean") finish(saved);
    };
    const deadline = setTimeout(() => finish(false), 1500);
    contents.ipc.on(channels.appReadyToClose, acknowledge);
    contents.send(channels.appPrepareToClose, requestId);
  });
  window.on("closed", () => {
    if (mainWindow !== window) return;
    externalOpens.detach();
    mainWindow = undefined;
    if (process.platform !== "darwin" || quitWhenMainCloses) app.quit();
  });
  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (targetUrl !== applicationUrl && !targetUrl.startsWith(`${applicationUrl}#`)) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, targetUrl) => {
    if (targetUrl !== applicationUrl && !targetUrl.startsWith(`${applicationUrl}#`)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.once("ready-to-show", () => window.show());
  const externalStartup = startupExternalTargets.length > 0 && !hasCreatedWindow;
  hasCreatedWindow = true;
  void window.loadURL(externalStartup ? `${applicationUrl}#external-startup` : applicationUrl);
}

function getTrustedDevelopmentUrl() {
  if (app.isPackaged || !process.env.ELECTRON_RENDERER_URL) return undefined;
  const url = new URL(process.env.ELECTRON_RENDERER_URL);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("ELECTRON_RENDERER_URL must use a loopback HTTP origin.");
  }
  return url.href;
}

function isAllowedNetworkRequest(targetUrl: string, devUrl: string | undefined) {
  if (!devUrl) return false;
  try {
    const target = new URL(targetUrl);
    const trusted = new URL(devUrl);
    return target.host === trusted.host && ["http:", "https:", "ws:", "wss:"].includes(target.protocol);
  } catch {
    return false;
  }
}

async function startApplication() {
  Menu.setApplicationMenu(null);
  if (process.platform === "win32") app.setAppUserModelId("io.github.xuyouquan856-beep.aetherbound");
  try {
    if (profileError) throw profileError.cause;
    services = createServices(dataRoot);
  } catch (error) {
    console.error("Aetherbound could not open the library", error);
    await offerStartupRecovery(error instanceof RestoreAttemptError ? error.candidatePath : undefined);
    app.quit();
    return;
  }
  const originalRecoveries = await services.library.recoverRecycledOriginals().catch(error => {
    console.error("Could not report original-file recovery", error);
    return [];
  });
  services.textIndexer.recoverPending();
  const rendererRoot = join(__dirname, "../renderer");
  protocol.handle("reader-app", (request) => createBundleResponse(request, rendererRoot, "reader-app"));
  protocol.handle("reader-rendition", (request) => createBundleResponse(request, rendererRoot, "reader-rendition"));
  protocol.handle("reader-resource", (request) => new URL(request.url).hostname === "font"
    ? services!.readerExtras.fontResponse(request) : createPublicationResponse(
    request,
    (bookId, sourceRevision, resource) =>
      services?.library.getPreparedPublicationPath(bookId, sourceRevision, resource) ?? null,
    (bookId, coverId) => services?.library.getCustomCover(bookId, coverId) ?? null,
  ));
  const devUrl = getTrustedDevelopmentUrl();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
    callback({ cancel: !isAllowedNetworkRequest(details.url, devUrl) });
  });
  services.sessions.recoverStaleSessions(60_000);
  if (!app.isPackaged && process.env.READER_E2E === "1" && process.env.READER_E2E_IMPORT_PATH) {
    if (extname(process.env.READER_E2E_IMPORT_PATH).toLowerCase() === ".epub") await services.library.importEpub(process.env.READER_E2E_IMPORT_PATH);
    else await services.library.importTxt(process.env.READER_E2E_IMPORT_PATH);
  }
  services.preparations.start();
  companion = new CompanionWindow(services.settings);
  registerIpc(services, sender => {
    if (mainWindow?.webContents !== sender) return;
    externalOpens.attach(event => {
      if (sender.isDestroyed() || sender.isCrashed() || !isTrustedRendererUrl(sender.getURL())) return false;
      sender.send(channels.appExternalOpen, event);
      return true;
    });
  }, companion);
  services.sync.onProgress(value => {
    const sender = mainWindow?.webContents;
    if (sender && !sender.isDestroyed() && isTrustedRendererUrl(sender.getURL())) sender.send(channels.syncProgress, RemoteProgressSchema.parse(value));
  });
  services.sync.onUpdated(() => {
    const sender = mainWindow?.webContents;
    if (sender && !sender.isDestroyed() && isTrustedRendererUrl(sender.getURL())) sender.send(channels.syncUpdated);
  });
  createWindow();
  services.sync.schedule(3000, "pull");
  void showOriginalRecovery(originalRecoveries).catch(() => undefined);
  // One-time upgrade for libraries prepared before cover thumbnails existed.
  // Runs after the window is up and never blocks startup.
  void backfillCoverThumbnails({
    db: services.db.db,
    dataRoot: services.db.dataRoot,
    createCoverThumbnail: coverThumbnailer,
  })
    .then((created) => {
      // Cover URLs may have moved from /cover to /cover-thumb.
      if (created > 0) services?.library.resetCoverCache();
    })
    .catch(() => undefined);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

async function offerStartupRecovery(candidatePath?: string) {
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "Aetherbound 无法打开书库",
    message: "无法打开书库",
    detail: `可从书库备份恢复到同一数据目录下的新配置。现有数据库和书籍原件仍保留在原处。备份中引用已移动书籍的条目，恢复后可重新关联。\n\n数据目录：${dataRoot}${candidatePath ? `\n\n本次恢复尚未应用，候选备份保留在：\n${candidatePath}\n可从文件选择器重新选取。` : ""}`,
    buttons: ["选择书库备份", "退出"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  const selected = await dialog.showOpenDialog({
    title: "选择 Aetherbound 书库备份",
    filters: [{ name: "Aetherbound 书库备份", extensions: ["db"] }],
    properties: ["openFile"],
  });
  if (selected.canceled || !selected.filePaths[0]) return;
  try {
    const backup = selected.filePaths[0];
    activateRecoveredReaderProfile(baseDataRoot, (directory) => restoreLibraryIntoEmptyProfile(backup, directory));
    app.relaunch();
  } catch (error) {
    console.error("Aetherbound library recovery failed", error);
    dialog.showErrorBox("恢复书库失败", "无法验证备份或写入恢复目录。原书库保留在原处。请检查磁盘空间，或下次启动时选择另一份备份。");
  }
}

// Database migrations run before the window opens. A second launch must not
// contend for the same database or leave another invisible Electron process.
try {
  mkdirSync(baseDataRoot, { recursive: true });
  app.setPath("userData", baseDataRoot);
  dataRoot = resolveActiveReaderProfile(baseDataRoot);
  if (dataRoot !== baseDataRoot) app.setPath("sessionData", dataRoot);
} catch (cause) {
  profileError = { cause };
}
const startupArgs = process.argv.slice(process.defaultApp ? 2 : 1);
const startupExternalTargets = parseExternalOpenArguments(startupArgs);
let hasCreatedWindow = false;
if (!app.requestSingleInstanceLock({ externalOpenArgs: startupArgs })) {
  app.quit();
} else {
  externalOpens.enqueue(startupExternalTargets);
  app.on("second-instance", (_event, commandLine, _workingDirectory, additionalData) => {
    const forwarded = (additionalData as { externalOpenArgs?: unknown } | null)?.externalOpenArgs;
    const args = Array.isArray(forwarded) ? forwarded : commandLine.slice(process.defaultApp ? 2 : 1);
    externalOpens.enqueue(parseExternalOpenArguments(args));
    if ((!mainWindow || mainWindow.isDestroyed()) && services && !shutdownStarted) createWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  void app.whenReady().then(startApplication).catch((error: unknown) => {
    console.error("Aetherbound startup failed", error);
    dialog.showErrorBox("Aetherbound 无法启动", `启动出现错误。请保留数据目录和备份。\n\n数据目录：${dataRoot}`);
    app.quit();
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("will-quit", () => { if (app.isReady()) globalShortcut.unregisterAll(); });

app.on("before-quit", (event) => {
  if (shutdownComplete || !services) return;
  event.preventDefault();
  if (mainWindow && !mainWindow.isDestroyed()) {
    quitWhenMainCloses = true;
    mainWindow.close();
    return;
  }
  if (shutdownStarted) return;
  shutdownStarted = true;
  const activeServices = services;
  void Promise.allSettled([
    externalOpens.stop(), activeServices.preparations.stop(), activeServices.textIndexer.stop(), activeServices.sync.stop(),
  ]).finally(() => {
    activeServices.db.close();
    services = undefined;
    shutdownComplete = true;
    app.quit();
  });
});
