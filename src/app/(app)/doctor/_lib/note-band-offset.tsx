"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps a note's sticky section bands clear of the sticky chrome above them (UI-35).
 *
 * The bands stick under the app header; from 1024px the patient banner is pinned under the header too, and a
 * band that stuck at a fixed offset slid over it (same layer, later in the page). Placed inside the bands'
 * wrapper, this sets `--note-band-top` on the wrapper to where the pinned chrome ends: the app header's height,
 * or, while the patient banner is pinned (`position: sticky`), the pinned piece's top plus its height. The
 * pinned piece is the banner itself or the collar it sits in (Wave 2's PatientHeader pins a collar of the
 * page ground around the card), whichever is sticky. It follows both as they resize (a wrapped banner, a
 * larger text size). Values are CSS px, as `top` is.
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

    // The banner, or the collar around it, whichever is the sticky one (the collar's 3px top lies above the card).
    const pieces = banner ? [banner, banner.parentElement].filter((el): el is HTMLElement => !!el) : [];

    const update = () => {
      let top = header?.offsetHeight ?? 0;
      for (const piece of pieces) {
        const style = getComputedStyle(piece);
        const pinnedAt = parseFloat(style.top);
        if (style.position === "sticky" && Number.isFinite(pinnedAt)) {
          top = Math.max(top, pinnedAt + piece.offsetHeight);
        }
      }
      if (top > 0) host.style.setProperty("--note-band-top", `${top}px`);
    };

    const observer = new ResizeObserver(update);
    if (header) observer.observe(header);
    for (const piece of pieces) observer.observe(piece);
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
