import { useEffect, useState } from "react";
import type { ReaderApi } from "../../../../shared/contracts.js";
import type { SyncConfiguration, SyncStatus } from "../../../../shared/sync.js";

const options = { includeReading: true, includeFiles: false };
const modes = [
  ["off", "关闭"], ["webdav", "WebDAV"], ["local", "本地同步目录"],
] as const;
const presets = [
  ["坚果云", "https://dav.jianguoyun.com/dav/", "填账号邮箱与第三方应用密码。"],
  ["OpenList / AList", "http://127.0.0.1:5244/dav/", "用于挂载夸克、百度网盘等，可追加挂载子路径。"],
  ["自定义 WebDAV", "", "输入 NAS 或 WebDAV 网关的服务器地址。"],
] as const;

export function SyncSettings({ api }: { api: NonNullable<ReaderApi["sync"]> }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [config, setConfig] = useState<SyncConfiguration>({ mode: "off", ...options });
  const [password, setPassword] = useState<string>();
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api.get().then(value => {
      if (active) { setStatus(value); setConfig(value.config); }
    }).catch(() => { if (active) setError("无法读取同步设置。"); });
    const unsubscribe = api.onUpdated(() => {
      void api.get().then(value => { if (active) setStatus(value); }).catch(() => {});
    });
    return () => { active = false; unsubscribe(); };
  }, [api]);

  function changeMode(mode: SyncConfiguration["mode"]) {
    setHint("");
    setPassword(undefined);
    if (status?.config.mode === mode) setConfig(status.config);
    else if (mode === "webdav") setConfig({ mode, address: "", directory: "AetherboundSync", username: "",
      includeReading: config.includeReading, includeFiles: config.includeFiles });
    else if (mode === "local") setConfig({ mode, folder: "", includeReading: config.includeReading, includeFiles: config.includeFiles });
    else setConfig({ mode, includeReading: config.includeReading, includeFiles: config.includeFiles });
  }

  async function chooseFolder() {
    setError("");
    try {
      const folder = await api.chooseFolder();
      if (folder) setConfig(current => current.mode === "local" ? { ...current, folder } : current);
    } catch { setError("无法选择该目录，请另选一个本地同步目录。"); }
  }

  async function submit(action: "save" | "test" | "run") {
    setBusy(true);
    setError("");
    try {
      const saved = await api.save({ config, ...(password !== undefined && { password }) });
      setStatus(saved);
      if (saved.state === "error" || saved.state === "running") return;
      setPassword(undefined);
      if (action !== "save") setStatus(await api[action]());
    } catch { setError("无法保存同步设置，请检查地址和必填项。"); }
    finally { setBusy(false); }
  }

  const incomplete = config.mode === "local" ? !config.folder : config.mode === "webdav" && !config.address.trim();
  const passwordSaved = status?.hasPassword && status.config.mode === "webdav"
    && config.mode === "webdav" && status.config.address === config.address && status.config.username === config.username;
  return (
    <section className="library-backup sync-settings" aria-labelledby="sync-settings-title">
      <h2 id="sync-settings-title">跨设备同步</h2>
      <form onSubmit={event => { event.preventDefault(); void submit("save"); }}>
        <fieldset disabled={busy || !status}>
          <legend>同步方式</legend>
          <div className="sync-settings__choices">
            {modes.map(([mode, label]) => <label key={mode}>
              <input type="radio" name="sync-mode" checked={mode === config.mode} onChange={() => changeMode(mode)} />{label}
            </label>)}
          </div>
        </fieldset>
        {config.mode === "webdav" && <>
          <div className="library-backup__actions">
            {presets.map(([label, address, tip]) => <button key={label} className="button" type="button" disabled={busy}
              onClick={() => { setConfig({ ...config, address }); setHint(tip); }}>{label}</button>)}
          </div>
          {hint && <p>{hint}</p>}
          <fieldset className="sync-settings__fields" disabled={busy}>
            <legend className="visually-hidden">WebDAV 配置</legend>
            <label>服务器地址<input required type="url" value={config.address} onChange={event => setConfig({ ...config, address: event.target.value })} /></label>
            <label>远端同步子目录<input maxLength={512} value={config.directory} onChange={event => setConfig({ ...config, directory: event.target.value })} /></label>
            <label>用户名<input autoComplete="username" maxLength={256} value={config.username} onChange={event => setConfig({ ...config, username: event.target.value })} /></label>
            <label>密码<input type="password" autoComplete="new-password" maxLength={2048} value={password ?? ""}
              placeholder={passwordSaved && password === undefined ? "已加密保存" : "输入密码或应用专用密码"}
              onChange={event => setPassword(event.target.value)} /></label>
            {passwordSaved && <button className="text-action" type="button" onClick={() => { setPassword(""); setHint("请输入新密码。留空保存会清除已保存的密码。"); }}>重设密码</button>}
          </fieldset>
        </>}
        {config.mode === "local" && <div className="library-backup__actions">
          <button className="button" type="button" disabled={busy} onClick={() => void chooseFolder()}>选择目录</button>
          <span className="sync-settings__path">{config.folder || "尚未选择目录"}</span>
        </div>}
        {config.mode !== "off" && <fieldset disabled={busy}>
          <legend>同步内容</legend>
          <label><input type="checkbox" checked={config.includeReading}
            onChange={event => setConfig({ ...config, includeReading: event.target.checked })} />同步阅读进度、书签、摘录与统计</label>
          <label><input type="checkbox" checked={config.includeFiles}
            onChange={event => setConfig({ ...config, includeFiles: event.target.checked })} />同步原书文件</label>
          <p>坚果云免费版建议关闭原书同步。仅同步元数据时，多数增量每次仅数 KB。</p>
        </fieldset>}
        <div className="library-backup__actions">
          <button type="submit" className="button" disabled={busy || !status || incomplete}>保存同步设置</button>
          <button type="button" className="button" disabled={busy || !status || config.mode === "off" || incomplete} onClick={() => void submit("test")}>测试连接</button>
          <button type="button" className="button button--primary" disabled={busy || !status || config.mode === "off" || incomplete} onClick={() => void submit("run")}>立即同步</button>
        </div>
      </form>
      <p className="library-backup__status" role="status">
        {error || (busy ? "正在处理同步请求…" : status?.message || (config.mode === "off" ? "同步已关闭。" : "等待同步。"))}
        {status?.lastSyncAt && <> · 上次同步 {new Date(status.lastSyncAt).toLocaleString()}</>}
      </p>
    </section>
  );
}
