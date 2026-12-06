import { expect, test, _electron as electron } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { OriginalRecycleJournal } from "../../src/backend/library/recycle-original.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { openDatabase } from "../../src/backend/storage/database.js";

test("remembers whether to recycle originals when removing books from the shelf", async () => {
  const executablePath = process.env.READER_E2E_EXECUTABLE;
  const dataRoot = await mkdtemp(join(tmpdir(), "reader-remove-data-"));
  const filesRoot = await mkdtemp(join(tmpdir(), "reader-remove-files-"));
  const first = join(filesRoot, "第一本.txt");
  const second = join(filesRoot, "第二本.txt");
  const probe = join(filesRoot, "probe.txt");
  await writeFile(first, "第一本\n正文一", "utf8");
  await writeFile(second, "第二本\n正文二", "utf8");
  await writeFile(probe, "probe", "utf8");
  const application = await electron.launch({
    ...(executablePath ? { executablePath: resolve(executablePath), args: [] } : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: dataRoot },
  });
  try {
    await application.evaluate(({ dialog }, paths) => {
      Object.assign(dialog, { showOpenDialog: async () => ({ canceled: false, filePaths: paths, bookmarks: [] }) });
    }, [first, second]);
    await application.evaluate(({ shell }, recoveryRoot) => {
      shell.trashItem = async (path) => {
        const move = process.getBuiltinModule("node:fs")!.promises.rename;
        const { basename, join } = process.getBuiltinModule("node:path")!;
        await move(path, join(recoveryRoot, `${basename(path)}.recycled`));
      };
    }, filesRoot);
    await application.evaluate(({ shell }, path) => shell.trashItem(path), probe);
    expect((await stat(`${probe}.recycled`)).isFile()).toBe(true);
    const page = await application.firstWindow();
    await page.waitForURL((url) => url.protocol === "reader-app:");
    await page.getByRole("button", { name: "导入", exact: true }).click();
    await page.getByRole("menuitem", { name: "导入书籍文件" }).click();
    await expect(page.getByRole("status", { name: "书籍文件导入结果" }))
      .toContainText("新加入 2", { timeout: 60_000 });

    await page.getByRole("button", { name: "全部书籍" }).first().click();
    await page.getByRole("button", { name: "编辑书架" }).click();
    await page.getByRole("button", { name: "选择《第一本》" }).click();
    await page.getByRole("button", { name: "移出书架" }).click();
    const removal = page.getByRole("dialog", { name: "确认移出书架" });
    const deleteOriginal = removal.getByRole("checkbox", { name: /同时删除原始文件/ });
    await expect(deleteOriginal).not.toBeChecked();
    await deleteOriginal.check();
    await removal.getByRole("button", { name: "确认移出" }).click();
    await expect(page.getByRole("button", { name: "编辑书架" })).toBeVisible();
    await expect(page.getByRole("button", { name: "打开《第一本》" })).toHaveCount(0);
    await expect.poll(async () => stat(`${first}.recycled`).then(() => true, () => false)).toBe(true);
    await expect.poll(async () => stat(first).then(() => true, () => false)).toBe(false);

    await page.reload();
    await page.getByRole("button", { name: "全部书籍" }).first().click();
    await page.getByRole("button", { name: "管理《第二本》" }).click();
    await page.getByRole("button", { name: "从书架移出本书" }).click();
    await expect(removal.getByRole("button", { name: "取消", exact: true })).toBeFocused();
    await expect(deleteOriginal).toBeChecked();
    await deleteOriginal.uncheck();
    await removal.getByRole("button", { name: "确认移出" }).click();
    await expect(page.getByRole("button", { name: "打开《第二本》" })).toHaveCount(0);
    expect((await stat(second)).isFile()).toBe(true);
  } finally {
    await application.close().catch(() => undefined);
    await rm(dataRoot, { recursive: true, force: true });
    await rm(filesRoot, { recursive: true, force: true });
  }
});

test("restores an interrupted original-file recycle before opening the book", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-recover-original-"));
  const profile = join(root, "profile");
  const source = join(root, "未完成回收.txt");
  const bookText = "未完成回收\n\n重启后仍能阅读的原文。";
  await writeFile(source, bookText);
  const opened = openDatabase(profile);
  try {
    const library = new LibraryService(opened.db);
    const book = await library.importTxt(source);
    const entry = (await new OriginalRecycleJournal(profile).begin(library.getSourceForBook(book.id)))!;
    const holding = join(root, `.aetherbound-recycle-${entry.operation}`);
    await mkdir(holding);
    await rename(source, join(holding, "未完成回收.txt"));
  } finally { opened.close(); }

  const app = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "打开《未完成回收》", exact: true }).click();
    await expect(page.getByTestId("reading-scroller")).toContainText("重启后仍能阅读的原文。");
    await expect(readFile(source, "utf8")).resolves.toBe(bookText);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
