// @ts-expect-error pinned browser engine has no TypeScript declarations
import { FootnoteHandler } from "foliate-js/footnotes.js";
import type { ReadingAppearance } from "../../../shared/contracts.js";
import { publicationAppearanceCss, publicationPalette } from "./appearance.js";

export class FootnoteDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly content = document.createElement("div");
  private readonly status = document.createElement("p");
  private preview: any = null;
  private generation = 0;
  private exitTimer?: ReturnType<typeof setTimeout>;
  private target = "";
  private follow: (href: string) => void = () => undefined;

  constructor(private readonly onUserInput: () => void = () => undefined) {
    this.dialog.setAttribute("aria-label", "脚注");
    this.dialog.className = "footnote-dialog";
    this.dialog.style.cssText = "width:min(680px,85vw);height:min(540px,70vh);padding:18px;border:1px solid #8098ad;border-radius:12px;background:var(--note-surface,#f5f1e8);color:var(--note-ink,#26313d);box-shadow:0 20px 70px #0006;font-family:system-ui,sans-serif;";
    this.content.style.cssText = "flex:1;min-height:0;";
    this.status.setAttribute("role", "status");
    this.status.style.cssText = "margin:8px 0;";
    const title = document.createElement("strong"); title.textContent = "脚注";
    const close = document.createElement("button"); close.textContent = "返回阅读";
    const go = document.createElement("button"); go.textContent = "定位脚注原文";
    for (const button of [close, go]) button.style.cssText = "padding:8px 12px;margin:8px;border:1px solid currentColor;border-radius:6px;color:inherit;background:transparent;cursor:pointer;font:inherit";
    close.addEventListener("click", () => this.dismiss());
    go.addEventListener("click", () => { const href = this.target; this.close(); this.follow(href); });
    const footer = document.createElement("footer");
    footer.style.cssText = "display:flex;justify-content:flex-end;flex-wrap:wrap;";
    footer.append(go, close);
    this.dialog.append(title, this.status, this.content, footer);
    this.dialog.addEventListener("cancel", event => { event.preventDefault(); this.dismiss(); });
    this.dialog.addEventListener("keydown", event => event.stopPropagation());
    document.body.append(this.dialog);
  }
  get open() { return this.dialog.open; }
  private dismiss() {
    if (!this.dialog.open) return;
    if (document.documentElement.hasAttribute("data-reduced-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.close();
      return;
    }
    this.generation++;
    this.dialog.close();
    this.exitTimer = setTimeout(() => this.clearPreview(), 100);
  }
  close() {
    this.generation++;
    this.dialog.close();
    this.clearPreview();
  }
  private clearPreview() {
    clearTimeout(this.exitTimer);
    this.exitTimer = undefined;
    this.preview?.close?.();
    this.preview?.remove?.();
    this.preview = null;
    this.content.replaceChildren();
  }
  handle(book: unknown, event: CustomEvent, appearance: ReadingAppearance, follow: (href: string) => void, fallback: () => void) {
    if (!event.detail?.a?.getAttribute) return false;
    const handler = new FootnoteHandler();
    const generation = ++this.generation;
    let timeout: ReturnType<typeof setTimeout>;
    handler.addEventListener("before-render", ({ detail }: CustomEvent) => {
      const view = detail.view;
      if (generation !== this.generation) { view.close(); return; }
      this.clearPreview();
      this.preview = view;
      this.follow = follow;
      this.target = event.detail.href;
      this.content.replaceChildren(view);
      view.style.cssText = "display:block;height:100%;width:100%;";
      view.renderer.setAttribute("flow", "scrolled");
      view.renderer.setAttribute("max-column-count", "1");
      view.renderer.setAttribute("margin", "12px");
      view.renderer.setStyles(publicationAppearanceCss(appearance));
      this.status.textContent = "正在载入脚注…";
      const palette = publicationPalette(appearance);
      this.dialog.style.setProperty("--note-surface", palette.background);
      this.dialog.style.setProperty("--note-ink", palette.foreground);
      this.dialog.style.colorScheme = palette.colorScheme;
      if (!this.dialog.open) this.dialog.showModal();
      const fit = () => {
        if (generation !== this.generation || !this.dialog.open) return;
        const height = Number(view.renderer.viewSize);
        if (Number.isFinite(height) && height > 0) this.dialog.style.height = `${Math.min(540, window.innerHeight * .7, Math.max(220, height + 130))}px`;
      };
      view.addEventListener("relocate", fit);
      handler.addEventListener("render", () => requestAnimationFrame(fit), { once: true });
      view.addEventListener("link", (link: CustomEvent) => { link.preventDefault(); const href = link.detail.href; this.close(); follow(href); });
      view.addEventListener("external-link", (link: Event) => link.preventDefault());
      view.addEventListener("load", ({ detail }: CustomEvent) => {
        detail.doc.addEventListener("pointerdown", this.onUserInput);
        detail.doc.addEventListener("wheel", this.onUserInput, { passive: true });
        detail.doc.addEventListener("keydown", (key: KeyboardEvent) => {
          this.onUserInput();
          if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); this.dismiss(); }
        });
      });
    });
    handler.addEventListener("render", () => { if (generation === this.generation) this.status.textContent = ""; });
    const task = handler.handle(book, event);
    if (!task) return false;
    timeout = setTimeout(() => { if (generation === this.generation) { this.close(); fallback(); } }, 8000);
    void task.catch(() => { if (generation === this.generation) { this.close(); fallback(); } }).finally(() => clearTimeout(timeout));
    return true;
  }
}
