// foliate-js intentionally has no TypeScript declarations for browser subpaths.
// @ts-expect-error pinned browser module
import { View } from "foliate-js/view.js";
// @ts-expect-error pinned browser module
import { Overlayer } from "foliate-js/overlayer.js";
import type { EpubReadingLocationV1, ReadingAppearance } from "../../../shared/contracts.js";
import { RecordPalette, type ReadingRecordColor } from "../../../shared/reading-records.js";
import {
  EPUB_RUNNER_VERSION, EpubRunnerIdentitySchema, parseEpubRunnerCommand,
  type EpubRunnerEventPayload,
} from "./protocol.js";
import {
  LayoutTransactionCoordinator,
  restoreCapturedPosition,
} from "./layout-transaction.js";
import {
  paginatorLayoutAttributes,
  publicationAppearanceCss,
  publicationPalette,
} from "./appearance.js";
import { NavigationHistory } from "./navigation-history.js";
import { initialLastLocation, navigateToCfi, restoreEpubPosition } from "./restoration.js";
import { PublicationReadyTimeout, waitForPublicationReady } from "./readiness.js";
import { createWheelPagination } from "../renditions/wheel-pagination.js";
import { FootnoteDialog } from "./footnote-dialog.js";
import { appearanceChangesGeometry } from "../../../shared/reading-appearance-change.js";
import { quoteFromRange } from "./quote-range.js";
import {
  isReaderEditingTarget,
  keyBindingFromEvent,
} from "../features/reader/reader-shortcuts.js";

const params = new URLSearchParams(location.search);
const identity = EpubRunnerIdentitySchema.parse({
  version: EPUB_RUNNER_VERSION,
  bookId: params.get("bookId"),
  sourceRevision: params.get("sourceRevision"),
  nonce: params.get("nonce"),
});
const hostOrigin = params.get("hostOrigin") ?? "";

function trustedHostOrigin(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === "reader-app:" && url.hostname === "bundle")
      || (["http:", "https:"].includes(url.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  } catch { return false; }
}
if (!trustedHostOrigin(hostOrigin)) throw new Error("Untrusted EPUB host origin");
if ((window as Window & { readerApi?: unknown }).readerApi) throw new Error("Preload API exposed in EPUB runner");

let view: any = null;
let opening: AbortController | null = null;
let activeAppearance: ReadingAppearance | null = null;
const footnoteDialog = new FootnoteDialog(() => emit({ event: "user-input" }));
let wheelFlow: ReadingAppearance["epubFlow"] = "paginated";
const wheelPagination = createWheelPagination();

function forwardWheel(event: WheelEvent) {
  emit({ event: "user-input" });
  if (wheelFlow !== "paginated" || restoring || layoutChanging || !currentLocation
    || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as Element | null;
  if (target?.ownerDocument.defaultView?.getSelection()?.toString()) return;
  for (let node = target; node && node !== node.ownerDocument.body; node = node.parentElement) {
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style && /auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return;
  }
  event.preventDefault();
  const direction = wheelPagination(event);
  if (direction) void enqueueNavigation(target => direction > 0 ? advancePage(target) : target.prev()).catch(() => undefined);
}
let resourceFraction = 0;
let resourceIndex = 0;
let publicSpine: Array<{ index: number; href: string; linear: boolean }> = [];
let restoring = false;
let layoutChanging = false;
let pendingLocation: EpubReadingLocationV1 | null = null;
let currentLocation: EpubReadingLocationV1 | null = null;
let currentCfi: string | null = null;
let layoutCoordinator: LayoutTransactionCoordinator<
  ReadingAppearance,
  string,
  EpubReadingLocationV1
> | null = null;
let navigationQueue = Promise.resolve();
let shellListening = false;
let searchGeneration = 0;
let marks: Array<{ id: string; location: EpubReadingLocationV1; endLocation?: EpubReadingLocationV1; color: ReadingRecordColor }> = [];
const marksByCfi = new Map<string, (typeof marks)[number]>();
const publicationDocuments = new Map<Document, AbortController>();
const linkHistory = new NavigationHistory<string>(50);

function emit(event: EpubRunnerEventPayload) {
  window.parent.postMessage({ channel: "reader-epub-event", ...identity, ...event }, hostOrigin);
}

function emitHistoryState() {
  emit({ event: "history-state", ...linkHistory.state });
}

function forwardKeystroke(event: KeyboardEvent) {
  emit({ event: "user-input" });
  if (footnoteDialog.open) { if (event.code === "Escape") footnoteDialog.close(); return; }
  if (isReaderEditingTarget(event.target)) return;
  if (event.code === "Escape" && !event.repeat && !event.isComposing) {
    emit({
      event: "keystroke",
      binding: {
        code: "Escape",
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        meta: event.metaKey,
      },
    });
    return;
  }
  const binding = keyBindingFromEvent(event);
  if (binding) emit({ event: "keystroke", binding });
}

function startKeystrokeForwarding() {
  if (!shellListening) {
    window.addEventListener("keydown", forwardKeystroke);
    window.addEventListener("wheel", forwardWheel, { passive: false });
    shellListening = true;
  }
}

function stopKeystrokeForwarding() {
  if (shellListening) {
    window.removeEventListener("keydown", forwardKeystroke);
    window.removeEventListener("wheel", forwardWheel);
    shellListening = false;
  }
  for (const listeners of publicationDocuments.values()) listeners.abort();
  publicationDocuments.clear();
}

function prunePublicationDocuments(live: Array<{ doc: Document | null }>) {
  const retained = new Set(live.map(item => item.doc));
  for (const [doc, listeners] of publicationDocuments) {
    if (retained.has(doc)) continue;
    listeners.abort();
    publicationDocuments.delete(doc);
  }
}

startKeystrokeForwarding();

function safeMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[A-Z]:\\[^\s]+/gi, "[path]").slice(0, 240);
}

function locationFromCfi(cfi: string, index: number, exact = ""): EpubReadingLocationV1 {
  const section = view?.book?.sections?.[index];
  return {
    locatorVersion: 1, sourceRevision: identity.sourceRevision, format: "epub",
    primary: { kind: "epub", spineIndex: index, spineHref: publicSpine[index]?.href ?? section?.id ?? section?.href ?? `spine-${index}`, engineLocator: { kind: "epub-cfi", value: cfi } },
    progression: { resource: index === resourceIndex ? resourceFraction : 0 },
    text: { exact: exact.slice(0, 256), prefix: "", suffix: "" },
  };
}

function selectedRange(doc: Document, index: number) {
  const selection = doc.defaultView?.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) { emit({ event: "selection", selection: null }); return; }
  const range = selection.getRangeAt(0);
  const text = selection.toString().trim().slice(0, 100_000);
  if (!text || !doc.body.contains(range.commonAncestorContainer)) return;
  const cfi = view.getCFI(index, range);
  const rectangle = range.getBoundingClientRect();
  const innerFrame = doc.defaultView?.frameElement?.getBoundingClientRect();
  emit({ event: "selection", selection: {
    text, location: { ...locationFromCfi(cfi, index), text: quoteFromRange(range) },
    rect: { x: rectangle.x + (innerFrame?.left ?? 0), y: rectangle.y + (innerFrame?.top ?? 0), width: rectangle.width, height: rectangle.height },
  } });
}

async function searchBook(query: string, requestId: number) {
  const generation = ++searchGeneration;
  const targetView = view;
  const results: Array<{ id: string; text: string; location: EpubReadingLocationV1 }> = [];
  for await (const item of targetView.search({ query })) {
    if (generation !== searchGeneration || targetView !== view) return;
    const hits = item?.subitems ?? (item?.cfi ? [item] : []);
    for (const hit of hits) {
      if (results.length >= 2000) break;
      const resolved = targetView.resolveNavigation(hit.cfi);
      const index = resolved?.index ?? 0;
      const excerpt = hit.excerpt;
      results.push({ id: `epub:${results.length}:${hit.cfi}`.slice(0, 128),
        text: `${excerpt?.pre ?? ""}${excerpt?.match ?? ""}${excerpt?.post ?? ""}`.slice(0, 512),
        location: locationFromCfi(hit.cfi, index, excerpt?.match ?? "") });
    }
    if (results.length >= 2000) break;
  }
  if (generation === searchGeneration && targetView === view) emit({ event: "search-results", requestId, results });
}

async function setMarks(next: typeof marks) {
  if (!view) return;
  for (const cfi of marksByCfi.keys()) await view.deleteAnnotation({ value: cfi });
  marks = next;
  marksByCfi.clear();
  for (const mark of marks) {
    const cfi = mark.location.primary.engineLocator.value;
    marksByCfi.set(cfi, mark);
    await view.addAnnotation({ value: cfi });
  }
}

async function waitForStablePaint() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function applyLayoutValues(appearance: ReadingAppearance) {
  activeAppearance = appearance;
  wheelFlow = appearance.epubFlow;
  const palette = publicationPalette(appearance);
  document.documentElement.style.colorScheme = palette.colorScheme;
  document.documentElement.style.backgroundColor = palette.background;
  for (const [name, value] of Object.entries(paginatorLayoutAttributes(appearance))) {
    if (view?.renderer?.getAttribute(name) !== value) view?.renderer?.setAttribute(name, value);
  }
  view?.renderer?.setStyles?.(publicationAppearanceCss(appearance));
  document.documentElement.dataset.theme = appearance.theme;
  document.documentElement.dataset.flow = appearance.epubFlow;
}

async function restore(locationValue: EpubReadingLocationV1 | null) {
  if (!locationValue || !view) return;
  const section = publicSpine.find(item => item.href === locationValue.primary.spineHref);
  await restoreEpubPosition(view, locationValue, section?.index);
}

function createLayoutCoordinator() {
  return new LayoutTransactionCoordinator<ReadingAppearance, string, EpubReadingLocationV1>({
    capture: () => ({ anchor: currentCfi, fallback: currentLocation }),
    apply: applyLayoutValues,
    waitForStable: waitForStablePaint,
    restore: (position) => restoreCapturedPosition(position, {
      goToAnchor: async (anchor) => {
        if (!view) throw new Error("EPUB rendition is unavailable");
        if (!await navigateToCfi(view, anchor)) throw new Error("Could not restore the EPUB location");
      },
      restoreFallback: restore,
    }),
    readLocation: () => pendingLocation ?? currentLocation,
    onActiveChange: (active) => {
      layoutChanging = active;
      document.documentElement.dataset.layoutState = active ? "changing" : "stable";
      if (active) pendingLocation = null;
      else pendingLocation = null;
    },
    onStarted: (transactionId) => {
      document.documentElement.dataset.layoutTransaction = String(transactionId);
      emit({ event: "layout-started", transactionId });
    },
    onSettled: (transactionId, locationValue) => {
      currentLocation = locationValue;
      document.documentElement.dataset.layoutState = "stable";
      document.documentElement.dataset.layoutTransaction = String(transactionId);
      emit({ event: "layout-settled", transactionId, location: locationValue, tocHref: currentTocHref() });
    },
  });
}

async function navigateToHref(href: string) {
  if (!view) return;
  const [path, encodedFragment] = href.split("#", 2);
  const matched = publicSpine.find(item => item.href === path)
    ?? publicSpine.find(item => view.book.sections[item.index]?.id === path);
  if (!matched) return !!await view.goTo(href);
  let fragment = encodedFragment;
  try { if (encodedFragment) fragment = decodeURIComponent(encodedFragment); } catch { /* Already decoded by the engine. */ }
  await view.renderer.goTo({
    index: matched.index,
    anchor: fragment ? (doc: Document) => doc.getElementById(fragment) ?? doc.getElementsByName(fragment)[0] ?? 0 : 0,
  });
  return view.lastLocation?.section?.current === matched.index;
}

async function navigateWithHistory(href: string, fallback?: EpubReadingLocationV1) {
  if (!view) return;
  const from = currentCfi;
  const resolved = href.startsWith("epubcfi(") ? await navigateToCfi(view, href) : await navigateToHref(href);
  if (!resolved) {
    if (!fallback) return;
    await restore(fallback);
  }
  await waitForStablePaint();
  const to = currentCfi ?? href;
  if (from) linkHistory.visit(from, to);
  emitHistoryState();
}

async function followInternalLink(event: CustomEvent<{ href: string }>) {
  event.preventDefault();
  await navigateWithHistory(event.detail.href);
}

async function moveThroughLinkHistory(direction: "back" | "forward") {
  if (!view) return;
  const target = direction === "back" ? linkHistory.back() : linkHistory.forward();
  if (!target) return;
  const resolved = target.startsWith("epubcfi(") ? await navigateToCfi(view, target) : await navigateToHref(target);
  if (!resolved) {
    if (direction === "back") linkHistory.forward();
    else linkHistory.back();
  }
  emitHistoryState();
}

async function open(bytes: ArrayBuffer, appearance: ReadingAppearance, restoreLocation: EpubReadingLocationV1 | null, spine: Array<{ index: number; href: string; linear: boolean }>) {
  opening?.abort();
  footnoteDialog.close();
  const controller = new AbortController();
  opening = controller;
  delete document.documentElement.dataset.ready;
  searchGeneration++;
  marks = [];
  marksByCfi.clear();
  layoutCoordinator?.dispose();
  layoutCoordinator = null;
  stopKeystrokeForwarding();
  view?.close?.();
  view?.remove?.();
  view = new View();
  const openedView = view;
  navigationQueue = Promise.resolve();
  startKeystrokeForwarding();
  restoring = true;
  layoutChanging = false;
  pendingLocation = null;
  currentLocation = null;
  currentCfi = null;
  linkHistory.clear();
  publicSpine = spine;
  document.body.append(view);
  view.addEventListener("link", (event: CustomEvent<{ href: string }>) => {
    event.preventDefault();
    if (activeAppearance && footnoteDialog.handle(view.book, event, activeAppearance,
      href => { void enqueueNavigation(() => navigateWithHistory(href)); },
      () => { void followInternalLink(event); })) return;
    void followInternalLink(event);
  });
  view.addEventListener("external-link", (event: CustomEvent<{ href: string }>) => {
    event.preventDefault();
  });
  await view.open(new File([bytes], "book.epub", { type: "application/epub+zip" }));
  if (controller.signal.aborted || openedView !== view) return;
  emit({ event: "phase", phase: "publication-opened" });
  view.addEventListener("draw-annotation", (event: CustomEvent<{ draw: (kind: unknown, options: unknown) => void; annotation: { value: string } }>) => {
    const mark = marksByCfi.get(event.detail.annotation.value);
    if (mark) event.detail.draw(Overlayer.highlight, { color: RecordPalette[mark.color].hex });
  });
  view.addEventListener("show-annotation", (event: CustomEvent<{ value: string }>) => {
    const mark = marksByCfi.get(event.detail.value);
    if (mark) emit({ event: "mark-click", id: mark.id });
  });
  view.addEventListener("create-overlay", () => {
    queueMicrotask(() => {
      for (const mark of marks) void view?.addAnnotation({ value: mark.location.primary.engineLocator.value });
    });
  });
  view.addEventListener("load", (event: CustomEvent<{ doc: Document; index: number }>) => {
    const { doc, index } = event.detail;
    if (publicationDocuments.has(doc)) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    publicationDocuments.set(doc, controller);
    doc.addEventListener("keydown", forwardKeystroke, options);
    doc.addEventListener("pointerdown", () => emit({ event: "user-input" }), options);
    doc.addEventListener("wheel", forwardWheel, { ...options, passive: false });
    doc.addEventListener("pointerup", () => selectedRange(doc, index), options);
    doc.addEventListener("keyup", () => selectedRange(doc, index), options);
    let pointerStart: { x: number; y: number } | null = null;
    doc.addEventListener("pointerdown", (pointer) => { pointerStart = { x: pointer.clientX, y: pointer.clientY }; }, options);
    doc.addEventListener("click", (click) => {
      if (!pointerStart || Math.hypot(click.clientX - pointerStart.x, click.clientY - pointerStart.y) > 6) return;
      if (doc.defaultView?.getSelection()?.toString().trim()) return;
      if ((click.target as Element)?.closest?.("a[href], button")) return;
      emit({ event: "content-click" });
    }, options);
  });
  view.renderer.addEventListener("relocate", (event: CustomEvent<{ index: number; fraction?: number }>) => {
    if (openedView !== view) return;
    resourceIndex = event.detail.index;
    resourceFraction = Math.min(1, Math.max(0, event.detail.fraction ?? 0));
    prunePublicationDocuments(openedView.renderer.getContents());
    // Foliate updates lastLocation synchronously before the renderer's next listener.
    const detail: { cfi?: string; fraction?: number; range?: Range } | null = openedView.lastLocation;
    if (!detail?.cfi) return;
    currentCfi = detail.cfi;
    const index = resourceIndex;
    const spine = view.book.sections[index];
    const locationValue: EpubReadingLocationV1 = {
      locatorVersion: 1,
      sourceRevision: identity.sourceRevision,
      format: "epub",
      primary: { kind: "epub", spineIndex: index, spineHref: publicSpine[index]?.href ?? spine?.id ?? spine?.href ?? `spine-${index}`, engineLocator: { kind: "epub-cfi", value: detail.cfi } },
      progression: { resource: resourceFraction, total: Number.isFinite(detail.fraction) ? Math.min(1, Math.max(0, detail.fraction!)) : undefined },
      text: quoteFromRange(detail.range),
    };
    currentLocation = locationValue;
    if (restoring || layoutChanging) pendingLocation = locationValue;
    else emit({ event: "relocated", location: locationValue, tocHref: currentTocHref() });
    document.documentElement.dataset.spineIndex = String(index);
    document.documentElement.dataset.cfi = detail.cfi;
  });
  layoutCoordinator = createLayoutCoordinator();
  await applyLayoutValues(appearance);
  if (controller.signal.aborted || openedView !== view) return;
  // A loaded cross-origin iframe can still have a zero-sized initial viewport.
  // Foliate must receive a real page size before calculating its initial anchor.
  await waitForPublicationReady(() => {
    const { width, height } = openedView.getBoundingClientRect();
    return width > 0 && height > 0;
  }, controller.signal);
  const lastLocation = initialLastLocation(restoreLocation, identity.sourceRevision);
  let restoredExactly = false;
  if (lastLocation) restoredExactly = await navigateToCfi(view, lastLocation);
  if (controller.signal.aborted || openedView !== view) return;
  if (!restoredExactly) {
    if (!view.lastLocation) await view.init({ showTextStart: !restoreLocation });
    if (controller.signal.aborted || openedView !== view) return;
    await restore(restoreLocation);
  }
  await waitForPublicationReady(() => Boolean(
    openedView === view && currentLocation
    && openedView.renderer.getContents().some((entry: { doc?: Document }) => entry.doc?.documentElement),
  ), controller.signal);
  emit({ event: "phase", phase: "restore-complete" });
  restoring = false;
  document.documentElement.dataset.ready = "true";
  document.documentElement.dataset.layoutState = "stable";
  document.documentElement.dataset.layoutTransaction = "0";
  emit({ event: "ready" });
  emitHistoryState();
  if (pendingLocation) emit({ event: "relocated", location: pendingLocation, tocHref: currentTocHref() });
  pendingLocation = null;
}

function currentTocHref() {
  const href = view?.lastLocation?.tocItem?.href;
  if (typeof href !== "string" || href.length > 2048) return undefined;
  const [path, fragment] = href.split("#", 2);
  const section = publicSpine.find(item => view?.book.sections[item.index]?.id === path);
  return section ? section.href + (fragment ? `#${fragment}` : "") : href;
}

async function advancePage(target: View, distance?: number) {
  const renderer = target.renderer;
  const previous = currentLocation;
  const atEnd = typeof renderer.atEnd === "boolean"
    ? renderer.atEnd && (!renderer.scrolled || renderer.viewSize - renderer.end <= 2)
    : renderer.index === target.book.sections.length - 1;
  await target.next(distance);
  if (atEnd && previous && previous === currentLocation && target === view && !restoring && !layoutChanging) {
    currentLocation = { ...previous, endReached: true, progression: { ...previous.progression, total: 1 } };
    emit({ event: "relocated", location: currentLocation, tocHref: currentTocHref() });
  }
}

function enqueueNavigation(navigate: (target: View) => Promise<unknown>) {
  const targetView = view;
  const queued = navigationQueue.then(async () => {
    if (!targetView || targetView !== view) return;
    await navigate(targetView);
  });
  navigationQueue = queued.catch(() => undefined);
  return queued;
}

window.addEventListener("message", async (event) => {
  if (event.origin !== hostOrigin || event.source !== window.parent) return;
  const command = parseEpubRunnerCommand(event.data, identity);
  if (!command) return;
  try {
    if (command.command === "reducedMotion") document.documentElement.toggleAttribute("data-reduced-motion", command.enabled);
    else if (command.command === "open") await open(command.bytes, command.appearance, command.restoreLocation, command.spine);
    else if (command.command === "navigate") {
      await enqueueNavigation(() => command.remember ? navigateWithHistory(command.href) : navigateToHref(command.href));
    }
    else if (command.command === "seek") await enqueueNavigation(target => target.goTo({ fraction: command.fraction }));
    else if (command.command === "next") await enqueueNavigation(advancePage);
    else if (command.command === "scrollPixels") {
      if (wheelFlow === "scrolled" && !restoring && !layoutChanging && !footnoteDialog.open) await enqueueNavigation(target => advancePage(target, command.pixels));
    }
    else if (command.command === "previous") await enqueueNavigation(target => target.prev());
    else if (command.command === "applyLayout") {
      if (activeAppearance && !layoutChanging && !appearanceChangesGeometry(activeAppearance, command.appearance)) {
        const paint = () => applyLayoutValues(command.appearance);
        if (activeAppearance.theme !== command.appearance.theme && document.startViewTransition
            && !document.documentElement.hasAttribute("data-reduced-motion") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          const transition = document.startViewTransition(paint);
          void transition.finished.catch(() => undefined);
          await transition.updateCallbackDone;
        } else await paint();
        if (currentLocation) emit({ event: "layout-settled", transactionId: command.transactionId, location: currentLocation });
      } else await layoutCoordinator?.request({ transactionId: command.transactionId, layout: command.appearance });
    }
    else if (command.command === "historyBack") await moveThroughLinkHistory("back");
    else if (command.command === "historyForward") await moveThroughLinkHistory("forward");
    else if (command.command === "navigateLocation") {
      await enqueueNavigation(() => command.location.sourceRevision === identity.sourceRevision
        ? navigateWithHistory(command.location.primary.engineLocator.value, command.location)
        : restore(command.location));
    }
    else if (command.command === "clearSelection") {
      view?.deselect();
      emit({ event: "selection", selection: null });
    }
    else if (command.command === "search") await searchBook(command.query, command.requestId);
    else if (command.command === "setMarks") await setMarks(command.marks);
    else if (command.command === "dispose") {
      footnoteDialog.close();
      opening?.abort();
      searchGeneration++;
      marks = [];
      marksByCfi.clear();
      layoutCoordinator?.dispose();
      layoutCoordinator = null;
      stopKeystrokeForwarding();
      view?.close?.();
      view?.remove?.();
      view = null;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    emit({ event: "error", code: error instanceof PublicationReadyTimeout ? "READ_TIMEOUT" : "INVALID_PACKAGE", message: safeMessage(error) });
  }
});
