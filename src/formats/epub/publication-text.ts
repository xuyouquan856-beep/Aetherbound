import { EpubPolicyError } from "./errors.js";

const declaration = /^<\?xml\s+[^?]*?\bencoding\s*=\s*(["'])([\w.-]+)\1/i;

/** XML signals UTF-16 through its BOM or the interleaved bytes of the opening tag. */
export function decodePublicationText(bytes: Uint8Array): string {
  const [first, second] = bytes;
  const encoding = (first === 0xff && second === 0xfe) || (first === 0x3c && second === 0)
    ? "utf-16le"
    : (first === 0xfe && second === 0xff) || (first === 0 && second === 0x3c)
      ? "utf-16be"
      : new TextDecoder().decode(bytes.subarray(0, 256)).match(declaration)?.[2] ?? "utf-8";
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return text.replace(declaration, (prefix, quote: string, original: string) =>
      prefix.slice(0, -original.length - 1) + `UTF-8${quote}`);
  } catch {
    throw new EpubPolicyError("INVALID_PACKAGE", "The publication text encoding is invalid or unsupported");
  }
}
