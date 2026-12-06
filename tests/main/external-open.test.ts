import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { ExternalOpenQueue, parseExternalOpenArguments } from "../../src/main/external-open.js";

const id = "179fb273-ee52-4faa-a488-135c931296c4";

it("takes absolute supported book paths and exact record links in argument order", () => {
  const path = resolve("带空格的 书.EPUB");
  expect(parseExternalOpenArguments([
    "--original-process-start-time=0", path, `aetherbound://record/${id}`, path,
    "file:///private/book.txt", "relative.txt", resolve("unsupported.pdf"),
    `aetherbound://record/${id}?file=book.txt`, `aetherbound://record/${id}/`,
  ])).toEqual([{ kind: "file", path, format: "epub" }, { kind: "record", id }]);
});

it.each(["azw3", "mobi", "fb2"])("accepts %s paths in Windows Open with arguments", (format) => {
  const path = resolve(`测试图书.${format.toUpperCase()}`);
  expect(parseExternalOpenArguments([path])).toEqual([{ kind: "file", path, format }]);
});

it("retains a cold-open result across renderer reload and resumes in arrival order", async () => {
  let finishFirst!: () => void;
  const firstImport = new Promise<void>(resolve => { finishFirst = resolve; });
  const open = vi.fn(async ({ kind }: ReturnType<typeof parseExternalOpenArguments>[number]) => {
    if (kind === "file") await firstImport;
    return { kind: "error", code: kind === "file" ? "FILE_NOT_READABLE" : "BOOK_NOT_FOUND" } as const;
  });
  const firstRenderer = vi.fn(() => true);
  const nextRenderer = vi.fn(() => true);
  const queue = new ExternalOpenQueue(open);
  queue.enqueue(parseExternalOpenArguments([resolve("book.txt"), `aetherbound://record/${id}`]));
  expect(open).not.toHaveBeenCalled();

  queue.attach(firstRenderer);
  queue.detach();
  finishFirst();
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  expect(firstRenderer).not.toHaveBeenCalled();
  queue.attach(nextRenderer);
  await vi.waitFor(() => expect(nextRenderer.mock.calls).toEqual([
    [{ kind: "error", code: "FILE_NOT_READABLE" }],
    [{ kind: "error", code: "BOOK_NOT_FOUND" }],
  ]));
});

it("waits for a new renderer when delivery throws", async () => {
  const event = { kind: "error", code: "FILE_NOT_READABLE" } as const;
  const open = vi.fn(async () => event);
  const disappearingRenderer = vi.fn(() => true).mockImplementationOnce(() => { throw new Error("Window destroyed"); });
  const nextRenderer = vi.fn(() => true);
  const queue = new ExternalOpenQueue(open);
  queue.enqueue(parseExternalOpenArguments([resolve("book.txt")]));
  queue.attach(disappearingRenderer);
  await new Promise(resolve => setImmediate(resolve));
  expect(disappearingRenderer).toHaveBeenCalledTimes(1);

  queue.attach(nextRenderer);
  await vi.waitFor(() => expect(nextRenderer).toHaveBeenCalledWith(event));
  expect(open).toHaveBeenCalledTimes(1);
});
