// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileImportSummary } from "../../src/renderer/src/features/library/FileImportSummary.js";
import { FolderImportSummary } from "../../src/renderer/src/features/library/FolderImportSummary.js";
import { AppShell } from "../../src/renderer/src/features/shell/AppShell.js";
import type { LibraryImportBatchResult, TxtBookSummary } from "../../src/shared/contracts.js";

afterEach(cleanup);

const book: TxtBookSummary = {
  id: "book-1", title: "星海", author: null, format: "txt", coverUrl: null,
  availabilityStatus: "available", progress: 0, addedAt: "2026-11-16T00:00:00Z",
  updatedAt: "2026-11-16T00:00:00Z", lastReadAt: null,
};
const fileResult: LibraryImportBatchResult = { status: "completed", items: [
  { status: "imported", fileName: "star-sea.txt", book },
  { status: "duplicate", fileName: "star-sea-copy.txt", book },
  { status: "failed", fileName: "encoding.txt", errorCode: "TXT_ENCODING_UNCERTAIN", message: "请检查编码。" },
] };

describe("library import notices", () => {
  it("keeps both notices outside the scrollable page during library navigation", () => {
    function shell(page: ComponentProps<typeof AppShell>["page"]) {
      return <AppShell page={page} books={[]} busy={false} onNavigate={() => {}}
        onImportFiles={() => {}} onImportFolder={() => {}} onImportOrganizedFolder={() => {}}
        importNotices={<>
          <FileImportSummary active={false} progress={null} result={fileResult} onDismiss={() => {}} />
          <FolderImportSummary active progress={{ processed: 2, total: 5, fileName: "current.txt" }}
            result={null} onDismiss={() => {}} />
        </>}><div>当前页面</div></AppShell>;
    }
    const { rerender } = render(shell("books"));
    const fileStatus = screen.getByRole("status", { name: "书籍文件导入结果" });
    const folderStatus = screen.getByRole("status", { name: "文件夹导入进度" });
    expect(fileStatus).toHaveTextContent("新加入 1 · 已有 1 · 失败 1");
    expect(folderStatus).toHaveTextContent("正在导入 2 / 5");
    expect(screen.getByRole("main")).not.toContainElement(fileStatus);
    expect(screen.getByRole("main")).not.toContainElement(folderStatus);
    for (const page of ["settings", "home", "collections", "books"] as const) {
      rerender(shell(page));
      expect(screen.getByRole("status", { name: "书籍文件导入结果" })).toBe(fileStatus);
      expect(screen.getByRole("status", { name: "文件夹导入进度" })).toBe(folderStatus);
    }
  });

  it("keeps TXT recovery available while failure details are collapsed", () => {
    const onChooseEncoding = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(<FileImportSummary active={false} progress={null} result={fileResult}
      onChooseEncoding={onChooseEncoding} onDismiss={onDismiss} />);
    const details = screen.getByText("查看失败详情").closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(within(details!).getByText(/encoding\.txt/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "选择 TXT 编码" }));
    expect(onChooseEncoding).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "关闭导入结果" }));
    expect(onDismiss).toHaveBeenCalledOnce();
    rerender(<FileImportSummary active progress={{ processed: 1, total: 2, fileName: "next.txt" }}
      result={fileResult} onChooseEncoding={onChooseEncoding} onDismiss={onDismiss} />);
    expect(screen.getByRole("status", { name: "书籍文件导入进度" })).toHaveTextContent("正在导入 1 / 2");
    expect(screen.queryByRole("button", { name: "选择 TXT 编码" })).not.toBeInTheDocument();
    rerender(<FileImportSummary active={false} progress={null} result={{ status: "cancelled" }}
      onChooseEncoding={onChooseEncoding} onDismiss={onDismiss} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps folder failure details and the batch counts available", () => {
    render(<FolderImportSummary active={false} progress={null}
      result={{ status: "failed", folderName: "旧书", items: fileResult.items, ignoredEntries: 2 }}
      onDismiss={() => {}} />);
    expect(screen.getByRole("status", { name: "文件夹导入结果" }))
      .toHaveTextContent("新加入 1 · 已有 1 · 忽略 2 · 失败 1");
    const disclosure = screen.getByText("查看失败详情");
    fireEvent.click(disclosure);
    expect(disclosure.closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/请检查编码。/)).toBeVisible();
  });
});
