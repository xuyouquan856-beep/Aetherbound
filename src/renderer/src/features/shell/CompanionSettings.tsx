import { useState } from "react";
import { PushPin, X } from "@phosphor-icons/react";
import { CompanionPreferencesSchema, type CompanionPreferences, type CompanionState } from "../../../../shared/contracts.js";

type Props = { state: CompanionState; update(value: Partial<CompanionPreferences>): void };

export function CompanionSettings({ state, update }: Props) {
  const { preferences, shortcutAvailable } = state;
  const [key, setKey] = useState(preferences.bossKey);
  const [invalid, setInvalid] = useState(false);
  return <section className="companion-settings" aria-label="伴读窗口">
    <h2>伴读窗口</h2>
    <label><input type="checkbox" checked={preferences.pinned} onChange={event => update({ pinned: event.target.checked })} />窗口置顶</label>
    <label><input type="checkbox" checked={preferences.minimal} onChange={event => update({ minimal: event.target.checked })} />极简伴读模式</label>
    <div className="companion-opacity">
      <label>窗口透明度 <input type="range" min="65" max="100" value={preferences.opacity} onChange={event => update({ opacity: event.target.valueAsNumber })} /> {preferences.opacity}%</label>
      <button type="button" className="button" onClick={() => update({ opacity: 100 })}>恢复不透明</button>
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      const parsed = CompanionPreferencesSchema.shape.bossKey.safeParse(key);
      setInvalid(!parsed.success);
      if (parsed.success) update({ bossKey: parsed.data, bossEnabled: true });
    }}>
      <label>老板键 <input value={key} maxLength={30} placeholder="Ctrl+Alt+F8" onChange={event => { setKey(event.target.value); setInvalid(false); }} /></label>
      <button type="submit" className="button">{preferences.bossEnabled ? "更新老板键" : "启用老板键"}</button>
      {preferences.bossEnabled && <button type="button" className="button" onClick={() => update({ bossEnabled: false })}>停用老板键</button>}
    </form>
    {invalid && <p role="alert">请填写带 Ctrl 或 Alt 的组合键，例如 Ctrl+Alt+F8。</p>}
    {!shortcutAvailable && <p role="alert">无法注册老板键。请换一组按键后重试。</p>}
  </section>;
}

export function CompanionReaderControls({ state: { preferences }, update }: Props) {
  return <div className="companion-reader-controls" aria-label="伴读窗口控制">
    <button type="button" className="icon-button" aria-label="窗口置顶" aria-pressed={preferences.pinned} onClick={() => update({ pinned: !preferences.pinned })} title="窗口置顶">
      <PushPin size={17} weight={preferences.pinned ? "fill" : "regular"} />
    </button>
    <button type="button" className="button" onClick={() => update({ minimal: !preferences.minimal })}>
      {preferences.minimal ? <><X size={15} />退出伴读</> : "伴读"}
    </button>
  </div>;
}
