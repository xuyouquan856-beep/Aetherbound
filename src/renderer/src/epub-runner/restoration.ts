import type { EpubReadingLocationV1 } from "../../../shared/contracts.js";
import { findQuoteRange } from "./quote-range.js";

type Anchor = (document: Document) => Range | Element | number | null | undefined;
export interface FoliateNavigation {
  readonly book: { sections: Array<{ createDocument(): Promise<Document> }> };
  readonly lastLocation: { cfi?: string; section?: { current: number } } | null;
  readonly renderer: {
    readonly index?: number;
    goTo(target: { index: number; anchor?: Anchor | number }): Promise<unknown>;
  };
  resolveNavigation(target: string | { fraction: number }): { index: number; anchor?: Anchor | number } | null | undefined;
  getCFI(index: number, range: Range): string;
}

export function initialLastLocation(
  location: EpubReadingLocationV1 | null,
  sourceRevision: string,
): string | null {
  if (!location || location.sourceRevision !== sourceRevision) return null;
  return location.primary.engineLocator.value;
}

export async function navigateToCfi(view: FoliateNavigation, cfi: string) {
  const target = view.resolveNavigation(cfi);
  if (!target || target.index < 0 || target.index >= view.book.sections.length) return false;
  const previous = view.lastLocation;
  const { index, anchor } = target;
  try {
    // Fixed-layout renderers navigate spreads without invoking the anchor.
    // Validate the CFI against its document before accepting any page movement.
    if (cfi.includes("!") && typeof anchor === "function") {
      const document = await view.book.sections[index]!.createDocument();
      if (anchor(document) == null) return false;
    }
    if (previous?.cfi === cfi && previous.section?.current === index
      && (view.renderer.index === undefined || view.renderer.index === index)) return true;
    await view.renderer.goTo({
      index,
      anchor: typeof anchor !== "function" ? anchor : document => {
        const position = anchor(document);
        if (position == null) throw new Error("EPUB location no longer exists");
        return position;
      },
    });
  } catch { return false; }
  return view.renderer.index === index
    || (view.lastLocation !== previous && view.lastLocation?.section?.current === index);
}

export async function restoreEpubPosition(
  view: FoliateNavigation,
  locator: EpubReadingLocationV1,
  preferredSection = locator.primary.spineIndex,
) {
  if (locator.text.exact) {
    const sections = view.book.sections;
    const candidates = [preferredSection, ...sections.keys()];
    for (const index of new Set(candidates)) {
      if (!sections[index]) continue;
      try {
        const document = await sections[index].createDocument();
        const range = findQuoteRange(document, locator.text.exact, locator.text.prefix, locator.text.suffix);
        if (range && await navigateToCfi(view, view.getCFI(index, range))) return;
      } catch { /* Try the next candidate when a section or an anchor cannot be opened. */ }
    }
  }
  const total = locator.progression.total;
  const target = typeof total === "number" ? view.resolveNavigation({ fraction: total }) : null;
  if (target) await view.renderer.goTo(target);
  else await view.renderer.goTo({
    index: Math.max(0, Math.min(preferredSection, view.book.sections.length - 1)),
    anchor: locator.progression.resource,
  });
}
