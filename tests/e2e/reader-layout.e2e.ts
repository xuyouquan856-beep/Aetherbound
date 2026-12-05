import { appearanceTab, navigationTab } from "./fixtures/reader-controls.js";
import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createEpubFixture } from './fixtures/epub-fixture.js';

type CaptionOverlay = { color?: string; symbolColor?: string; height?: number };
type CaptionWindow = Electron.BrowserWindow & { latestCaptionOverlay?: CaptionOverlay };

function rgb(hex: string) {
  return `rgb(${[1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16)).join(', ')})`;
}

for (const format of ['epub', 'txt'] as const) test(`${format}: rapid settings changes keep the reader usable`, async () => {
  test.setTimeout(120_000);
  const root = await mkdtemp(join(tmpdir(), 'reader-layout-'));
  const book = format === 'epub' ? await createEpubFixture(root) : join(root, 'layout.txt');
  if (format === 'txt') await writeFile(book, '第一章\n\n' + '这是一段用于阅读布局验证的文字。\n\n'.repeat(150));
  const application = await electron.launch({ ...(process.env.READER_E2E_EXECUTABLE ? { executablePath: resolve(process.env.READER_E2E_EXECUTABLE), args: [] } : { args: [resolve('out/main/index.js')] }), env: { ...process.env, READER_DATA_ROOT: join(root, 'profile'), READER_E2E: '1', READER_E2E_IMPORT_PATH: book } });
  try {
    const page = await application.firstWindow();
    await page.waitForURL(url => url.protocol === 'reader-app:');
    const hasNativeOverlay = process.platform === 'win32' || process.platform === 'linux';
    if (hasNativeOverlay) await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0] as CaptionWindow;
      const setNativeOverlay = window.setTitleBarOverlay.bind(window);
      window.setTitleBarOverlay = options => {
        setNativeOverlay(options);
        window.latestCaptionOverlay = options;
      };
    });
    const titleBar = page.locator('.window-titlebar');
    const paperColor = format === 'epub' ? '#f5f1e8' : '#f3f1ec';
    const nightColor = format === 'epub' ? '#1c201e' : '#181c1b';
    const readerShell = page.locator('.reader-shell');
    const expectTitleBar = async (color: string, symbolColor: string) => {
      await expect(titleBar).toHaveCSS('background-color', rgb(color));
      if (hasNativeOverlay) await expect.poll(() => application.evaluate(({ BrowserWindow }) =>
        (BrowserWindow.getAllWindows()[0] as CaptionWindow).latestCaptionOverlay,
      )).toEqual({ color, symbolColor, height: 34 });
    };
    await expect(titleBar).toHaveText('Aetherbound');
    await expect(titleBar).toHaveCSS('font-style', 'italic');
    await expect(titleBar).toHaveCSS('background-color', rgb('#10213a'));
    if (process.env.READER_E2E_EXECUTABLE) {
      await application.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, book);
      await page.evaluate(() => window.readerApi.library.importFiles());
      await page.reload();
    }
    await page.getByRole('region', { name: '最近加入' }).getByRole('button', { name: /打开《/ }).first().click();
    const runner = page.frameLocator('iframe[title="EPUB 正文"]').locator('html');
    if (format === 'epub') await expect(runner).toHaveAttribute('data-ready', 'true');
    else await expect(page.getByTestId('reading-scroller')).toBeVisible();
    await expect(page.locator('.reader-transition-stage')).toHaveAttribute('data-reader-phase', 'active');
    await expectTitleBar(paperColor, '#050505');
    await expect(readerShell).toHaveCSS('background-color', rgb(paperColor));
    if (format === 'epub') await expect(runner).toHaveCSS('background-color', rgb(paperColor));
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1048, 624));
    await page.getByRole('button', { name: '阅读工具' }).click();
    const toolbar = page.getByRole('navigation', { name: '阅读工具栏' });
    if(format === 'epub') {
      await navigationTab(page,"插图");
      const imageTab=page.getByRole("tablist",{name:"阅读导航页签"}).getByRole("tab",{name:"插图",exact:true});
      await expect(imageTab).toHaveAttribute("aria-selected","true");
      await page.getByRole("button",{name:"关闭阅读导航",exact:true}).click();
    }
    await page.getByRole('button', { name: '阅读外观设置' }).click();
    await expect(page.getByRole('button', { name: '收起阅读外观', exact: true })).toBeFocused();
    await page.getByRole('button', { name: /夜间/ }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-theme', 'night');
    await expectTitleBar(nightColor, '#eef2f4');
    await page.getByRole('button', { name: /纸张/ }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-theme', 'paper');
    await appearanceTab(page,"更多");
    await page.getByRole('button', { name: '仅应用于本书' }).click();
    await appearanceTab(page,"常用");
    await expectTitleBar(paperColor, '#050505');
    const brightness = page.getByRole('slider', { name: '亮度' });
    await brightness.press('Home');
    await expectTitleBar(format === 'epub' ? '#797773' : '#787775', '#050505');
    await brightness.press('End');
    await expectTitleBar(paperColor, '#050505');
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: /夜间/ }).click();
      await page.getByRole('button', { name: '滚动阅读', exact: true }).click();
      await page.getByRole('button', { name: /纸张/ }).click();
      await page.getByRole('button', { name: '分页阅读', exact: true }).click();
    }
    await page.getByRole('button', { name: /夜间/ }).click();
    await page.getByRole('button', { name: '滚动阅读', exact: true }).click();
    await expect(page.locator('.reader-shell')).toHaveAttribute('data-theme', 'night');
    await expect(page.locator('.app')).toHaveAttribute('data-theme', 'paper');
    await expectTitleBar(nightColor, '#eef2f4');
    await expect(readerShell).toHaveCSS('background-color', rgb(nightColor));
    expect(await page.locator('.reader-shell').evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark');
    expect(await page.locator('.reader-panel--appearance .panel-header strong').evaluate(el => getComputedStyle(el).color)).toBe('rgb(231, 235, 232)');
    if (format === 'epub') {
      await expect(runner).toHaveAttribute('data-flow', 'scrolled');
      await expect(runner).toHaveAttribute('data-layout-state', 'stable');
      expect(await runner.evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark');
      await expect(runner).toHaveCSS('background-color', rgb(nightColor));
    }
    for (const size of [[1048, 680], [960, 640], [1400, 900]]) {
      await application.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size);
      await expect.poll(() => page.evaluate(() => {
        const shell = document.querySelector('.reader-shell')!.getBoundingClientRect();
        const panel = document.querySelector('.reader-panel--appearance')!.getBoundingClientRect();
        return document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth && shell.bottom <= innerHeight + 1 && panel.bottom <= innerHeight + 1 && shell.top >= 34;
      })).toBe(true);
      if (size[0] === 1400) {
        await expect.poll(() => page.evaluate(() => {
          const stage = document.querySelector('.reader-stage')!.getBoundingClientRect();
          const panel = document.querySelector('.reader-panel--appearance')!.getBoundingClientRect();
          return stage.right <= panel.left + 1;
        })).toBe(true);
      }
      await page.getByRole('button', { name: '收起阅读外观', exact: true }).click();
      await expect(page.getByRole('button', { name: '阅读外观设置' })).toBeFocused();
      await page.getByRole('button', { name: '阅读外观设置' }).click();
    }
    await page.screenshot({ path: `test-results/reader-layout-${format}.png` });
    await page.getByRole('button', { name: '收起阅读外观', exact: true }).click();
    if (format === 'epub') {
      await navigationTab(page,"插图");
      const selected=page.getByRole("tablist",{name:"阅读导航页签"}).getByRole("tab",{name:"插图",exact:true});
      await expect(selected).toHaveCSS('background-color',rgb('#d6dce2'));
      await expect(selected).toHaveCSS('color',rgb('#222930'));
      await page.getByRole("button",{name:"关闭阅读导航",exact:true}).click();
    }
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
    await page.getByRole('button', { name: '阅读外观设置' }).click();
    const close = page.getByRole('button', { name: '收起阅读外观', exact: true });
    await expect(close).toBeFocused();
    await expect(close).toBeInViewport();
    await close.press('Enter');
    await page.getByRole('button', { name: '书库', exact: true }).click();
    await expect(page.getByRole('region', { name: '最近加入' })).toBeVisible();
    await page.emulateMedia({ forcedColors: 'none' });
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await expectTitleBar('#10213a', '#c7ecff');
    await page.getByRole('region', { name: '最近加入' }).getByRole('button', { name: /打开《/ }).first().click();
    await expect(page.locator('.reader-transition-stage')).toHaveAttribute('data-reader-phase', 'active');
    await expectTitleBar(nightColor, '#eef2f4');
  } finally {
    await application.close();
    await rm(root, { recursive: true, force: true });
  }
});
