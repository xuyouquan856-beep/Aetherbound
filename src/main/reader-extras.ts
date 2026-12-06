import { dialog } from "electron";
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import type Database from "better-sqlite3";
import { ReadingAppearanceSchema } from "../shared/contracts.js";
import { FontEntrySchema, type DictionaryEntry, type FontEntry } from "../shared/reader-extras.js";
import { ReaderError } from "../shared/errors.js";
import { splitReadingTime } from "../backend/sessions/reading-analytics.js";

const run = promisify(execFile);
const PresetSchema = z.object({ name: z.string().min(1).max(40), appearance: ReadingAppearanceSchema }).strict();

export class ReaderExtrasService {
  private systemFonts: Promise<string[]> | null = null;
  private dictionary: Map<string, string[]> | null = null;
  private readonly onlineCache = new Map<string, DictionaryEntry>();
  constructor(private readonly db: Database.Database) {}

  private read(key: string): unknown {
    const json = this.db.prepare("SELECT value_json FROM settings WHERE key=?").pluck().get(key);
    try { return typeof json === "string" ? JSON.parse(json) : undefined; } catch { return undefined; }
  }
  private write(key: string, value: unknown) {
    this.db.prepare(`INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
      .run(key, JSON.stringify(value), new Date().toISOString());
  }
  private customFonts() { return z.array(FontEntrySchema).parse(this.read("readerCustomFonts") ?? []); }

  async fonts() {
    this.systemFonts ??= (async () => {
      if (process.platform === "win32") {
        const script = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; $fonts=New-Object System.Drawing.Text.InstalledFontCollection; ConvertTo-Json -Compress -InputObject @($fonts.Families | ForEach-Object { $_.Name })";
        const result = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024 });
        return z.array(z.string().max(200)).parse(JSON.parse(result.stdout.replace(/^\uFEFF/, "")));
      }
      const result = await run("fc-list", ["--format=%{family}\n"], { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
      return result.stdout.split(/[\r\n,]+/).filter(Boolean);
    })().catch(error => { this.systemFonts = null; throw error; });
    return { system: [...new Set(await this.systemFonts.catch(() => []))].sort((a, b) => a.localeCompare(b)), custom: this.customFonts() };
  }
  async importFont(): Promise<FontEntry | null> {
    const choice = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "字体文件", extensions: ["ttf", "otf", "woff", "woff2"] }] });
    const file = choice.filePaths[0];
    if (choice.canceled || !file) return null;
    const info = await stat(file);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new ReaderError("INVALID_REQUEST", "请选择不超过 32 MiB 的字体文件。");
    const bytes = await readFile(file);
    if (bytes.byteLength < 12) throw new ReaderError("INVALID_REQUEST", "字体文件不完整。");
    const signature = bytes.subarray(0, 4).toString("latin1");
    if (!["\x00\x01\x00\x00", "OTTO", "wOFF", "wOF2", "true"].includes(signature)) throw new ReaderError("INVALID_REQUEST", "字体文件格式无效。");
    if (signature === "wOFF" || signature === "wOF2") {
      if (bytes.length < (signature === "wOFF" ? 44 : 48) || bytes.readUInt32BE(8) !== bytes.length) throw new ReaderError("INVALID_REQUEST", "字体文件长度无效。");
    } else {
      const count = bytes.readUInt16BE(4);
      if (!count || count > 4096 || 12 + count * 16 > bytes.length) throw new ReaderError("INVALID_REQUEST", "字体表不完整。");
      for (let index = 0; index < count; index++) {
        const offset = bytes.readUInt32BE(12 + index * 16 + 8);
        const length = bytes.readUInt32BE(12 + index * 16 + 12);
        if (offset + length > bytes.length) throw new ReaderError("INVALID_REQUEST", "字体表超出文件范围。");
      }
    }
    const entry = { id: randomUUID(), name: basename(file).slice(0, 200) };
    const fonts = this.customFonts();
    if (fonts.length >= 30) throw new ReaderError("INVALID_REQUEST", "已导入 30 个字体，请先移除不再使用的字体。");
    this.db.transaction(() => {
      this.write(`readerFont:${entry.id}`, bytes.toString("base64"));
      this.write("readerCustomFonts", [...fonts, entry]);
    })();
    return entry;
  }
  removeFont(id: string) {
    this.db.transaction(() => {
      this.write("readerCustomFonts", this.customFonts().filter(font => font.id !== id));
      this.db.prepare("DELETE FROM settings WHERE key=?").run(`readerFont:${id}`);
    })();
  }
  fontResponse(request: Request) {
    try {
      const url = new URL(request.url);
      const id = z.string().uuid().parse(url.pathname.slice(1));
      if (url.hostname !== "font" || url.search || url.hash || url.username || url.password || !["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 404 });
      const encoded = this.read(`readerFont:${id}`);
      if (typeof encoded !== "string") return new Response(null, { status: 404 });
      return new Response(request.method === "HEAD" ? null : Buffer.from(encoded, "base64"), { headers: {
        "Content-Type": "application/octet-stream", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
      } });
    } catch { return new Response(null, { status: 404 }); }
  }

  async importDictionary() {
    const choice = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "JSON 词库", extensions: ["json"] }] });
    const file = choice.filePaths[0];
    if (choice.canceled || !file) return null;
    if ((await stat(file)).size > 10 * 1024 * 1024) throw new ReaderError("INVALID_REQUEST", "词库不能超过 10 MiB。");
    const definition = z.string().trim().min(1).max(4000);
    const parsed = z.record(z.string().trim().min(1).max(200), z.union([definition, z.array(definition).min(1).max(30)])).parse(JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, "")));
    if (Object.keys(parsed).length > 50_000) throw new ReaderError("INVALID_REQUEST", "词库不能超过 50000 个词条。");
    this.write("readerDictionary", parsed);
    this.dictionary = null;
    return Object.keys(parsed).length;
  }
  dictionaryInfo() { return { entries: Object.keys(this.read("readerDictionary") ?? {}).length }; }
  async lookup(word: string, online: boolean): Promise<DictionaryEntry | null> {
    const key = word.normalize("NFKC").trim().toLocaleLowerCase();
    if (!this.dictionary) this.dictionary = new Map(Object.entries(this.read("readerDictionary") ?? {}).map(([term, definitions]) => [term.normalize("NFKC").trim().toLocaleLowerCase(), typeof definitions === "string" ? [definitions] : definitions as string[]]));
    const local = this.dictionary.get(key);
    if (local && !online) return { word, phonetic: "", definitions: local, source: "local" };
    if (!online) return null;
    if (!/^[a-zA-Z][a-zA-Z '\-]{0,79}$/.test(word)) throw new ReaderError("INVALID_REQUEST", "联网词典目前支持英文单词，请使用本地词库查询其他词语。");
    if (this.onlineCache.has(key)) return this.onlineCache.get(key)!;
    const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (response.status === 404) return null;
    if (!response.ok) throw new ReaderError("FILE_NOT_READABLE", "词典服务暂时不可用。");
    const reader = response.body?.getReader();
    if (!reader) return null;
    let text = "";
    let size = 0;
    const decoder = new TextDecoder();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 512 * 1024) throw new Error("Dictionary response exceeds limit");
        text += decoder.decode(chunk.value, { stream: true });
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const data = z.array(z.object({ phonetic: z.string().optional(), meanings: z.array(z.object({ definitions: z.array(z.object({ definition: z.string() })) })) })).parse(JSON.parse(text));
    const entry: DictionaryEntry = { word, phonetic: (data[0]?.phonetic ?? "").slice(0, 200), definitions: data.flatMap(item => item.meanings.flatMap(meaning => meaning.definitions.map(item => item.definition.slice(0, 4000)))).slice(0, 30), source: "online" };
    if (this.onlineCache.size >= 200) this.onlineCache.delete(this.onlineCache.keys().next().value!);
    this.onlineCache.set(key, entry);
    return entry;
  }

  recordTime(bookId: string, sessionId: string, seconds: number) {
    const session = this.db.prepare("SELECT state, ended_at FROM reading_sessions WHERE id=? AND book_id=?").get(sessionId, bookId) as { state: string; ended_at: string | null } | undefined;
    if (!session || (session.state !== "open" && session.state !== "closed")) return;
    const end = new Date(session.ended_at ?? Date.now());
    this.db.transaction(() => {
      const cursorKey = `readingTimeCursor:${sessionId}`;
      const previous = z.number().nonnegative().parse(this.read(cursorKey) ?? 0);
      if (seconds <= previous) return;
      for (const day of splitReadingTime(end, Math.min(60, seconds - previous))) {
        const key = `readingTime:${day.date}`;
        const values = Object.assign(Object.create(null) as Record<string, number>, z.record(z.string(), z.number().nonnegative()).parse(this.read(key) ?? {}));
        values[bookId] = (values[bookId] ?? 0) + day.seconds;
        this.write(key, values);
      }
      this.write(cursorKey, seconds);
    })();
  }
  statistics(bookId?: string) {
    const rows = this.db.prepare("SELECT key,value_json FROM settings WHERE key GLOB 'readingTime:*' ORDER BY key").all() as { key: string; value_json: string }[];
    let totalSeconds = 0;
    let bookSeconds = 0;
    const days = rows.map(row => {
      const values = z.record(z.string(), z.number().nonnegative()).parse(JSON.parse(row.value_json));
      const seconds = Object.values(values).reduce((sum, value) => sum + value, 0);
      totalSeconds += seconds;
      bookSeconds += bookId ? values[bookId] ?? 0 : 0;
      return { date: row.key.slice(12), seconds };
    });
    const characters = bookId ? this.db.prepare(`SELECT sum(u.char_count) FROM book_text_units u
      JOIN book_index_state i ON i.book_id=u.book_id AND i.state='ready'
      JOIN book_sources s ON s.book_id=u.book_id AND s.source_revision=i.source_revision AND s.availability_status='available'
      WHERE u.book_id=? AND s.source_revision=(SELECT source_revision FROM book_sources WHERE book_id=u.book_id ORDER BY verified_at DESC,id ASC LIMIT 1)`)
      .pluck().get(bookId) as number | null : null;
    return { totalSeconds, bookSeconds, characters, days: days.slice(-7) };
  }
  presets() { return z.array(PresetSchema).parse(this.read("readingPresets") ?? []); }
  savePreset(name: string, appearance: z.infer<typeof ReadingAppearanceSchema>) {
    const current = this.presets().filter(preset => preset.name !== name);
    if (current.length >= 12) throw new ReaderError("INVALID_REQUEST", "最多保存 12 套排版预设。");
    this.write("readingPresets", [...current, { name, appearance }]);
  }
  removePreset(name: string) { this.write("readingPresets", this.presets().filter(preset => preset.name !== name)); }
}
