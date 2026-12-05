import { z } from "zod";
import { BookSummarySchema } from "./contracts.js";
import { ReaderErrorCodes } from "./errors.js";
import { ReadingRecordSchema } from "./reading-records.js";

export const ExternalOpenEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), book: BookSummarySchema }).strict(),
  z.object({ kind: z.literal("record"), record: ReadingRecordSchema }).strict(),
  z.object({ kind: z.literal("error"), code: z.enum(ReaderErrorCodes) }).strict(),
]);
export type ExternalOpenEvent = z.infer<typeof ExternalOpenEventSchema>;
