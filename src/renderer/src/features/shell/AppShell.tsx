import { usePageTransition } from "./usePageTransition.js";
import { HomeImportContext } from "./HomeImportContext.js";
import { useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import type { BookSummary, ReaderShortcutProfileV1, ReadingAppearance } from "../../../../shared/contracts.js";
import { CommandBar } from "./CommandBar.js";
import { Sidebar } from "./Sidebar.js";
import { LivingSky } from "../library/LivingSky.js";
import { LibrarySettings } from "./LibrarySettings.js";
import "../library/import-notices.css";

export type AppPage = "home" | "books" | "collections" | "uncategorized" | "scan" | "settings" | "search" | "statistics";

type AppShellProps = {
  page: AppPage;
  viewKey?: string;
  scrollFrozen?: boolean;
  reducedMotion?: boolean;
  companionSettings?: ReactNode;
  onReducedMotionChange?(next: boolean): void;
  books: BookSummary[];
  settingsSubpage?: "quotes" | "reading" | null;
  onSettingsSubpageChange?(subpage: "quotes" | "reading" | null): void;
  appearance?: ReadingAppearance;
  onAppearanceChange?(next: ReadingAppearance): void;
  shortcuts?: ReaderShortcutProfileV1;
  onShortcutsChange?(next: ReaderShortcutProfileV1): void;
  search?: {
    query: string;
    placeholder: string;
    label: string;
    onChange(value: string): void;
  };
  busy: boolean;
  onOpenCommands?(): void;
  onNavigate(next: AppPage): void;
  onImportFiles(): void;
  onImportFolder(): void;
  onImportOrganizedFolder(): void;
  onChooseEncoding?(): void;
  importNotices?: ReactNode;
  children: ReactNode;
};

export function AppShell({
  page,
  books,
  settingsSubpage = null,
  onSettingsSubpageChange,
  appearance,
  onAppearanceChange,
  shortcuts,
  onShortcutsChange,
  viewKey = page,
  scrollFrozen = false,
  reducedMotion = false,
  companionSettings,
  onReducedMotionChange,
  search,
  busy,
  onOpenCommands,
  onNavigate,
  onImportFiles,
  onImportFolder,
  onImportOrganizedFolder,
  onChooseEncoding,
  importNotices,
  children,
}: AppShellProps) {
  const pageRef = useRef<HTMLElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("aetherbound.library.collapsed") === "on"; } catch { return false; }
  });
  const [motionEnabled, setMotionEnabled] = useState(() => {
    try {
      const stored = window.localStorage.getItem("aetherbound.library.motion");
      if (stored === "on") return true;
      if (stored === "off") return false;
    } catch { /* localStorage can be unavailable in embedded/test contexts */ }
    return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  });

  useLayoutEffect(() => {
    if (!scrollFrozen && pageRef.current) {
      pageRef.current.scrollTop = scrollPositions.current.get(viewKey) ?? 0;
    }
  }, [viewKey, scrollFrozen]);

  usePageTransition(pageRef, viewKey, scrollFrozen, reducedMotion);

  function rememberScroll(event: UIEvent<HTMLElement>) {
    if (scrollFrozen) return;
    scrollPositions.current.set(viewKey, event.currentTarget.scrollTop);
  }

  function changeSettingsSubpage(next: typeof settingsSubpage) {
    const workspace = pageRef.current;
    if (workspace && !scrollFrozen) scrollPositions.current.set(viewKey, workspace.scrollTop);
    onSettingsSubpageChange?.(next);
  }

  const toolbar = (<CommandBar
          search={search}
          busy={busy}
          onOpenCommands={onOpenCommands}
          onImportFiles={onImportFiles}
          onImportFolder={onImportFolder}
          onImportOrganizedFolder={onImportOrganizedFolder}
          onChooseEncoding={onChooseEncoding}
        />);
  return (
    <HomeImportContext.Provider value={toolbar}>
    <div className={`app-shell app-shell--${page}`} data-page={page} data-collapsed={collapsed} data-motion={motionEnabled && !scrollFrozen && !reducedMotion ? "on" : "off"}>
      <Sidebar
        page={page}
        onNavigate={onNavigate}
      />
      <div className="app-shell__workspace">
        <LivingSky active={motionEnabled && !scrollFrozen && !reducedMotion} />
        {page !== "home" && toolbar}
        <main className="app-shell__page" ref={pageRef} onScroll={rememberScroll}>{page === "settings" ? <LibrarySettings
          books={books}
          motion={motionEnabled}
          reducedMotion={reducedMotion}
          companionSettings={companionSettings}
          onReducedMotionChange={onReducedMotionChange}
          collapsed={collapsed}
          subpage={settingsSubpage}
          onSubpageChange={changeSettingsSubpage}
          appearance={appearance}
          onAppearanceChange={onAppearanceChange}
          shortcuts={shortcuts}
          onShortcutsChange={onShortcutsChange}
          onMotion={() => {
            const next = !motionEnabled;
            setMotionEnabled(next);
            try { localStorage.setItem("aetherbound.library.motion", next ? "on" : "off"); } catch { /* best effort */ }
          }}
          onCollapsed={() => {
            const next = !collapsed;
            setCollapsed(next);
            try { localStorage.setItem("aetherbound.library.collapsed", next ? "on" : "off"); } catch { /* best effort */ }
          }}
        >{children}</LibrarySettings> : children}</main>
      </div>
      {importNotices && <div className="library-import-notices" inert={scrollFrozen || undefined}>{importNotices}</div>}
    </div>
    </HomeImportContext.Provider>
  );
}
