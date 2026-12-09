import { z } from "zod";
import { BookFormats } from "./book-formats.js";
import { ReadingAppearanceSchema, ReadingLocationSchema } from "./contracts.js";
import { ReadingRecordSchema } from "./reading-records.js";
import { TagsSchema } from "./tags.js";
import { TxtPreferencesSchema } from "./txt-chapter-rule.js";

export const SyncDeviceIdSchema = z.uuid();
export const SyncTimestampSchema = z.iso.datetime({ precision: 3 });
export const SyncMonthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
export const SyncBookHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const Location = z.lazy(() => ReadingLocationSchema);

export const SyncManifestSchema = z.object({
  schemaVersion: z.literal(1),
  devices: z.array(z.object({
    deviceId: SyncDeviceIdSchema,
    name: z.string().min(1).max(128),
    lastSyncAt: SyncTimestampSchema,
  }).strict()).max(1024),
}).strict();

export const SyncBookMetadataSchema = z.object({
  schemaVersion: z.literal(1),
  bookHash: SyncBookHashSchema,
  format: z.enum(BookFormats),
  title: z.string().min(1).max(500),
  author: z.string().max(500).nullable(),
  series: z.string().max(500).nullable(),
  tags: TagsSchema,
  collections: z.array(z.string().min(1).max(80)).max(2000),
  readingState: z.enum(["unread", "reading", "finished"]),
  overrides: z.object({
    keepTitle: z.boolean(),
    keepAuthor: z.boolean(),
  }).strict().nullable(),
}).strict();

export const PortableAppearanceFields = {
  theme: true, fontFamily: true, fontSize: true, fontWeight: true, textAlign: true,
  wordSpacing: true, epubStyle: true, overridePublisherFonts: true, overridePublisherColors: true,
  overridePublisherSpacing: true, readingSpeed: true, showReadingStatus: true, lineHeight: true,
  measure: true, brightness: true, epubFlow: true, epubColumns: true, txtFlow: true,
  txtColumns: true, paragraphSpacing: true, firstLineIndent: true, letterSpacing: true,
} as const;
const Appearance = z.lazy(() => ReadingAppearanceSchema.pick(PortableAppearanceFields).strict());
const PortableRecord = z.lazy(() => ReadingRecordSchema.omit({ bookId: true }).strict());
const common = {
  schemaVersion: z.literal(1),
  operationId: z.uuid(),
  deviceId: SyncDeviceIdSchema,
  updatedAt: SyncTimestampSchema,
};
export const SyncOperationSchema = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("book"), value: SyncBookMetadataSchema }).strict(),
  z.object({ ...common, kind: z.literal("progress"), bookHash: SyncBookHashSchema, location: Location }).strict(),
  z.object({
    ...common, kind: z.literal("record"), bookHash: SyncBookHashSchema.nullable(), id: z.uuid(),
    deletedAt: SyncTimestampSchema.nullable(), value: PortableRecord.nullable(),
  }).strict(),
  z.object({
    ...common, kind: z.literal("session"), bookHash: SyncBookHashSchema, id: z.uuid(),
    startedAt: SyncTimestampSchema, endedAt: SyncTimestampSchema, state: z.enum(["closed", "recovered", "abandoned"]),
  }).strict(),
  z.object({ ...common, kind: z.literal("appearance"), value: Appearance }).strict(),
  z.object({ ...common, kind: z.literal("presets"), value: z.array(z.object({
    name: z.string().min(1).max(40), appearance: Appearance,
  }).strict()).max(100) }).strict(),
  z.object({ ...common, kind: z.literal("txt"), bookHash: SyncBookHashSchema.nullable(), value: z.lazy(() => TxtPreferencesSchema).nullable() }).strict(),
]).superRefine((operation, context) => {
  if (operation.kind === "record" && (operation.deletedAt ? operation.value !== null : operation.value?.id !== operation.id)) {
    context.addIssue({ code: "custom", message: "Invalid reading record or tombstone" });
  }
  if (operation.kind === "session" && operation.endedAt < operation.startedAt) {
    context.addIssue({ code: "custom", message: "Session ends before it starts" });
  }
});
export type SyncOperation = z.infer<typeof SyncOperationSchema>;
export type SyncManifest = z.infer<typeof SyncManifestSchema>;

const SyncOptions = { includeReading: z.boolean(), includeFiles: z.boolean() };
export const SyncConfigurationSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off"), ...SyncOptions }).strict(),
  z.object({ mode: z.literal("local"), folder: z.string().min(1).max(2048), ...SyncOptions }).strict(),
  z.object({
    mode: z.literal("webdav"), address: z.url({ protocol: /^https?$/ }).max(2048),
    directory: z.string().trim().max(512), username: z.string().max(256), ...SyncOptions,
  }).strict(),
]);
export const SaveSyncConfigurationSchema = z.object({
  config: SyncConfigurationSchema, password: z.string().max(2048).optional(),
}).strict();
export const SyncStatusSchema = z.object({
  config: SyncConfigurationSchema, hasPassword: z.boolean(),
  state: z.enum(["idle","running","success","error"]),
  lastSyncAt: SyncTimestampSchema.nullable(), message: z.string().max(200),
}).strict();
export type SyncConfiguration = z.infer<typeof SyncConfigurationSchema>;
export type SaveSyncConfiguration = z.infer<typeof SaveSyncConfigurationSchema>;
export type SyncStatus = z.infer<typeof SyncStatusSchema>;
export const RemoteProgressSchema = z.object({ bookId: z.string().min(1).max(128), location: Location }).strict();
export type RemoteProgress = z.infer<typeof RemoteProgressSchema>;

export const syncPaths = {
  manifest: "manifest.json",
  log: (deviceId: string, month: string) => `ops/${SyncDeviceIdSchema.parse(deviceId)}/${SyncMonthSchema.parse(month)}.jsonl`,
  book: (bookHash: string) => `books/${SyncBookHashSchema.parse(bookHash)}.meta.json`,
  file: (bookHash: string, format: (typeof BookFormats)[number]) => `files/${SyncBookHashSchema.parse(bookHash)}.${z.enum(BookFormats).parse(format)}`,
};
