type WheelInput = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey" | "altKey">;

/** Normalize discrete mouse wheels and accumulate touchpad movement into page turns. */
export function createWheelPagination(now = () => Date.now()) {
  let accumulated = 0;
  let lastEvent = -Infinity;
  let flipped = false;
  let direction = 0;
  return (event: WheelInput): -1 | 0 | 1 => {
    if (event.ctrlKey || event.metaKey || event.altKey) return 0;
    const time = now();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
    const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * scale;
    if (!Number.isFinite(delta) || delta === 0) return 0;
    if (time - lastEvent > 200 || Math.sign(delta) !== direction) { accumulated = 0; flipped = false; }
    direction = Math.sign(delta);
    lastEvent = time;
    if (flipped) return 0;
    accumulated += delta;
    if (Math.abs(accumulated) < 40) return 0;
    const turn = accumulated > 0 ? 1 : -1;
    accumulated = 0;
    flipped = true;
    return turn;
  };
}
