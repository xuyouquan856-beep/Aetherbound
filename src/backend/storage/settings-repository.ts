import type Database from "better-sqlite3";
import { DefaultTxtPreferences, TxtPreferencesSchema, type TxtPreferences } from "../../shared/txt-chapter-rule.js";
import { TxtEncodings, type TxtEncoding } from "../../shared/txt-encodings.js";
import {
  DefaultReaderShortcutProfile,
  DefaultReadingAppearance,
  ReaderShortcutProfileSchema,
  ReadingAppearanceSchema,
  ReducedMotionSchema,
  CompanionPreferencesSchema, DefaultCompanionPreferences, type CompanionPreferences,
  type ReaderShortcutProfileV1,
  type ReadingAppearance,
} from "../../shared/contracts.js";

export class SettingsRepository {
  constructor(private readonly db: Database.Database) {}

  private read(key: string): unknown {
    const row = this.db.prepare(
      "SELECT value_json FROM settings WHERE key=?",
    ).get(key) as { value_json: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value_json);
    } catch {
      return undefined;
    }
  }

  private write(key: string, value: unknown) {
    this.db.prepare(`INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  getAppearance(): ReadingAppearance {
    const parsed = ReadingAppearanceSchema.safeParse(this.read("readingAppearance"));
    return parsed.success ? parsed.data : DefaultReadingAppearance;
  }

  getReducedMotion(): boolean {
    return this.read("reducedMotion") === true;
  }

  getCompanion(): CompanionPreferences {
    const result = CompanionPreferencesSchema.safeParse(this.read("companionWindow"));
    return result.success ? result.data : DefaultCompanionPreferences;
  }

  saveCompanion(value: CompanionPreferences): CompanionPreferences {
    const parsed = CompanionPreferencesSchema.parse(value);
    this.write("companionWindow", parsed);
    return parsed;
  }

  saveReducedMotion(value: boolean): boolean {
    const valid = ReducedMotionSchema.parse(value);
    this.write("reducedMotion", valid);
    return valid;
  }

  saveAppearance(value: ReadingAppearance): ReadingAppearance {
    const valid = ReadingAppearanceSchema.parse(value);
    this.write("readingAppearance", valid);
    return valid;
  }

  getShortcuts(): ReaderShortcutProfileV1 {
    const parsed = ReaderShortcutProfileSchema.safeParse(this.read("readerShortcuts"));
    return parsed.success ? parsed.data : DefaultReaderShortcutProfile;
  }

  saveShortcuts(value: ReaderShortcutProfileV1): ReaderShortcutProfileV1 {
    const valid = ReaderShortcutProfileSchema.parse(value);
    this.write("readerShortcuts", valid);
    return valid;
  }

  getManagedFolderPath(): string | null {
    const value = this.read("librarianManagedFolder");
    return typeof value === "string" && value ? value : null;
  }

  getTxtEncoding(sourceRevision: string): TxtEncoding | undefined {
    const value = this.read(`txtEncoding:${sourceRevision}`);
    return TxtEncodings.find(encoding => encoding === value);
  }

  saveTxtEncoding(sourceRevision: string, encoding: TxtEncoding) {
    this.write(`txtEncoding:${sourceRevision}`, encoding);
  }

  getTxtPreferences(bookId?: string): TxtPreferences | null {
    const result = TxtPreferencesSchema.safeParse(this.read(bookId ? `txtPreferences:${bookId}` : "txtPreferences"));
    return result.success ? result.data : bookId ? null : DefaultTxtPreferences;
  }

  saveTxtPreferences(bookId: string | undefined, value: TxtPreferences | null) {
    const key = bookId ? `txtPreferences:${bookId}` : "txtPreferences";
    if (value === null) {
      this.db.prepare("DELETE FROM settings WHERE key=?").run(key);
      return;
    }
    this.write(key, TxtPreferencesSchema.parse(value));
  }

  saveManagedFolderPath(value: string) {
    this.write("librarianManagedFolder", value);
  }
}
