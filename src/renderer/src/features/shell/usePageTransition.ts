import { useLayoutEffect, useRef, type RefObject } from "react";

export function usePageTransition(ref: RefObject<HTMLElement | null>, view: string, frozen: boolean, reducedMotion = false) {
  const previous = useRef(view);
  useLayoutEffect(() => {
    const changed = previous.current !== view;
    previous.current = view;
    const element = ref.current;
    if (!changed || frozen || reducedMotion || !element?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const transition = element.animate([{ opacity: .55, transform: "translateY(7px)" }, { opacity: 1, transform: "none" }], {
      duration: 160, easing: "cubic-bezier(.22,1,.36,1)",
    });
    return () => transition.cancel();
  }, [view, frozen, reducedMotion, ref]);
}
