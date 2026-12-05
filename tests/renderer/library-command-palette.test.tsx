// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookSummary } from "../../src/shared/contracts.js";
import LibraryCommandPalette from "../../src/renderer/src/features/shell/LibraryCommandPalette.js";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  HTMLElement.prototype.scrollIntoView = () => undefined;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function book(id: string, title: string): BookSummary {
  return { id, title, author: "作者", format: "txt", availabilityStatus: "available", progress: 0,
    lastReadAt: null, addedAt: "2026-11-15", updatedAt: "2026-11-15", coverUrl: null };
}

it("ranks an exact title before applying the shelf result limit", async () => {
  const recent = Array.from({ length: 12 }, (_, index) => book(String(index), `The Long Night ${index}`));
  const exact = book("old", "Long Night");
  render(<LibraryCommandPalette books={[...recent, exact]} commands={[]} onOpenBook={vi.fn()} onClose={vi.fn()} />);

  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Long Night" } });

  expect(screen.getAllByRole("option")).toHaveLength(12);
  expect(screen.getAllByRole("option")[0]).toHaveTextContent(/^Long Night作者/);
  await waitFor(() => expect(screen.getByRole("option", { name: /^Long Night\s*作者/ })).toHaveAttribute("aria-selected", "true"));
});

it("opens an exact book title before an overlapping command keyword", async () => {
  const exact = book("notes", "笔记");
  const openBook = vi.fn();
  const openQuotes = vi.fn();
  render(<LibraryCommandPalette books={[exact]} commands={[{ id: "quotes", label: "语句库", keywords: "摘录 笔记", run: openQuotes }]} onOpenBook={openBook} onClose={vi.fn()} />);
  const input = screen.getByRole("combobox");

  fireEvent.change(input, { target: { value: exact.title } });
  await waitFor(() => expect(screen.getByRole("option", { name: /^笔记\s*作者/ })).toHaveAttribute("aria-selected", "true"));
  fireEvent.keyDown(input, { key: "Enter" });

  expect(openBook).toHaveBeenCalledWith(exact);
  expect(openQuotes).not.toHaveBeenCalled();
});
