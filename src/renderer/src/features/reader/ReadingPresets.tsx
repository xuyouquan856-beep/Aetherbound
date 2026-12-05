import { ReaderSelect } from "./ReaderSelect.js";
import { useEffect, useState } from "react";
import type { ReadingAppearance } from "../../../../shared/contracts.js";
import type { ReaderExtrasApi } from "../../../../shared/reader-extras.js";

export function ReadingPresets({
  api,
  appearance,
  onChange,
}: {
  api: ReaderExtrasApi;
  appearance: ReadingAppearance;
  onChange(value: ReadingAppearance): void;
}) {
  const [presets, setPresets] = useState<
    Array<{ name: string; appearance: ReadingAppearance }>
  >([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .presets()
      .then((value) => {
        if (live) setPresets(value);
      })
      .catch(() => {
        if (live) setError("预设暂时无法加载。");
      });
    return () => {
      live = false;
    };
  }, [api]);
  return (
    <section className="setting-group" aria-label="阅读预设">
      <span className="setting-label">阅读预设</span>
      <ReaderSelect
        label="应用阅读预设"
        value=""
        disabled={!presets.length}
        placeholder={presets.length ? "选择已保存的排版" : "尚未保存预设"}
        options={presets.map((p) => ({ value: p.name, label: p.name }))}
        onChange={(value) => {
          const preset = presets.find((p) => p.name === value);
          if (preset) {
            setName(preset.name);
            setError("");
            onChange(preset.appearance);
          }
        }}
      />
      <details className="reader-setting-disclosure">
        <summary>保存与管理预设</summary>
        <div>
          <input
            className="appearance-select"
            aria-label="阅读预设名称"
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="预设名称，相同名称将更新"
          />
          <div className="reader-record-export-row">
            <button
              className="button"
              type="button"
              disabled={busy || !name.trim()}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await api.savePreset(name.trim(), appearance);
                  setPresets(await api.presets());
                } catch {
                  setError("保存失败，最多可保存 12 套预设。");
                } finally {
                  setBusy(false);
                }
              }}
            >
              保存当前排版
            </button>
            <button
              className="button"
              type="button"
              disabled={busy || !presets.some((p) => p.name === name.trim())}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.removePreset(name.trim());
                  setPresets(await api.presets());
                } catch {
                  setError("暂时无法删除预设。");
                } finally {
                  setBusy(false);
                }
              }}
            >
              删除同名预设
            </button>
          </div>
        </div>
      </details>
      {error && <p role="status">{error}</p>}
    </section>
  );
}
