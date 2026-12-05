export function textOffsetInBlock(block: Element, node: Node, codeUnitOffset: number): number {
  if (node !== block && !block.contains(node)) return 0;
  const prefix = block.ownerDocument.createRange();
  prefix.selectNodeContents(block);
  // DOM selections can end on an element's child index, not only a text offset.
  // Let Range resolve both forms before converting UTF-16 to locator code points.
  prefix.setEnd(node, codeUnitOffset);
  return [...prefix.toString()].length;
}

export function rangeForTextOffsets(block: Element, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let count = 0;
  let foundStart = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent ?? "";
    const length = [...text].length;
    if (!foundStart && start <= count + length) {
      range.setStart(node, [...text].slice(0, Math.max(0, start - count)).join("").length);
      foundStart = true;
    }
    if (foundStart && end <= count + length) {
      range.setEnd(node, [...text].slice(0, Math.max(0, end - count)).join("").length);
      return range;
    }
    count += length;
  }
  return null;
}
