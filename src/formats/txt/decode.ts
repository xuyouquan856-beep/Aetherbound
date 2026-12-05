import chardet from "chardet";
import iconv from "iconv-lite";
import { ReaderError } from "../../shared/errors.js";
import type { TxtEncoding } from "../../shared/txt-encodings.js";

export type DecodedTxt = { text: string; encoding: TxtEncoding };

function clean(text: string) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function decodeTxt(input: Uint8Array, override?: TxtEncoding): DecodedTxt {
  const bytes = Buffer.from(input);
  if (override) return { text: clean(iconv.decode(bytes, override)), encoding: override };
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: clean(iconv.decode(bytes.subarray(2), "utf16-le")), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: clean(iconv.decode(bytes.subarray(2), "utf16-be")), encoding: "utf-16be" };
  }
  const sample = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
  let evenZeros = 0;
  let oddZeros = 0;
  for (let index = 0; index < sample.length; index++) {
    if (sample[index] !== 0) continue;
    if (index % 2) oddZeros++;
    else evenZeros++;
  }
  if (evenZeros + oddZeros > sample.length * 0.08) {
    if (bytes.length % 2 === 0) {
      // A newline encoded as UTF-16 gives more reliable byte order evidence
      // than NUL parity in CJK text, where many characters contain a zero byte.
      let littleEndianLines = 0;
      let bigEndianLines = 0;
      for (let index = 0; index + 1 < sample.length; index += 2) {
        if (sample[index] === 10 && sample[index + 1] === 0) littleEndianLines++;
        if (sample[index] === 0 && sample[index + 1] === 10) bigEndianLines++;
      }
      const encoding = littleEndianLines > bigEndianLines ? "utf-16le" : "utf-16be";
      try {
        const text = clean(new TextDecoder(encoding, { fatal: true }).decode(bytes));
        if (Math.max(littleEndianLines, bigEndianLines) >= 2
          && Math.min(littleEndianLines, bigEndianLines) === 0
          && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]/.test(text)) return { encoding, text };
      } catch { /* A malformed UTF-16 sequence is not a readable text file. */ }
    }
    throw new ReaderError("TXT_ENCODING_UNCERTAIN", "无法确认这是可读取的文本文件。TXT_ENCODING_UNCERTAIN");
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0));
    return { text: clean(text), encoding: "utf-8" };
  } catch {
    const candidates = chardet.analyse(sample);
    const strongLegacy = candidates.find(({ name, confidence }) => confidence >= 50 && /^(?:big5|shift_jis)$/i.test(name));
    if (strongLegacy) {
      const encoding = strongLegacy.name.toLowerCase() as "big5" | "shift_jis";
      const text = clean(iconv.decode(bytes, encoding));
      if (!text.includes("�")) return { text, encoding };
      throw new ReaderError("TXT_ENCODING_UNCERTAIN", "无法可靠识别 TXT 编码。TXT_ENCODING_UNCERTAIN");
    }
    const hasChineseCandidate = candidates.some((item) => ["gb18030", "gbk", "gb2312", "windows-936"].includes(item.name.toLowerCase()) && item.confidence >= 10);
    if (hasChineseCandidate) {
      const text = clean(iconv.decode(bytes, "gb18030"));
      if (!text.includes("�")) return { text, encoding: "gb18030" };
    }
    throw new ReaderError("TXT_ENCODING_UNCERTAIN", "无法可靠识别 TXT 编码。TXT_ENCODING_UNCERTAIN");
  }
}
