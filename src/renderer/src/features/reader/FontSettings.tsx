import { useEffect, useRef, useState } from "react";
import { ReaderSelect } from "./ReaderSelect.js";
import type { ReadingAppearance } from "../../../../shared/contracts.js";
import type {
  FontEntry,
  ReaderExtrasApi,
} from "../../../../shared/reader-extras.js";

export function FontSettings({
  api,
  appearance,
  onChange,
  disabled = false,
}: {
  api: ReaderExtrasApi;
  appearance: ReadingAppearance;
  onChange(value: ReadingAppearance): void;
  disabled?: boolean;
}) {
  const [fonts, setFonts] = useState<{ system: string[]; custom: FontEntry[] }>(
    { system: [], custom: [] },
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const latest = useRef(appearance);
  latest.current = appearance;
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    let current = true;
    api
      .fonts()
      .then((value) => {
        if (current) {
          setFonts(value);
          if (!value.system.length)
            setError("系统字体列表暂不可用，仍可使用字体类别和导入字体。");
        }
      })
      .catch(() => {
        if (current)
          setError("系统字体暂时无法读取，仍可使用字体类别或导入字体。");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [api]);
  const selected = appearance.customFontId
    ? `custom:${appearance.customFontId}`
    : appearance.systemFont
      ? `system:${appearance.systemFont}`
      : "default";
  return (
    <section className="setting-group" aria-label="字体管理">
      {loading && (
        <small role="status" className="setting-note">
          正在读取本机字体…
        </small>
      )}
      <div className="setting-group">
        <span className="setting-label">正文与西文字体</span>
        <ReaderSelect
          label="具体字体"
          value={selected}
          disabled={disabled || loading}
          options={[
            { value: "default", label: "使用字体类别" },
            ...fonts.custom.map((font) => ({
              value: `custom:${font.id}`,
              label: `已导入 · ${font.name}`,
            })),
            ...fonts.system.map((font) => ({
              value: `system:${font}`,
              label: font,
              fontFamily: JSON.stringify(font),
            })),
            ...(appearance.customFontId &&
            !fonts.custom.some((font) => font.id === appearance.customFontId)
              ? [{ value: selected, label: "导入字体不可用，已自动回退" }]
              : []),
            ...(!appearance.customFontId &&
            appearance.systemFont &&
            !fonts.system.includes(appearance.systemFont)
              ? [
                  {
                    value: selected,
                    label: `${appearance.systemFont} · 未找到，自动回退`,
                  },
                ]
              : []),
          ]}
          onChange={(value) => {
            onChange({
              ...appearance,
              customFontId: value.startsWith("custom:")
                ? value.slice(7)
                : undefined,
              systemFont: value.startsWith("system:")
                ? value.slice(7)
                : undefined,
            });
            setRemoving(false);
          }}
        />
      </div>
      <div className="setting-group">
        <span className="setting-label">中文、日文与韩文</span>
        <ReaderSelect
          label="中日韩字体"
          disabled={disabled || loading}
          value={
            appearance.cjkCustomFontId
              ? `custom:${appearance.cjkCustomFontId}`
              : appearance.cjkFont
                ? `system:${appearance.cjkFont}`
                : "default"
          }
          options={[
            { value: "default", label: "跟随正文字体" },
            ...fonts.custom.map((font) => ({
              value: `custom:${font.id}`,
              label: `已导入 · ${font.name}`,
            })),
            ...fonts.system.map((font) => ({
              value: `system:${font}`,
              label: font,
              fontFamily: JSON.stringify(font),
            })),
            ...(appearance.cjkCustomFontId &&
            !fonts.custom.some((font) => font.id === appearance.cjkCustomFontId)
              ? [
                  {
                    value: `custom:${appearance.cjkCustomFontId}`,
                    label: "中日韩字体不可用，已自动回退",
                  },
                ]
              : []),
            ...(!appearance.cjkCustomFontId &&
            appearance.cjkFont &&
            !fonts.system.includes(appearance.cjkFont)
              ? [
                  {
                    value: `system:${appearance.cjkFont}`,
                    label: `${appearance.cjkFont} · 未找到，自动回退`,
                  },
                ]
              : []),
          ]}
          onChange={(value) =>
            onChange({
              ...appearance,
              cjkCustomFontId: value.startsWith("custom:")
                ? value.slice(7)
                : undefined,
              cjkFont: value.startsWith("system:") ? value.slice(7) : undefined,
            })
          }
        />
      </div>
      <small className="setting-note">
        中日韩字体只覆盖对应字符，西文继续使用正文字体。
      </small>
      <div className="reader-record-export-row">
        <button
          className="button"
          type="button"
          disabled={busy || disabled}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              const font = await api.importFont();
              if (font) {
                setFonts(await api.fonts());
                onChange({
                  ...latest.current,
                  customFontId: font.id,
                  systemFont: undefined,
                });
              }
            } catch {
              setError(
                "导入失败，请选择有效的 TTF、OTF、WOFF 或 WOFF2 字体，大小不超过 32 MiB。",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          导入字体
        </button>
        {appearance.customFontId && (
          <button
            className="button"
            type="button"
            disabled={busy || disabled}
            onClick={() => setRemoving(true)}
          >
            移除所选字体
          </button>
        )}
      </div>
      {removing && (
        <div role="alert">
          <p>使用此字体的书籍会回退到类别字体。</p>
          <button
            className="button"
            type="button"
            disabled={busy || disabled}
            onClick={async () => {
              setBusy(true);
              try {
                await api.removeFont(appearance.customFontId!);
                setFonts(await api.fonts());
                onChange({
                  ...appearance,
                  cjkCustomFontId:
                    appearance.cjkCustomFontId === appearance.customFontId
                      ? undefined
                      : appearance.cjkCustomFontId,
                  customFontId: undefined,
                });
                setRemoving(false);
              } catch {
                setError("字体暂时无法移除，请重试。");
              } finally {
                setBusy(false);
              }
            }}
          >
            确认移除字体
          </button>
          <button
            className="button"
            type="button"
            onClick={() => setRemoving(false)}
          >
            保留
          </button>
        </div>
      )}
      {error && (
        <p role="status" className="reader-setting-error">
          {error}
        </p>
      )}
    </section>
  );
}
