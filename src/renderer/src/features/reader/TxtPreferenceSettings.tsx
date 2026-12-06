import { useEffect, useState, type FormEvent } from "react";
import { DefaultTxtPreferences, TxtPreferencesSchema, type TxtPreferences } from "../../../../shared/txt-chapter-rule.js";

export function TxtPreferenceSettings({ bookId }: { bookId?: string }) {
  const api = window.readerApi?.settings;
  const [draft, setDraft] = useState<TxtPreferences | null>(null);
  const [inherit, setInherit] = useState(false);
  const [rules, setRules] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    if (api?.getTxtPreferences) void (async () => {
      try {
        const stored = await api.getTxtPreferences!(bookId);
        const value = stored ?? (bookId ? await api.getTxtPreferences!() : null) ?? DefaultTxtPreferences;
        if (!active) return;
        setDraft(value);
        setInherit(Boolean(bookId && !stored));
        setRules(value.cleanup.replacements.map(({ from, to }) => `${from} => ${to}`).join("\n"));
      } catch {
        if (active) setStatus("无法加载 TXT 设置。");
      }
    })();
    return () => { active = false; };
  }, [api, bookId]);

  if (!api?.getTxtPreferences || !api.saveTxtPreferences) return null;
  if (!draft) return status ? <p role="status">{status}</p> : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !api?.saveTxtPreferences || saving) return;
    let value: TxtPreferences | null = null;
    if (!inherit) {
      const replacements = [];
      for (const line of rules.split("\n").filter(line => line.trim())) {
        const separator = line.indexOf(" => ");
        if (separator <= 0) {
          setStatus("每行替换规则应使用「原文 => 新文本」，删除时将新文本留空。");
          return;
        }
        replacements.push({ from: line.slice(0, separator), to: line.slice(separator + 4) });
      }
      const result = TxtPreferencesSchema.safeParse({ ...draft, cleanup: { ...draft.cleanup, replacements } });
      if (!result.success) {
        setStatus("请检查正则语法和规则长度。分章正则最多 256 字符，替换规则最多 32 条，每项最多 256 字符。");
        return;
      }
      value = result.data;
    }
    setSaving(true);
    try {
      await api.saveTxtPreferences(bookId, value);
      setStatus("TXT 设置已保存，重新打开书籍后生效。");
    } catch {
      setStatus("无法保存 TXT 设置。");
    } finally {
      setSaving(false);
    }
  }

  return <form className="book-details-section" onSubmit={event => void save(event)}>
    <h3>{bookId ? "本书 TXT 分章与清洗" : "TXT 默认分章与清洗"}</h3>
    {bookId && <label><input type="checkbox" checked={inherit} onChange={event => setInherit(event.target.checked)} />使用全局 TXT 设置</label>}
    <fieldset disabled={inherit || saving} className="appearance-form">
      <label>分章预设 <select value={draft.rule.preset} onChange={event => setDraft({ ...draft, rule: { ...draft.rule, preset: event.target.value as TxtPreferences["rule"]["preset"] } })}>
        <option value="default">通用章节</option>
        <option value="traditional">繁体章节</option>
        <option value="numbered">数字序号</option>
      </select></label>
      <label>自定义分章正则 <input maxLength={256} value={draft.rule.expression ?? ""} onChange={event => setDraft({ ...draft, rule: { ...draft.rule, expression: event.target.value || undefined } })} /></label>
      <label><input type="checkbox" checked={draft.cleanup.removeControls} onChange={event => setDraft({ ...draft, cleanup: { ...draft.cleanup, removeControls: event.target.checked } })} />清理不可见控制字符</label>
      <label>简繁转换 <select value={draft.cleanup.script} onChange={event => setDraft({ ...draft, cleanup: { ...draft.cleanup, script: event.target.value as TxtPreferences["cleanup"]["script"] } })}>
        <option value="original">原文</option>
        <option value="simplified">转简体</option>
        <option value="traditional">转繁体</option>
      </select></label>
      <label><input type="checkbox" checked={draft.cleanup.replacementsEnabled} onChange={event => setDraft({ ...draft, cleanup: { ...draft.cleanup, replacementsEnabled: event.target.checked } })} />启用文本替换</label>
      <label>文本替换规则（每行一条） <textarea rows={3} maxLength={16640} placeholder="原文 => 新文本" value={rules} onChange={event => setRules(event.target.value)} /></label>
    </fieldset>
    <button className="button" type="submit" disabled={saving}>保存 TXT 设置</button>
    <p role="status">{status}</p>
  </form>;
}
