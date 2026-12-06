import { useLayoutEffect, useState, type RefObject } from "react";

/** Tracks an element's rendered width so SVG charts can draw at true pixel size. */
export function useWidth(ref: RefObject<Element | null>, fallback = 800) {
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}
