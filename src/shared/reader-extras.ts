import { z } from "zod";
import type { ReadingAppearance } from "./contracts.js";

export const FontEntrySchema = z.object({ id: z.string().uuid(), name: z.string().max(200) }).strict();
export type FontEntry = z.infer<typeof FontEntrySchema>;
export const DictionaryEntrySchema = z.object({
  word: z.string().max(200), phonetic: z.string().max(200),
  definitions: z.array(z.string().max(4000)).max(30), source: z.enum(["local", "online"]),
}).strict();
export type DictionaryEntry = z.infer<typeof DictionaryEntrySchema>;
export const IndexOverviewSchema = z.object({ ready: z.number(), pending: z.number(), error: z.number(), total: z.number() }).strict();
export type IndexOverview = z.infer<typeof IndexOverviewSchema>;
export const ReadingStatisticsSchema = z.object({
  totalSeconds: z.number(), bookSeconds: z.number(), characters: z.number().nullable(),
  days: z.array(z.object({ date: z.string(), seconds: z.number() }).strict()),
}).strict();
export type ReadingStatistics = z.infer<typeof ReadingStatisticsSchema>;
export interface ReaderExtrasApi {
  indexOverview(): Promise<IndexOverview>;
  retryIndex(): Promise<void>;
  fonts(): Promise<{ system: string[]; custom: FontEntry[] }>;
  importFont(): Promise<FontEntry | null>;
  removeFont(id: string): Promise<void>;
  lookup(word: string, online?: boolean): Promise<DictionaryEntry | null>;
  importDictionary(): Promise<number | null>;
  dictionaryInfo?(): Promise<{ entries: number }>;
  statistics(bookId?: string): Promise<ReadingStatistics>;
  recordTime(bookId: string, sessionId: string, seconds: number): Promise<void>;
  presets(): Promise<Array<{ name: string; appearance: ReadingAppearance }>>;
  savePreset(name: string, appearance: ReadingAppearance): Promise<void>;
  removePreset(name: string): Promise<void>;
}
export const extrasChannels = {
  overview: "reader:extras:index", retry: "reader:extras:retryIndex", fonts: "reader:extras:fonts",
  importFont: "reader:extras:importFont", lookup: "reader:extras:lookup", importDictionary: "reader:extras:importDictionary",
  removeFont: "reader:extras:removeFont",
  dictionaryInfo: "reader:extras:dictionaryInfo",
  statistics: "reader:extras:statistics", recordTime: "reader:extras:recordTime", presets: "reader:extras:presets",
  savePreset: "reader:extras:savePreset", removePreset: "reader:extras:removePreset",
};
