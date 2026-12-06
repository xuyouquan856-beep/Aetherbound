import { z } from "zod";

export const TagSchema = z.string()
  .transform(value => value.normalize("NFKC").trim())
  .pipe(z.string().min(1).max(48).regex(/^[^,，\u0000-\u001f\u007f]+$/));
export const TagsSchema = z.array(TagSchema).max(24).transform(tags => [...new Set(tags)]);

export function parseTagsInput(value: string) {
  return TagsSchema.safeParse(value.split(/[,，\r\n]/).map(tag => tag.trim()).filter(Boolean));
}
