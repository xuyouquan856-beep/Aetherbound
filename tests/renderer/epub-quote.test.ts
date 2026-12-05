// @vitest-environment jsdom
import { expect, it } from "vitest";
import { findQuoteRange, quoteFromRange } from "../../src/renderer/src/epub-runner/quote-range.js";

it("finds a quote across text nodes using its context", () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = "<p>alpha <em>shared</em> phrase one</p><p>beta <strong>shared</strong> phrase two</p>";
  expect(findQuoteRange(doc, "shared phrase", "beta ", " two")?.toString()).toBe("shared phrase");
  expect(findQuoteRange(doc, "shared phrase", "beta ", " two")?.startContainer.parentElement?.tagName).toBe("STRONG");
});

it("does not choose an ambiguous quote without context", () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = "<p>same</p><p>same</p>";
  expect(findQuoteRange(doc, "same", "", "")).toBeNull();
});

it("uses context immediately after a clipped excerpt from a long visible range", () => {
  const doc = document.implementation.createHTMLDocument();
  const content = "部分文本".repeat(160);
  doc.body.innerHTML = `<p>起始 ${content.slice(0, 250)}<em>${content.slice(250)}</em> 结束</p>`;
  const range = doc.createRange();
  const paragraph = doc.body.firstElementChild!;
  range.setStart(paragraph.firstChild!, 3);
  range.setEnd(paragraph.lastChild!, 0);
  const quote = quoteFromRange(range);
  expect(quote.exact).toHaveLength(256);
  expect(quote.suffix).toBe(content.slice(256, 512));
  expect(findQuoteRange(doc, quote.exact, quote.prefix, quote.suffix)?.startOffset).toBe(3);
});
