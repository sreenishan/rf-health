"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps a note's sticky section bands clear of the sticky chrome above them (UI-35).
 *
 * The bands stick under the app header; from 1024px the patient banner is pinned under the header too, and a
 * band that stuck at a fixed offset slid over it (same layer, later in the page). Placed inside the bands'
 * wrapper, this sets `--note-band-top` on the wrapper to where the pinned chrome ends: the app header's height,
 * or, while the patient banner is pinned (`position: sticky`), the banner's own top plus its height. It follows
 * both as they resize (a wrapped banner, a larger text size). Values are CSS px, as `top` is.
 *
 * Before hydration, or without script, the bands stick just under the app header and sit one layer below the
 * banner, so they slide beneath it rather than over it. Presentation only: nothing here touches the form.
 */
export function NoteBandOffset() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const header = document.querySelector<HTMLElement>("[data-app-header]");
    const banner = document.querySelector<HTMLElement>("[data-patient-banner]");

    const update = () => {
      let top = header?.offsetHeight ?? 0;
      if (banner) {
        const style = getComputedStyle(banner);
        const pinnedAt = parseFloat(style.top);
        if (style.position === "sticky" && Number.isFinite(pinnedAt)) {
          top = Math.max(top, pinnedAt + banner.offsetHeight);
        }
      }
      if (top > 0) host.style.setProperty("--note-band-top", `${top}px`);
    };

    const observer = new ResizeObserver(update);
    if (header) observer.observe(header);
    if (banner) observer.observe(banner);
    // The banner pins only from 1024px: a resize across that width changes its position, not its size.
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  return <span ref={ref} hidden />;
}
