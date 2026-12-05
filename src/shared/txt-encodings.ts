export const TxtEncodings = ["utf-8", "gb18030", "big5", "shift_jis", "utf-16le", "utf-16be"] as const;
export type TxtEncoding = typeof TxtEncodings[number];
