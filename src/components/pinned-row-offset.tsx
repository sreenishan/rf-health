"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps a table scroller's second pinned header row directly under its first
 * (UI-02): placed inside the scroller, it sets `--pinned-row-1` on the
 * scroller to the height of the table's first header row, in the scroller's
 * CSS px, and keeps it current as that row resizes. The second row's cells
 * stick at `top: var(--pinned-row-1, <declared height>)`.
 *
 * The first row is one line high (its labels never wrap), so this is its
 * declared height; but a larger text size (a browser's minimum font size, a
 * user style sheet) makes that one line taller, and a fixed offset would then
 * draw the second row over the first. Before hydration, or without script,
 * the declared height applies.
 */
export function PinnedRowOffset() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const scroller = ref.current?.parentElement;
    const first = scroller?.querySelector<HTMLElement>("thead tr:first-child > th");
    if (!scroller || !first) return;

    const update = () => {
      // Rects are in the window's px; `top` is in the scroller's CSS px. They
      // differ where the page is zoomed (html zoom on large displays, globals.css).
      const width = scroller.getBoundingClientRect().width;
      const z = scroller.offsetWidth && width ? width / scroller.offsetWidth : 1;
      const height = first.getBoundingClientRect().height / z;
      if (height > 0) scroller.style.setProperty("--pinned-row-1", `${height}px`);
    };

    // A cell's height is its row's, so the first cell tells the row's.
    const observer = new ResizeObserver(update);
    observer.observe(first);
    update();
    return () => observer.disconnect();
  }, []);

  return <span ref={ref} hidden />;
}
