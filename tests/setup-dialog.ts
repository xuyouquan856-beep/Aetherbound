// jsdom exposes the open attribute without implementing the modal methods.
// Chromium's modal stacking, inertness and keyboard cancellation are covered by Electron.
if (typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal !== "function") {
  const previousFocus = new WeakMap<HTMLDialogElement, Element | null>();
  HTMLDialogElement.prototype.showModal = function () {
    previousFocus.set(this, document.activeElement);
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    const previous = previousFocus.get(this);
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    previousFocus.delete(this);
  };
}
