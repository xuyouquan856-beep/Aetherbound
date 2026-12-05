import { expect, test, _electron as electron } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("import progress and results float over the library across repeated imports and navigation", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-import-notices-"));
  const source = join(root, "星海.txt");
  const missing = join(root, "缺页.txt");
  const folder = join(root, "远行");
  const encoded = join(root, "灯塔.txt");
  await mkdir(folder);
  await writeFile(source, "星海\n\n第一章 开始\n星辰渐次点亮海面。");
  await writeFile(join(folder, "远行.txt"), "远行\n\n第一章 启程\n小路通向远山。\n");
  await writeFile(encoded, "灯塔\nA lantern shines on the harbor.", "utf16le");
  const application = await electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: join(root, "profile") },
  });
  try {
    const page = await application.firstWindow();
    await page.waitForURL(url => url.protocol === "reader-app:");
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fileStatus = page.getByRole("status", { name: "书籍文件导入结果" });
    const folderStatus = page.getByRole("status", { name: "文件夹导入结果" });
    const toasts = page.locator(".library-import-notices");

    const chooseFiles = (filePaths: string[]) => application.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: paths.length === 0, filePaths: paths });
    }, filePaths);
    const importFromMenu = async (name: string) => {
      await page.getByRole("button", { name: "导入", exact: true }).click();
      await page.getByRole("menuitem", { name }).click();
    };

    await chooseFiles([source, missing]);
    await importFromMenu("导入书籍文件");
    await expect(fileStatus).toContainText("新加入 1 · 已有 0 · 失败 1");
    await expect(page.getByText(/缺页\.txt/)).toBeHidden();
    await page.getByText("查看失败详情").click();
    await expect(page.getByText(/缺页\.txt/)).toBeVisible();
    await page.getByText("查看失败详情").click();

    await chooseFiles([folder]);
    await importFromMenu("导入文件夹为珍藏");
    await expect(folderStatus).toContainText("已加入《远行》");
    await expect(folderStatus).toContainText("新加入 1 · 已有 0 · 忽略 0 · 失败 0");
    await expect(fileStatus).toBeVisible();
    await expect(page.getByRole("main").getByRole("status", { name: /导入结果/ })).toHaveCount(0);
    await expect(toasts).toHaveCSS("position", "fixed");
    await expect(toasts).toHaveCSS("pointer-events", "none");
    await expect(toasts).toHaveCSS("color-scheme", "dark");
    const checkLayout = () => toasts.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const [first, second] = [...el.querySelectorAll(".import-notice")].map(card => card.getBoundingClientRect());
      return bounds.width <= 336 && bounds.height <= 200 && bounds.right <= innerWidth
        && bounds.bottom <= innerHeight && first.bottom < second.top;
    });
    await expect.poll(checkLayout).toBe(true);

    for (const size of [[980, 640], [1360, 860]]) {
      await application.evaluate(({ BrowserWindow }, [width, height]) => {
        BrowserWindow.getAllWindows()[0].setContentSize(width, height);
      }, size);
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await expect(fileStatus).toBeVisible();
      await expect.poll(checkLayout).toBe(true);
      await page.getByRole("button", { name: "全部书籍", exact: true }).click();
      await expect(fileStatus).toBeVisible();
      await expect(folderStatus).toBeVisible();
    }

    await application.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = () => new Promise(resolve => {
        Object.assign(globalThis, { resolveImportTestPicker: () => resolve({ canceled: false, filePaths: [file] }) });
      });
    }, source);
    await importFromMenu("导入书籍文件");
    const progress = page.getByRole("status", { name: "书籍文件导入进度" });
    await expect(progress).toContainText("正在准备书籍文件");
    await page.getByRole("button", { name: "书房", exact: true }).click();
    await expect(progress).toBeVisible();
    await expect(folderStatus).toBeVisible();
    await expect(page.getByRole("button", { name: "导入", exact: true })).toBeDisabled();
    await expect.poll(() => application.evaluate(() =>
      typeof (globalThis as typeof globalThis & { resolveImportTestPicker?: () => void }).resolveImportTestPicker,
    )).toBe("function");
    await application.evaluate(() => {
      (globalThis as typeof globalThis & { resolveImportTestPicker: () => void }).resolveImportTestPicker();
    });
    await expect(fileStatus).toContainText("新加入 0 · 已有 1 · 失败 0");
    await expect(progress).toHaveCount(0);
    await expect.poll(checkLayout).toBe(true);

    await chooseFiles([]);
    await importFromMenu("导入书籍文件");
    await expect(fileStatus).toHaveCount(0);
    await expect(progress).toHaveCount(0);
    await expect(folderStatus).toBeVisible();
    await page.getByRole("button", { name: "关闭导入结果" }).click();
    await expect(toasts).toBeHidden();

    await chooseFiles([encoded]);
    await importFromMenu("导入书籍文件");
    await expect(fileStatus).toContainText("新加入 0 · 已有 0 · 失败 1");
    await page.getByRole("button", { name: "选择 TXT 编码", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "选择 TXT 编码" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("文件编码")).toBeFocused();
    await dialog.getByLabel("文件编码").selectOption("utf-16le");
    await expect(dialog.getByLabel("正文预览")).toContainText("A lantern shines on the harbor.");
    await dialog.getByRole("button", { name: "按此编码导入" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toasts).toBeHidden();
    await expect(page.getByRole("region", { name: "最近加入" })).toContainText("灯塔");

    const batch = await Promise.all(Array.from({ length: 48 }, async (_, index) => {
      const name = `批量样书 ${index + 1}`;
      const file = join(root, `${name}.txt`);
      await writeFile(file, `${name}\n\n第一章\n这本书用于批量导入测试。`);
      return file;
    }));
    const failures = Array.from({ length: 16 }, (_, index) => join(root, `不存在的书 ${index + 1}.txt`));
    await chooseFiles([...batch, ...failures]);
    await importFromMenu("导入书籍文件");
    await expect(fileStatus).toContainText("新加入 48 · 已有 0 · 失败 16");
    await page.getByText("查看失败详情").click();
    const failureList = page.locator(".import-notice__details ul");
    await expect(failureList).toBeVisible();
    await expect(failureList.getByRole("listitem")).toHaveCount(6);
    await expect(failureList).toContainText("另有 11 项失败");
    expect(await failureList.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(128);
    await chooseFiles(batch);
    await importFromMenu("导入书籍文件");
    await expect(fileStatus).toContainText("新加入 0 · 已有 48 · 失败 0");
    await expect(failureList).toHaveCount(0);
  } finally {
    await application.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
