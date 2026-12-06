import type { TxtCleanup } from "../../shared/txt-chapter-rule.js";

// Common unambiguous character pairs. Contextual and regional variants are left alone.
const pairs = [
  "书書", "风風", "云雲", "龙龍", "马馬", "门門", "见見", "听聽", "读讀", "写寫",
  "说說", "话話", "语語", "诗詩", "节節", "页頁", "体體", "国國", "学學", "东東",
  "来來", "归歸", "过過", "进進", "开開", "关關", "问問", "经經", "时時", "间間",
  "长長", "远遠", "边邊", "这這", "还還", "让讓", "从從", "们們", "为為", "无無",
  "广廣", "声聲", "万萬", "两兩", "记記", "录錄", "线線", "电電", "灯燈", "梦夢",
  "旧舊", "实實", "爱愛", "欢歡", "岁歲", "树樹", "叶葉", "轻輕", "转轉", "观觀",
];
const maps = {
  simplified: new Map(pairs.map(pair => [pair[1]!, pair[0]!])),
  traditional: new Map(pairs.map(pair => [pair[0]!, pair[1]!])),
};

type Edit = { sourceStart: number; sourceEnd: number; displayStart: number; displayEnd: number };
type DisplayText = { text: string; edits?: Edit[] };

export function countCodePoints(text: string) {
  let count = 0;
  for (const _point of text) count++;
  return count;
}

export function createTxtCleanup(options?: TxtCleanup): (text: string) => DisplayText {
  const entries = options?.replacementsEnabled ? options.replacements : [];
  const replacements = new Map(entries.map(({ from, to }) => [from, to]));
  const patterns = [...replacements.keys()].filter(Boolean).sort((a, b) => b.length - a.length)
    .map(from => from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (options?.removeControls) patterns.push("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u200b\\u2060\\ufeff]");
  const pattern = patterns.length ? new RegExp(patterns.join("|"), "gu") : undefined;
  const script = options?.script;
  const map = script && script !== "original" ? maps[script] : undefined;
  const convert = map ? (text: string) => text.replace(/[\u4e00-\u9fff]/g, char => map.get(char) ?? char) : (text: string) => text;
  return (original) => {
    if (!pattern) return { text: convert(original) };
    const edits: Edit[] = [];
    let text = "";
    let index = 0;
    let sourceEnd = 0;
    let displayEnd = 0;
    for (const match of original.matchAll(pattern)) {
      const before = original.slice(index, match.index);
      const replacement = replacements.get(match[0]) ?? "";
      const unchanged = countCodePoints(before);
      const sourceStart = sourceEnd + unchanged;
      const displayStart = displayEnd + unchanged;
      sourceEnd = sourceStart + countCodePoints(match[0]);
      displayEnd = displayStart + countCodePoints(replacement);
      if (sourceEnd - sourceStart !== displayEnd - displayStart) {
        edits.push({ sourceStart, sourceEnd, displayStart, displayEnd });
      }
      text += before + replacement;
      index = match.index + match[0].length;
    }
    return { text: convert(text + original.slice(index)), edits };
  };
}

function project(block: DisplayText, offset: number, from: "source" | "display", trailing: boolean) {
  const edits = block.edits;
  if (!edits?.length) return offset;
  const fromStart = from === "source" ? "sourceStart" : "displayStart";
  const fromEnd = from === "source" ? "sourceEnd" : "displayEnd";
  const toStart = from === "source" ? "displayStart" : "sourceStart";
  const toEnd = from === "source" ? "displayEnd" : "sourceEnd";
  let low = 0;
  let high = edits.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const start = edits[middle]![fromStart];
    if (start < offset || (start === offset && !trailing)) low = middle + 1;
    else high = middle;
  }
  const edit = edits[low - 1];
  if (!edit) return offset;
  if (offset < edit[fromEnd]) return trailing ? edit[toEnd] : edit[toStart];
  return offset + edit[toEnd] - edit[fromEnd];
}

export function sourceOffset(block: DisplayText, displayed: number, trailing = false) {
  return project(block, displayed, "display", trailing);
}

export function displayOffset(block: DisplayText, original: number, trailing = false) {
  return project(block, original, "source", trailing);
}
