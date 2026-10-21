"use client";

import { useEffect, useRef } from "react";

/**
 * The Day grid's header rows are pinned inside the grid's own scroller, not
 * to the page. When the page has scrolled the grid's top under the app's
 * sticky header, a slot that takes keyboard focus would show with no doctor
 * or department above it. Placed inside the scroller (one listener for the
 * whole grid, nothing per cell), this waits for the browser's own scroll on
 * focus and, where the grid's top is above the app header's bottom, scrolls
 * the page so the grid starts just under the header (the grid's scroll-mt).
 * The grid box fits under the header (its max height is the window less the
 * header and more), so the focused slot stays in view.
 *
 * Instant, never smooth, and only for focus that shows a ring
 * (`:focus-visible`): a click never moves the page under the pointer.
 */
export function GridBelowAppHeader() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const scroller = ref.current?.parentElement;
    if (!scroller) return;
    let frame = 0;

    const onFocusIn = (event: FocusEvent) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.closest("tbody td")) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== el || !el.matches(":focus-visible")) return;
        const header = document.querySelector("[data-app-header]");
        const below = header ? header.getBoundingClientRect().bottom : 0;
        if (scroller.getBoundingClientRect().top < below - 0.5) {
          scroller.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
        }
      });
    };

    scroller.addEventListener("focusin", onFocusIn);
    return () => {
      scroller.removeEventListener("focusin", onFocusIn);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <span ref={ref} hidden />;
}
