import { Moon, Sun, X } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  DefaultReadingAppearance,
  type ReaderShortcutProfileV1,
  type ReadingAppearance,
} from "../../../../shared/contracts.js";
import type { ReaderExtrasApi } from "../../../../shared/reader-extras.js";
import {
  readingFonts,
  readingFontFamily,
  importedFontCss,
} from "../../../../shared/reading-fonts.js";
import { ShortcutEditor } from "./ShortcutEditor.js";
import { AppearanceRange } from "./AppearanceRange.js";
import { FontSettings } from "./FontSettings.js";
import { ReadingPresets } from "./ReadingPresets.js";
import { ReaderSelect } from "./ReaderSelect.js";

type Props = {
  extras?: ReaderExtrasApi;
  appearance: ReadingAppearance;
  open: boolean;
  onChange(next: ReadingAppearance): void;
  onClose(): void;
  epub?: boolean;
  hasBookOverride?: boolean;
  onBookOverrideChange?(enabled: boolean): void;
  historyState?: { canGoBack: boolean; canGoForward: boolean };
  onHistoryBack?(): void;
  onHistoryForward?(): void;
  shortcuts: ReaderShortcutProfileV1;
  onShortcutsChange(profile: ReaderShortcutProfileV1): void;
  saveError?: string | null;
};
type Page = "quick" | "layout" | "fonts" | "more";

export function AppearancePanel({
  extras,
  appearance,
  open,
  onChange,
  onClose,
  epub = false,
  hasBookOverride = false,
  onBookOverrideChange,
  shortcuts,
  onShortcutsChange,
  saveError,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<Page, number>());
  const [page, setPage] = useState<Page>("quick");
  const [visited, setVisited] = useState<Set<Page>>(new Set(["quick"]));
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (panel.current?.contains(document.activeElement))
        (previous instanceof HTMLElement && previous.isConnected
          ? previous
          : panel.current
              ?.closest(".reader-shell")
              ?.querySelector<HTMLElement>(".reader-tools-trigger")
        )?.focus({ preventScroll: true });
    };
  }, [open]);
  useLayoutEffect(() => {
    if (scroll.current)
      scroll.current.scrollTop = positions.current.get(page) ?? 0;
  }, [page]);
  const selectPage = (next: Page) => {
    if (scroll.current) positions.current.set(page, scroll.current.scrollTop);
    setVisited((current) => new Set([...current, next]));
    setPage(next);
  };
  const update = <K extends keyof ReadingAppearance>(
    key: K,
    value: ReadingAppearance[K],
  ) => onChange({ ...appearance, [key]: value });
  const activeFlow = epub
    ? appearance.epubFlow
    : (appearance.txtFlow ?? "scrolled");
  const activeColumns = epub
    ? appearance.epubColumns
    : (appearance.txtColumns ?? "single");
  const publisher = epub && appearance.epubStyle === "publisher";
  const reset = () =>
    onChange({
      ...appearance,
      fontFamily: DefaultReadingAppearance.fontFamily,
      fontSize: DefaultReadingAppearance.fontSize,
      lineHeight: DefaultReadingAppearance.lineHeight,
      measure: DefaultReadingAppearance.measure,
      paragraphSpacing: DefaultReadingAppearance.paragraphSpacing,
      firstLineIndent: DefaultReadingAppearance.firstLineIndent,
      letterSpacing: 0,
      wordSpacing: 0,
      fontWeight: 400,
      textAlign: "start",
      systemFont: undefined,
      customFontId: undefined,
      cjkFont: undefined,
      cjkCustomFontId: undefined,
    });
  const pages: Array<[Page, string]> = [
    ["quick", "常用"],
    ["layout", "排版"],
    ["fonts", "字体"],
    ["more", "更多"],
  ];
  return (
    <aside
      ref={panel}
      className="reader-panel reader-panel--appearance"
      data-open={open}
      aria-label="阅读外观"
      aria-hidden={!open}
      inert={!open}
    >
      <header className="panel-header">
        <div>
          <strong>阅读外观</strong>
          <span>
            {hasBookOverride ? "仅应用于这本书" : "应用于全部书籍"} · 自动保存
          </span>
        </div>
        <button
          ref={closeButton}
          className="icon-button"
          type="button"
          aria-label="收起阅读外观"
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </header>
      <nav className="appearance-tabs" role="tablist" aria-label="外观设置分类">
        {pages.map(([key, label], index) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={page === key}
            tabIndex={page === key ? 0 : -1}
            onClick={() => selectPage(key)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? 3
                    : (index + (event.key === "ArrowRight" ? 1 : -1) + 4) % 4;
              selectPage(pages[next][0]);
              (
                event.currentTarget.parentElement?.children[
                  next
                ] as HTMLButtonElement
              )?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="appearance-form" ref={scroll}>
        <style>{importedFontCss(appearance)}</style>
        <section
          role="tabpanel"
          aria-label="常用设置"
          hidden={page !== "quick"}
          className="appearance-page"
        >
          <div className="setting-group">
            <span className="setting-label">阅读主题</span>
            <div className="reader-theme-choices">
              {(["paper", "night", "library"] as const).map((theme, index) => (
                <button
                  type="button"
                  key={theme}
                  data-theme-choice={theme}
                  aria-label={`${["纸张", "夜间", "星海"][index]}主题`}
                  aria-pressed={appearance.theme === theme}
                  onClick={() => update("theme", theme)}
                >
                  <span className="reader-theme-sample">Aa</span>
                  <span>
                    {index === 0 ? (
                      <Sun size={14} />
                    ) : index === 1 ? (
                      <Moon size={14} />
                    ) : null}
                    {["纸张", "夜间", "星海"][index]}
                  </span>
                </button>
              ))}
            </div>
          </div>
          {publisher && (
            <p className="setting-note">
              正在使用原书排版。要调整文字，请在「更多」切换为自定义排版。
            </p>
          )}
          <fieldset className="appearance-typography" disabled={publisher}>
            <AppearanceRange
              label="字号"
              value={appearance.fontSize}
              min={12}
              max={48}
              step={1}
              unit="px"
              onChange={(value) => update("fontSize", value)}
            />
            <AppearanceRange
              label="行距"
              value={appearance.lineHeight}
              min={1.4}
              max={2.4}
              step={0.05}
              unit="倍"
              onChange={(value) => update("lineHeight", value)}
            />
          </fieldset>
          <div className="setting-group">
            <span className="setting-label">阅读方式</span>
            <div className="segmented-control">
              <button
                type="button"
                aria-label="分页阅读"
                data-active={activeFlow === "paginated"}
                onClick={() =>
                  update(epub ? "epubFlow" : "txtFlow", "paginated")
                }
              >
                分页
              </button>
              <button
                type="button"
                aria-label="滚动阅读"
                data-active={activeFlow === "scrolled"}
                onClick={() =>
                  update(epub ? "epubFlow" : "txtFlow", "scrolled")
                }
              >
                滚动
              </button>
            </div>
          </div>
          <AppearanceRange
            label="亮度"
            value={appearance.brightness}
            min={30}
            max={100}
            step={5}
            unit="%"
            onChange={(value) => update("brightness", value)}
          />
          {extras && (
            <ReadingPresets
              api={extras}
              appearance={appearance}
              onChange={onChange}
            />
          )}
        </section>
        {visited.has("layout") && (
          <section
            role="tabpanel"
            aria-label="排版设置"
            hidden={page !== "layout"}
            className="appearance-page"
          >
            <div className="setting-group">
              <span className="setting-label">分页栏数</span>
              <div className="segmented-control">
                <button
                  type="button"
                  aria-label="单栏阅读"
                  disabled={activeFlow === "scrolled"}
                  data-active={activeColumns === "single"}
                  onClick={() =>
                    update(epub ? "epubColumns" : "txtColumns", "single")
                  }
                >
                  单栏
                </button>
                <button
                  type="button"
                  aria-label="双栏阅读"
                  disabled={activeFlow === "scrolled"}
                  data-active={activeColumns === "double"}
                  onClick={() =>
                    update(epub ? "epubColumns" : "txtColumns", "double")
                  }
                >
                  双栏
                </button>
              </div>
              <small className="setting-note">窄窗口自动使用单栏。</small>
            </div>
            <fieldset className="appearance-typography" disabled={publisher}>
              <AppearanceRange
                label="页宽"
                value={appearance.measure}
                min={520}
                max={920}
                step={20}
                unit="px"
                onChange={(value) => update("measure", value)}
              />
              <AppearanceRange
                label="段间距"
                value={appearance.paragraphSpacing}
                min={0}
                max={1.5}
                step={0.1}
                unit="em"
                onChange={(value) => update("paragraphSpacing", value)}
              />
              <div className="setting-group">
                <span className="setting-label">首行缩进</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    aria-label="取消首行缩进"
                    data-active={appearance.firstLineIndent === "none"}
                    onClick={() => update("firstLineIndent", "none")}
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    aria-label="首行缩进两字"
                    data-active={appearance.firstLineIndent === "two-em"}
                    onClick={() => update("firstLineIndent", "two-em")}
                  >
                    缩进两字
                  </button>
                </div>
              </div>
              <div className="setting-group">
                <span className="setting-label">正文对齐</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    data-active={appearance.textAlign !== "justify"}
                    onClick={() => update("textAlign", "start")}
                  >
                    自然对齐
                  </button>
                  <button
                    type="button"
                    data-active={appearance.textAlign === "justify"}
                    onClick={() => update("textAlign", "justify")}
                  >
                    两端对齐
                  </button>
                </div>
              </div>
              <details className="reader-setting-disclosure">
                <summary>精细间距与粗细</summary>
                <div>
                  <ReaderSelect
                    label="正文粗细"
                    value={String(appearance.fontWeight ?? 400)}
                    options={[300, 400, 500, 600, 700].map((value, index) => ({
                      value: String(value),
                      label: ["细体", "常规", "中等", "半粗", "粗体"][index],
                    }))}
                    onChange={(value) => update("fontWeight", Number(value))}
                    disabled={publisher}
                  />
                  <AppearanceRange
                    label="字距"
                    value={appearance.letterSpacing}
                    min={0}
                    max={0.2}
                    step={0.01}
                    unit="em"
                    onChange={(value) => update("letterSpacing", value)}
                  />
                  <AppearanceRange
                    label="词间距"
                    value={appearance.wordSpacing ?? 0}
                    min={0}
                    max={0.5}
                    step={0.05}
                    unit="em"
                    onChange={(value) => update("wordSpacing", value)}
                  />
                </div>
              </details>
            </fieldset>
            <button
              type="button"
              className="reader-setting-link"
              onClick={reset}
            >
              重置文字排版
            </button>
          </section>
        )}
        {visited.has("fonts") && (
          <section
            role="tabpanel"
            aria-label="字体设置"
            hidden={page !== "fonts"}
            className="appearance-page"
          >
            <fieldset className="appearance-typography" disabled={publisher}>
              <div className="setting-group">
                <span className="setting-label">字体类别</span>
                <ReaderSelect
                  label="正文字体"
                  value={appearance.fontFamily}
                  disabled={publisher}
                  options={Object.entries(readingFonts).map(
                    ([value, font]) => ({
                      value,
                      label:
                        value === "original" && !epub ? "默认字体" : font.label,
                    }),
                  )}
                  onChange={(value) =>
                    update(
                      "fontFamily",
                      value as ReadingAppearance["fontFamily"],
                    )
                  }
                />
              </div>
              {extras && (
                <FontSettings
                  api={extras}
                  appearance={appearance}
                  onChange={onChange}
                  disabled={publisher}
                />
              )}
              <div
                className="appearance-preview"
                aria-label="排版预览"
                style={{
                  fontFamily: readingFontFamily(appearance),
                  fontSize: `${Math.min(appearance.fontSize, 28)}px`,
                  lineHeight: appearance.lineHeight,
                }}
              >
                故事，自此展开。
                <br />
                Between the pages.
              </div>
            </fieldset>
          </section>
        )}
        {visited.has("more") && (
          <section
            role="tabpanel"
            aria-label="更多设置"
            hidden={page !== "more"}
            className="appearance-page"
          >
            {onBookOverrideChange && (
              <div className="setting-group">
                <span className="setting-label">设置应用范围</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    aria-label="全局外观"
                    data-active={!hasBookOverride}
                    onClick={() => onBookOverrideChange(false)}
                  >
                    全部书籍
                  </button>
                  <button
                    type="button"
                    aria-label="仅应用于本书"
                    data-active={hasBookOverride}
                    onClick={() => onBookOverrideChange(true)}
                  >
                    仅本书
                  </button>
                </div>
              </div>
            )}
            {epub && (
              <div className="setting-group">
                <span className="setting-label">出版物排版</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    data-active={publisher}
                    onClick={() => update("epubStyle", "publisher")}
                  >
                    原书排版
                  </button>
                  <button
                    type="button"
                    data-active={!publisher}
                    onClick={() => update("epubStyle", "custom")}
                  >
                    自定义排版
                  </button>
                </div>
                {!publisher && (
                  <details className="reader-setting-disclosure">
                    <summary>原书样式覆盖</summary>
                    <div className="publisher-overrides">
                      {(
                        [
                          "overridePublisherFonts",
                          "overridePublisherColors",
                          "overridePublisherSpacing",
                        ] as const
                      ).map((key, index) => (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={appearance[key] !== false}
                            onChange={(event) =>
                              update(key, event.target.checked)
                            }
                          />
                          {["字体与字号", "文字与背景颜色", "段落间距"][index]}
                        </label>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
            <label className="reader-setting-check">
              <input
                type="checkbox"
                checked={appearance.showReadingStatus !== false}
                onChange={(event) =>
                  update("showReadingStatus", event.target.checked)
                }
              />
              显示阅读时长与剩余估算
            </label>
            <details className="reader-setting-disclosure">
              <summary>阅读时间估算</summary>
              <div>
                <AppearanceRange
                  label="估算阅读速度"
                  value={appearance.readingSpeed ?? 400}
                  min={100}
                  max={2000}
                  step={50}
                  unit="字/分"
                  onChange={(value) =>
                    update("readingSpeed", Math.round(value))
                  }
                />
                <p className="setting-note">
                  根据正文索引与进度估算，不是真实页数。
                </p>
              </div>
            </details>
            <details className="reader-setting-disclosure">
              <summary>键盘快捷键</summary>
              <div>
                <ShortcutEditor
                  profile={shortcuts}
                  onChange={onShortcutsChange}
                />
              </div>
            </details>
          </section>
        )}
        {saveError && (
          <p className="reader-setting-error" role="status">
            {saveError}
          </p>
        )}
      </div>
    </aside>
  );
}
