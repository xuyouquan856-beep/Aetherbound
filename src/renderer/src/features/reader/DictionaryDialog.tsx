import { useEffect, useRef, useState } from "react";
import type {
  ReaderExtrasApi,
  DictionaryEntry,
} from "../../../../shared/reader-extras.js";

export function DictionaryDialog({
  api,
  initialWord,
  onClose,
}: {
  api: ReaderExtrasApi;
  initialWord: string;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [word, setWord] = useState(initialWord.slice(0, 200));
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [localCount, setLocalCount] = useState<number | null>(null);
  const [localMissing, setLocalMissing] = useState(false);
  useEffect(() => {
    let live = true;
    void api
      .dictionaryInfo?.()
      .then((value) => {
        if (live) setLocalCount(value.entries);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  const generation = useRef(0);
  useEffect(() => {
    dialog.current?.showModal();
    return () => {
      generation.current++;
      dialog.current?.close();
    };
  }, []);
  async function lookup(online: boolean) {
    if (!word.trim()) return;
    const request = ++generation.current;
    setBusy(true);
    setMessage("");
    setEntry(null);
    setLocalMissing(false);
    try {
      const result = await api.lookup(word.trim(), online);
      if (request !== generation.current) return;
      setEntry(result);
      if (!result) {
        if (online) setMessage("没有找到这个词的释义。");
        else setLocalMissing(true);
      }
    } catch {
      if (request === generation.current)
        setMessage("查询未完成，请检查词语、网络或词库后重试。");
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (initialWord.trim()) void lookup(false);
  }, []);
  return (
    <dialog
      ref={dialog}
      className="reader-note-dialog reader-dictionary-dialog"
      aria-label="词典"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>词典</h2>
        <button type="button" onClick={onClose}>
          返回阅读
        </button>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void lookup(false);
        }}
      >
        <input
          aria-label="查询词语"
          maxLength={200}
          value={word}
          onChange={(event) => {
            generation.current++;
            setBusy(false);
            setWord(event.target.value);
            setEntry(null);
            setLocalMissing(false);
            setMessage("");
          }}
          autoFocus
        />
        <button type="submit" disabled={busy || !word.trim()}>
          查本地词库
        </button>
      </form>
      <p className="reader-record-note">
        联网查询会将当前词语发送到 Dictionary API，返回英文释义。
      </p>
      {localCount === 0 && (
        <p className="reader-record-note">
          尚未配置本地词库。中文查询需要先在下方导入词库，英文可主动联网查询。
        </p>
      )}
      <button
        className="dictionary-secondary"
        type="button"
        disabled={busy || !/^[a-zA-Z][a-zA-Z '\-]{0,79}$/.test(word.trim())}
        onClick={() => void lookup(true)}
      >
        联网查英文
      </button>
      {busy && <p role="status">正在查词…</p>}
      {message && <p role="status">{message}</p>}
      {localMissing && localCount !== 0 && (
        <p role="status">
          {localCount === null
            ? "本地词库没有匹配条目。"
            : `已载入 ${localCount} 个本地词条，其中没有找到这个词。`}
        </p>
      )}
      {entry && (
        <article>
          <h3>
            {entry.word} <small>{entry.phonetic}</small>
          </h3>
          <p className="reader-record-note">
            {entry.source === "local"
              ? "本地词库"
              : "Dictionary API · 英文释义"}
          </p>
          <ol>
            {entry.definitions.map((definition, index) => (
              <li key={index}>{definition}</li>
            ))}
          </ol>
        </article>
      )}
      <details>
        <summary>管理本地词库</summary>
        <p>
          导入会替换现有本地词库，支持中文词语、英文和术语。词库随书库备份保存。
        </p>
        <p>JSON 格式示例</p>
        <pre>{'{"春风": ["春天的风"], "hello": "你好"}'}</pre>
        <p>最多 50000 个词条，文件大小不超过 10 MiB。</p>
        <button
          className="dictionary-secondary"
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const count = await api.importDictionary();
              if (count !== null) {
                setLocalCount(count);
                setLocalMissing(false);
                setMessage(`已导入 ${count} 个词条，可重新查询。`);
              }
            } catch {
              setMessage("词库导入失败，请检查 JSON 格式与文件大小。");
            } finally {
              setBusy(false);
            }
          }}
        >
          导入本地词库
        </button>
      </details>
    </dialog>
  );
}
