"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps the current tab of a sideways-scrolling tab strip in view (UI-09):
 * placed inside the strip's scroller, it scrolls that scroller (never the
 * page) so the `aria-current="page"` tab is fully visible, on load and each
 * time `current` changes.
 */
export function CurrentTabInView({ current }: { current: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const strip = ref.current?.parentElement;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !tab) return;
    const s = strip.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.right > s.right) strip.scrollLeft += t.right - s.right + 16;
    else if (t.left < s.left) strip.scrollLeft -= s.left - t.left + 16;
  }, [current]);
  return <span ref={ref} hidden />;
}
