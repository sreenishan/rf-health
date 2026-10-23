"use client";

import * as React from "react";

/**
 * Inside the Masters sections strip (phones and tablets): scrolls the strip
 * sideways so the current section's tab is in view, centred where it can be.
 * Only the strip moves, never the page, so a jump to the edit form is never
 * undone. Renders nothing visible.
 */
export function CurrentTabInView() {
  const ref = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    const nav = ref.current?.closest("nav");
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    const strip = nav.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const shift = box.left - strip.left - (strip.width - box.width) / 2;
    nav.scrollLeft = Math.max(0, nav.scrollLeft + shift);
  }, []);

  return <span ref={ref} hidden />;
}
