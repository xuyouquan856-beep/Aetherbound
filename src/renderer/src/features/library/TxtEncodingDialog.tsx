import { useEffect, useState } from "react";
import { TxtEncodings, type TxtEncoding } from "../../../../shared/txt-encodings.js";
import { LibraryDialog } from "../shell/LibraryDialog.js";

const labels: Record<TxtEncoding, string> = {
  "utf-8": "UTF-8",
  gb18030: "GB18030 / GBK",
  big5: "Big5（繁体中文）",
  shift_jis: "Shift_JIS（日文）",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

export function TxtEncodingDialog({ fileName, preview, onImport, onClose }: {
  fileName: string;
  preview(encoding: TxtEncoding): Promise<string>;
  onImport(encoding: TxtEncoding): Promise<void>;
  onClose(): void;
}) {
  const [encoding, setEncoding] = useState<TxtEncoding>("gb18030");
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void preview(encoding).then(value => {
      if (current) setText(value);
    }, () => {
      if (current) setError("无法预览此文件。请重新选择一个可读取的 TXT。");
    });
    return () => { current = false; };
  }, [encoding, preview]);

  return <LibraryDialog className="confirmation-dialog txt-encoding-dialog" labelledBy="txt-encoding-title"
    onDismiss={onClose} dismissible={!saving}>
    <h2 id="txt-encoding-title">选择 TXT 编码</h2>
    <p>{fileName}</p>
    <label>文件编码 <select value={encoding} data-dialog-focus disabled={saving} onChange={event => {
      setText(null);
      setError("");
      setEncoding(event.target.value as TxtEncoding);
    }}>
      {TxtEncodings.map(value => <option key={value} value={value}>{labels[value]}</option>)}
    </select></label>
    <pre aria-label="正文预览" tabIndex={0}>{text ?? (error ? "" : "正在读取预览…")}</pre>
    {error && <p role="alert">{error}</p>}
    <div className="confirmation-dialog__actions">
      <button type="button" className="button" disabled={saving} onClick={onClose}>取消</button>
      <button type="button" className="button button--primary" disabled={saving || text === null}
        onClick={() => {
          setSaving(true);
          setError("");
          void onImport(encoding).then(onClose, () => {
            setError("导入失败。请检查源文件是否仍可读取。");
            setSaving(false);
          });
        }}>{saving ? "正在导入…" : "按此编码导入"}</button>
    </div>
  </LibraryDialog>;
}
