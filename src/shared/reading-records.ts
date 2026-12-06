import { z } from "zod";
import { ReadingLocationSchema } from "./contracts.js";
import { TagSchema, TagsSchema } from "./tags.js";
export { parseTagsInput as parseRecordTagsInput } from "./tags.js";

export const ReadingRecordKindSchema = z.enum(["bookmark", "highlight", "note", "quote"]);
export const ReadingRecordColorSchema = z.enum(["cyan", "yellow", "pink", "green", "purple"]);
export type ReadingRecordColor = z.infer<typeof ReadingRecordColorSchema>;
export const RecordPalette: Record<ReadingRecordColor, { label: string; hex: string }> = {
  cyan: { label: "冰蓝", hex: "#44cfda" },
  yellow: { label: "浅金", hex: "#ffde55" },
  pink: { label: "樱粉", hex: "#f784b9" },
  green: { label: "青绿", hex: "#70cf8b" },
  purple: { label: "淡紫", hex: "#a78be8" },
};


export const SaveReadingRecordSchema = z.object({
  id: z.string().uuid().optional(),
  kind: ReadingRecordKindSchema,
  bookId: z.string().min(1).max(128).nullable(),
  bookTitle: z.string().max(500),
  author: z.string().max(500).nullable(),
  text: z.string().max(100_000),
  excerpt: z.string().max(220).optional(),
  sourceUrl: z.string().max(2048).refine((value) => {
    if (!value) return true;
    try { return ["http:", "https:"].includes(new URL(value).protocol); }
    catch { return false; }
  }, "Expected an HTTP(S) URL or empty string").optional(),
  note: z.string().max(100_000),
  color: ReadingRecordColorSchema,
  tags: TagsSchema.optional(),
  location: ReadingLocationSchema.nullable(),
  endLocation: ReadingLocationSchema.nullable().optional(),
  enabled: z.boolean(),
  pinned: z.boolean(),
}).strict();
export type SaveReadingRecord = z.input<typeof SaveReadingRecordSchema>;

export const ReadingRecordSchema = SaveReadingRecordSchema.extend({
  excerpt: SaveReadingRecordSchema.shape.excerpt.unwrap().default(""),
  sourceUrl: SaveReadingRecordSchema.shape.sourceUrl.unwrap().default(""),
  id: z.string().uuid(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();
export type ReadingRecord = z.infer<typeof ReadingRecordSchema>;

/** The latest explicit edit wins; a thought breaks ties between legacy duplicates. */
export function compareAnnotationVersions(a: Pick<ReadingRecord,"id"|"note"|"updatedAt">, b: Pick<ReadingRecord,"id"|"note"|"updatedAt">) {
  return b.updatedAt.localeCompare(a.updatedAt) || Number(Boolean(b.note.trim()))-Number(Boolean(a.note.trim())) || b.id.localeCompare(a.id);
}

const RecordFilterSchema = z.object({
  bookId: z.string().min(1).max(128).optional(),
  kind: ReadingRecordKindSchema.optional(),
  color: ReadingRecordColorSchema.optional(),
  tag: TagSchema.optional(),
}).strict();
export const ListReadingRecordsSchema = z.union([RecordFilterSchema, z.object({
  bookId: z.string().min(1).max(128),
  relatedText: z.string().trim().min(1).max(100),
}).strict()]);
export type ListReadingRecords = z.infer<typeof ListReadingRecordsSchema>;
export const RemoveReadingRecordSchema = z.object({ id: z.string().uuid(), includeAnchorGroup: z.boolean().optional() }).strict();

export const ObsidianHandoffRequestSchema = z.object({
  id: z.string().uuid(),
  vault: z.string().trim().min(1).max(200).refine(value => !/[\u0000-\u001f]/.test(value)),
  file: z.string().trim().min(1).max(300).refine(value =>
    value.toLowerCase().endsWith(".md") && value.split("/").every(segment =>
      segment.length > 0 && !segment.startsWith(".") && !/[ .]$/.test(segment)
      && !/[<>:"\\|?*\u0000-\u001f]/.test(segment),
    ), "Expected a vault-relative Markdown path"),
}).strict();
export type ObsidianHandoffRequest = z.infer<typeof ObsidianHandoffRequestSchema>;

export type ReadingRecordsApi = {
  list(filter?: ListReadingRecords): Promise<ReadingRecord[]>;
  save(input: SaveReadingRecord): Promise<ReadingRecord>;
  remove(request: z.infer<typeof RemoveReadingRecordSchema>): Promise<void>;
  sendToObsidian?(request: ObsidianHandoffRequest): Promise<void>;
};
