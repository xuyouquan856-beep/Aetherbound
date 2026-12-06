import { countCodePoints } from "../../../formats/txt/cleanup.js";

export function textOffsetInBlock(block: Element, node: Node, codeUnitOffset: number): number {
  if (node !== block && !block.contains(node)) return 0;
  const prefix = block.ownerDocument.createRange();
  prefix.selectNodeContents(block);
  // DOM selections can end on an element's child index, not only a text offset.
  // Let Range resolve both forms before converting UTF-16 to locator code points.
  prefix.setEnd(node, codeUnitOffset);
  return countCodePoints(prefix.toString());
}

export function rangeForTextOffsets(block: Element, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let count = 0;
  let foundStart = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent ?? "";
    for (let unit = 0; ; count++) {
      if (!foundStart && start <= count) {
        range.setStart(node, unit);
        foundStart = true;
      }
      if (foundStart && end <= count) {
        range.setEnd(node, unit);
        return range;
      }
      if (unit === text.length) break;
      unit += text.codePointAt(unit)! > 0xffff ? 2 : 1;
    }
  }
  return null;
}
