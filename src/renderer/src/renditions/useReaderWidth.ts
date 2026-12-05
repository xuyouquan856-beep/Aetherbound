import { useLayoutEffect, useState, type RefObject } from "react";

export function readerColumnCount(
  preferred: "single" | "double",
  width: number,
  fontSize: number,
) {
  return preferred === "double" && width >= Math.max(1000, fontSize * 40 + 160)
    ? 2
    : 1;
}

export function useReaderWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
