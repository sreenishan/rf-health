"use client";

import { useEffect, useRef } from "react";

/** Room kept between a focus ring and a pinned cell or the scroller's edge, in CSS px. */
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
 * grid under the pointer. Focus coming back to the element that already had
 * it, when the window or tab is returned to, changes nothing: the user may
 * have scrolled the grid away from it meanwhile, and the browser itself does
 * not scroll then either.
 */
export function FocusClearOfPinned() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const scroller = ref.current?.parentElement;
    if (!scroller) return;
    let frame = 0;
    let settle = 0;
    /** The element that had focus when the window lost it. */
    let returning: Element | null = null;

    const clear = (el: HTMLElement) => {
      if (document.activeElement !== el || !el.matches(":focus-visible")) return;
      const box = el.getBoundingClientRect();
      const port = scroller.getBoundingClientRect();
      // Rects are in the window's px; the scroller's own sizes, the outline's
      // width and scrolling are in its CSS px. They differ where the page is
      // zoomed (html zoom on large displays, globals.css), so scale between them.
      const zx = scroller.offsetWidth ? port.width / scroller.offsetWidth : 1;
      const zy = scroller.offsetHeight ? port.height / scroller.offsetHeight : 1;

      const style = getComputedStyle(el);
      const ring =
        style.outlineStyle === "none"
          ? 0
          : (parseFloat(style.outlineWidth) || 0) + Math.max(0, parseFloat(style.outlineOffset) || 0);
      const roomX = (ring + AIR) * zx;
      const roomY = (ring + AIR) * zy;

      const left =
        el.closest("tr")?.querySelector('th[scope="row"]')?.getBoundingClientRect().right ??
        port.left + scroller.clientLeft * zx;
      let top = port.top + scroller.clientTop * zy;
      for (const th of scroller.querySelectorAll("thead th")) {
        top = Math.max(top, th.getBoundingClientRect().bottom);
      }
      const right = port.left + (scroller.clientLeft + scroller.clientWidth) * zx;
      const bottom = port.top + (scroller.clientTop + scroller.clientHeight) * zy;

      const dx = shift(box.left - roomX, box.right + roomX, left, right, zx);
      const dy = shift(box.top - roomY, box.bottom + roomY, top, bottom, zy);
      if (dx || dy) scroller.scrollBy({ left: dx, top: dy, behavior: "instant" });
    };

    const onFocusIn = (event: FocusEvent) => {
      const el = event.target;
      const back = el === returning;
      returning = null;
      if (back || !(el instanceof HTMLElement) || !el.closest("tbody td")) return;
      cancelAnimationFrame(frame);
      // After the browser's own scroll into view, before the frame is painted.
      frame = requestAnimationFrame(() => clear(el));
    };

    // Returning to the window or tab dispatches focus and focusin again to the
    // element that still has focus (after the window's own focus event, in the
    // same task). Note it as the window loses focus; forget it once that is past.
    const onWindowBlur = (event: FocusEvent) => {
      if (event.target === window) returning = document.activeElement;
    };
    const onWindowFocus = (event: FocusEvent) => {
      if (event.target !== window) return;
      clearTimeout(settle);
      settle = window.setTimeout(() => (returning = null));
    };

    scroller.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    return () => {
      scroller.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      cancelAnimationFrame(frame);
      clearTimeout(settle);
    };
  }, []);

  return <span ref={ref} hidden />;
}

/**
 * How far to scroll, in the scroller's CSS px (window px divided by its zoom
 * `z`), so that the span `from`..`to` (window px) lies within `min`..`max`:
 * back when it starts before `min`, on when it ends past `max` (never so far
 * that its start goes before `min`). Whole pixels, rounded so it ends clear.
 */
function shift(from: number, to: number, min: number, max: number, z: number): number {
  if (from < min) return Math.floor((from - min) / z);
  if (to > max) return Math.min(Math.ceil((to - max) / z), Math.floor((from - min) / z));
  return 0;
}
