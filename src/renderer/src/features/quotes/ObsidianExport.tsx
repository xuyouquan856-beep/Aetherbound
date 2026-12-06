import { useRef, useState } from "react";
import { ObsidianHandoffRequestSchema } from "../../../../shared/reading-records.js";
import { parsePublicReaderError } from "../../errors/public-error.js";

type Destination = { vault: string; file: string };
type Props = {
  recordId: string;
  send(request: Destination & { id: string }): Promise<void>;
};

const DestinationKey = "aetherbound.obsidian.destination";
const DefaultDestination: Destination = { vault: "", file: "Aetherbound 摘录.md" };

function savedDestination(): Destination {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(DestinationKey) ?? "null");
    if (value && typeof value === "object" && "vault" in value && "file" in value
      && typeof value.vault === "string" && typeof value.file === "string"
      && value.vault.trim() && value.file.trim()) return { vault: value.vault, file: value.file };
  } catch { /* The current session can still send to a manually entered destination. */ }
  return DefaultDestination;
}

export function ObsidianExport({ recordId, send }: Props) {
  const [destination, setDestination] = useState(savedDestination);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; error: boolean } | null>(null);
  const sending = useRef(false);

  async function sendQuote() {
    const vault = destination.vault.trim();
    const file = destination.file.trim();
    if (sending.current || !vault || !file) return;
    const parsed = ObsidianHandoffRequestSchema.safeParse({ id: recordId, vault, file });
    if (!parsed.success) {
      setStatus({ message: "请填写资料库名称和资料库内的 .md 笔记路径。", error: true });
      return;
    }
    sending.current = true;
    setBusy(true);
    setStatus(null);
    try {
      await send(parsed.data);
      const saved = { vault, file };
      setDestination(saved);
      try { localStorage.setItem(DestinationKey, JSON.stringify(saved)); } catch { /* Best effort. */ }
      setEditing(false);
      setStatus({ message: "已交给 Obsidian，请在 Obsidian 中查看。", error: false });
    } catch (error) {
      const tooLong = parsePublicReaderError(error).code === "OBSIDIAN_NOTE_TOO_LONG";
      setStatus({
        message: tooLong ? "摘录过长，请复制 Markdown 后粘贴到笔记。" : "无法打开 Obsidian。请检查安装和目标笔记路径。",
        error: true,
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <section className="quote-obsidian" aria-label="Obsidian 发送">
    {editing ? (
      <form onSubmit={event => { event.preventDefault(); void sendQuote(); }}>
        <label>资料库名称或 ID<input required maxLength={200} value={destination.vault}
          onChange={event => setDestination({ ...destination, vault: event.target.value })} /></label>
        <label>笔记路径<input required maxLength={300} value={destination.file}
          onChange={event => setDestination({ ...destination, file: event.target.value })} /></label>
        <button className="button button--primary" type="submit" disabled={busy}>{busy ? "正在发送…" : "确认发送"}</button>
        <button className="button" type="button" disabled={busy} onClick={() => { setDestination(savedDestination()); setEditing(false); }}>取消</button>
      </form>
    ) : (
      <div className="quote-modal__actions">
        <button type="button" disabled={busy} onClick={() => {
          if (destination.vault) void sendQuote();
          else setEditing(true);
        }}>{busy ? "正在发送…" : "发送到 Obsidian"}</button>
        {destination.vault && <button type="button" disabled={busy} onClick={() => setEditing(true)}>更改发送位置</button>}
      </div>
    )}
    {status && <p className={status.error ? undefined : "reader-action-toast"} role={status.error ? "alert" : "status"}>{status.message}</p>}
  </section>;
}
