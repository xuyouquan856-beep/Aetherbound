import { expect, test, _electron as electron, type ElectronApplication } from "@playwright/test";
import iconv from "iconv-lite";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("previews a chosen TXT encoding and keeps it after reopening the app", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-encoding-"));
  const source = join(root, "舊日故事.txt");
  const paragraph = "風很大。";
  const bytes = iconv.encode(`舊日故事\n\n${paragraph}\n`, "big5");
  await writeFile(source, bytes);
  const launch = () => electron.launch({
    ...(process.env.READER_E2E_EXECUTABLE
      ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] }
      : { args: [resolve("out/main/index.js")] }),
    env: { ...process.env, READER_DATA_ROOT: join(root, "profile") },
  });
  let app: ElectronApplication | undefined;
  try {
    app = await launch();
    const page = await app.firstWindow();
    await page.waitForURL(url => url.protocol === "reader-app:");
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, source);
    await page.getByRole("button", { name: "导入", exact: true }).click();
    await page.getByRole("menuitem", { name: "按编码导入 TXT" }).click({ timeout: 5000 });
    const panel = page.getByRole("dialog", { name: "选择 TXT 编码" });
    await expect(panel.getByLabel("正文预览")).not.toBeEmpty();
    await expect(panel.getByLabel("正文预览")).not.toContainText(paragraph);
    await panel.getByLabel("文件编码").selectOption("big5");
    await expect(panel.getByLabel("正文预览")).toContainText(paragraph);
    expect(await page.evaluate(async () => (await window.readerApi.library.list()).length)).toBe(0);
    await panel.getByRole("button", { name: "按此编码导入" }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("region", { name: "最近加入" })).toContainText("舊日故事");
    await app.close();
    app = await launch();
    const reopened = await app.firstWindow();
    await reopened.waitForURL(url => url.protocol === "reader-app:");
    await reopened.getByRole("region", { name: "最近加入" }).getByRole("button", { name: "打开《舊日故事》" }).click();
    await expect(reopened.getByTestId("reading-scroller")).toContainText(paragraph);
    expect(await readFile(source)).toEqual(bytes);
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
