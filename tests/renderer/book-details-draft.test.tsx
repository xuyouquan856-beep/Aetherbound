// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BookDetailsDialog } from "../../src/renderer/src/features/library/BookDetailsDialog.js";
import type { BookSummary } from "../../src/shared/contracts.js";

it("preserves an edited title when an earlier save refreshes a reopened dialog", async () => {
  const book: BookSummary = {
    id: "book", title: "原书名", author: null, format: "txt", availabilityStatus: "available",
    progress: 0, addedAt: "now", updatedAt: "now", lastReadAt: null, coverUrl: null,
  };
  const props = { collections: [], onClose: vi.fn(), onOpen: vi.fn() };
  let complete!: (result: BookSummary) => void;
  const onUpdateMetadata = vi.fn(() => new Promise<BookSummary>(resolve => { complete = resolve; }));
  const first = render(<BookDetailsDialog {...props} book={book} onUpdateMetadata={onUpdateMetadata} />);
  fireEvent.change(screen.getByLabelText("编辑书名"), { target: { value: "第一次修改" } });
  fireEvent.click(screen.getByRole("button", { name: "保存信息" }));
  first.unmount();
  const second = render(<BookDetailsDialog {...props} book={book} onUpdateMetadata={onUpdateMetadata} />);
  fireEvent.change(screen.getByLabelText("编辑书名"), { target: { value: "未保存的新草稿" } });
  const updated = { ...book, title: "第一次修改", author: "新同步的作者" };
  await act(async () => { complete(updated); });
  second.rerender(<BookDetailsDialog {...props} book={updated} onUpdateMetadata={onUpdateMetadata} />);
  expect(screen.getByLabelText("编辑书名")).toHaveValue("未保存的新草稿");
  expect(screen.getByLabelText("编辑作者")).toHaveValue("新同步的作者");
});
