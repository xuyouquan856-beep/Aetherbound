import { expect, test, _electron as electron } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../../src/backend/storage/database.js";
import { LibraryService } from "../../src/backend/library/library-service.js";

test("applies global TXT cleanup and a per-book chapter rule without changing the source", async () => {
  const root = await mkdtemp(join(tmpdir(), "reader-txt-rules-"));
  const profile = join(root, "profile");
  const title = "風起之書";
  const source = join(root, `${title}.txt`);
  const text = `${title}\n【甲】\n廣告風聲。\n【乙】\n風過。\n`;
  await writeFile(source, text);
  const opened = openDatabase(profile);
  try {
    await new LibraryService(opened.db).importTxt(source);
  } finally {
    opened.close();
  }

  const app = await electron.launch({
    args: [resolve("out/main/index.js")],
    env: { ...process.env, READER_DATA_ROOT: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: /阅读偏好与快捷键/ }).click();
    await page.getByLabel("简繁转换").selectOption("simplified");
    await page.getByLabel("启用文本替换").check();
    await page.getByLabel("文本替换规则（每行一条）").fill("廣告 => ");
    await page.getByRole("button", { name: "保存 TXT 设置" }).click();
    await expect(page.getByText("TXT 设置已保存，重新打开书籍后生效。")).toBeVisible();

    await page.getByRole("button", { name: "全部书籍", exact: true }).click();
    await page.getByRole("button", { name: `管理《${title}》` }).click();
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.getByLabel("使用全局 TXT 设置").uncheck();
    await dialog.getByLabel("自定义分章正则").fill("^【.+】$");
    await dialog.getByRole("button", { name: "保存 TXT 设置" }).click();
    await expect(dialog.getByText("TXT 设置已保存，重新打开书籍后生效。")).toBeVisible();
    await dialog.getByRole("button", { name: "关闭书籍详情" }).click();
    await page.getByRole("button", { name: `打开《${title}》` }).click();
    await expect(page.getByTestId("reading-scroller")).toContainText("风起之书");
    await page.getByRole("button", { name: "继续阅读：【甲】" }).click();
    const scroller = page.getByTestId("reading-scroller");
    const paragraph = scroller.getByText("风声。", { exact: true });
    await expect(paragraph).toBeVisible();
    await expect(scroller).not.toContainText("廣告");
    await paragraph.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      element.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await page.getByRole("toolbar", { name: "选文操作" }).getByRole("button", { name: "收藏语句" }).click();
    await expect.poll(() => page.evaluate(async () => (await window.readerApi.records!.list())[0]))
      .toMatchObject({
        text: "风声。",
        location: { text: { exact: "風聲。\n" }, primary: { characterOffset: 6 } },
        endLocation: { primary: { characterOffset: 9 } },
      });
    await page.getByRole("button", { name: "继续阅读：【乙】" }).click();
    await expect(page.getByTestId("reading-scroller")).toContainText("风过。");
    expect(await readFile(source, "utf8")).toBe(text);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
