"use client";

import { useEffect, useRef } from "react";

/** Room kept between a focus ring and a pinned cell or the scroller's edge. */
const AIR = 2;

/**
 * Keeps a keyboard-focused cell of a table scroller clear of its pinned parts
 * (UI-02): placed inside the scroller, it waits for the browser's own scroll
 * on focus and then, where the focused element in the table body (or its
 * focus ring) is still under the pinned row header of its row
 * (`th[scope="row"]`), under the pinned header rows (`thead`), or past the
 * scroller's right or bottom edge, scrolls the scroller (never the page) by
 * the overlap plus the ring and a little air. Chromium leaves an element that
 * is already partly in view where it is, so scroll padding alone does not
 * bring it out from under a pinned cell.
 *
 * Instant, never smooth (a correction within the same frame, not motion), and
 * only for focus that shows a ring (`:focus-visible`): a click never moves the
 * grid under the pointer.
 */
export function FocusClearOfPinned() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const scroller = ref.current?.parentElement;
    if (!scroller) return;
    let frame = 0;

    const clear = (el: HTMLElement) => {
      if (document.activeElement !== el || !el.matches(":focus-visible")) return;
      const style = getComputedStyle(el);
      const ring =
        style.outlineStyle === "none"
          ? 0
          : (parseFloat(style.outlineWidth) || 0) + Math.max(0, parseFloat(style.outlineOffset) || 0);
      const room = ring + AIR;

      const box = el.getBoundingClientRect();
      const port = scroller.getBoundingClientRect();
      const left =
        el.closest("tr")?.querySelector('th[scope="row"]')?.getBoundingClientRect().right ??
        port.left + scroller.clientLeft;
      let top = port.top + scroller.clientTop;
      for (const th of scroller.querySelectorAll("thead th")) {
        top = Math.max(top, th.getBoundingClientRect().bottom);
      }
      const right = port.left + scroller.clientLeft + scroller.clientWidth;
      const bottom = port.top + scroller.clientTop + scroller.clientHeight;

      const dx = shift(box.left - room, box.right + room, left, right);
      const dy = shift(box.top - room, box.bottom + room, top, bottom);
      if (dx || dy) scroller.scrollBy({ left: dx, top: dy, behavior: "instant" });
    };

    const onFocusIn = (event: FocusEvent) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.closest("tbody td")) return;
      cancelAnimationFrame(frame);
      // After the browser's own scroll into view, before the frame is painted.
      frame = requestAnimationFrame(() => clear(el));
    };

    scroller.addEventListener("focusin", onFocusIn);
    return () => {
      scroller.removeEventListener("focusin", onFocusIn);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <span ref={ref} hidden />;
}

/**
 * How far to scroll so that the span `from`..`to` lies within `min`..`max`:
 * back when it starts before `min`, on when it ends past `max` (never so far
 * that its start goes before `min`). Whole pixels, rounded so it ends clear.
 */
function shift(from: number, to: number, min: number, max: number): number {
  if (from < min) return Math.floor(from - min);
  if (to > max) return Math.min(Math.ceil(to - max), Math.floor(from - min));
  return 0;
}
