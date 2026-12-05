// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ObsidianExport } from "../../src/renderer/src/features/quotes/ObsidianExport.js";

afterEach(() => {
  cleanup();
  localStorage.removeItem("aetherbound.obsidian.destination");
});

it("confirms the initial destination and only sends on explicit user actions", async () => {
  const send = vi.fn(async () => undefined);
  const firstId = "216b9027-2b9e-4b0d-b416-977c5e7cd813";
  const secondId = "216b9027-2b9e-4b0d-b416-977c5e7cd814";
  const view = render(<ObsidianExport recordId={firstId} send={send} />);
  fireEvent.click(screen.getByRole("button", { name: "发送到 Obsidian" }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("资料库名称或 ID"), { target: { value: "阅读笔记" } });
  fireEvent.change(screen.getByLabelText("笔记路径"), { target: { value: "摘录/长夜.md" } });
  fireEvent.click(screen.getByRole("button", { name: "确认发送" }));
  await screen.findByText("已交给 Obsidian，请在 Obsidian 中查看。");
  expect(send).toHaveBeenCalledWith({ id: firstId, vault: "阅读笔记", file: "摘录/长夜.md" });
  view.unmount();

  render(<ObsidianExport recordId={secondId} send={send} />);
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "发送到 Obsidian" }));
  await screen.findByText("已交给 Obsidian，请在 Obsidian 中查看。");
  expect(send).toHaveBeenLastCalledWith({ id: secondId, vault: "阅读笔记", file: "摘录/长夜.md" });
});
