import {
  Books,
  Image,
  BookmarkSimple,
  NotePencil,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { ReaderWorkspace, ReaderPanel } from "./useReaderWorkspace.js";

export function ReaderSidebar({
  tools,
  epub,
  title,
  children,
}: {
  tools: ReaderWorkspace;
  epub?: boolean;
  title: string;
  children: ReactNode;
}) {
  const tabs = [
    { id: "toc", label: "目录", Icon: Books },
    ...(epub ? [{ id: "images", label: "插图", Icon: Image }] : []),
    { id: "bookmarks", label: "书签", Icon: BookmarkSimple },
    { id: "notes", label: "批注", Icon: NotePencil },
    { id: "search", label: "搜索", Icon: MagnifyingGlass },
  ];
  return (
    <aside
      className="reader-sidebar"
      data-open={tools.navigationVisible}
      aria-label="阅读导航"
      aria-hidden={!tools.navigationVisible}
      inert={!tools.navigationVisible}
    >
      <header className="panel-header">
        <div>
          <strong>阅读导航</strong>
          <span title={title}>{title}</span>
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="关闭阅读导航"
          onClick={() => tools.setPanel(null)}
        >
          <X size={18} />
        </button>
      </header>
      <nav
        className="reader-navigation-tabs"
        role="tablist"
        aria-label="阅读导航页签"
      >
        {tabs.map(({ id, label, Icon }, index) => (
          <button
            type="button"
            key={id}
            role="tab"
            aria-selected={tools.panel === id}
            tabIndex={tools.panel === id ? 0 : -1}
            onClick={() => tools.setPanel(id as ReaderPanel)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                      tabs.length;
              tools.setPanel(tabs[next].id as ReaderPanel);
              (
                event.currentTarget.parentElement?.children[
                  next
                ] as HTMLButtonElement
              )?.focus();
            }}
          >
            <Icon size={17} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="reader-sidebar-content">{children}</div>
    </aside>
  );
}
