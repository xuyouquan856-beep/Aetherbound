export const PublicationFormats = ["epub", "azw3", "mobi", "fb2"] as const;
export const BookFormats = ["txt", ...PublicationFormats] as const;
export type BookFormat = typeof BookFormats[number];
export type LegacyPublicationFormat = Exclude<typeof PublicationFormats[number], "epub">;
export const MAX_LEGACY_SOURCE_BYTES = 64 * 1024 * 1024;

export function formatFromExtension(extension: string): BookFormat | undefined {
  const candidate = extension.toLowerCase();
  return BookFormats.find(format => `.${format}` === candidate);
}

export function formatFromFilename(filename: string): BookFormat | undefined {
  const extension = /\.[^./\\]+$/.exec(filename)?.[0];
  return extension ? formatFromExtension(extension) : undefined;
}
