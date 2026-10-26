"use client";

import { useEffect, useRef } from "react";

/** Room left between the pinned banner and whatever the page scrolls to, in CSS px. */
const GAP = 16;

/**
 * Keeps what the page scrolls to clear of the pinned patient banner (UI-35).
 *
 * From 1024px PatientHeader pins its banner under the app header, so a jump to
 * an anchor ("Write the First Note" to #note-form) or the browser's own
 * scrolling to a focused field could land the target under the banner. Placed
 * inside the banner's pinned collar, this sets the page's scroll-padding-top to
 * where the collar ends (its pinned top plus its height) and a small gap, and
 * follows the banner as it resizes (a wrapped name, the allergy strip, a larger
 * text size). Below 1024px the banner scrolls with the page and nothing is set.
 *
 * Banner-scoped: only a screen that shows the banner gets the padding, and it
 * is removed when the banner goes, so the other screens' scroll-mt targets (the
 * day grid's, the dashboard's) are untouched (DESIGN-SYSTEM 2.8). Presentation
 * only. Without script the page scrolls as it did before.
 */
export function PinnedBannerClearance() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const collar = ref.current?.parentElement;
    if (!collar) return;
    const root = document.documentElement;

    const update = () => {
      const style = getComputedStyle(collar);
      const pinnedAt = parseFloat(style.top);
      if (style.position === "sticky" && Number.isFinite(pinnedAt)) {
        root.style.setProperty("scroll-padding-top", `${Math.round(pinnedAt + collar.offsetHeight + GAP)}px`);
      } else {
        root.style.removeProperty("scroll-padding-top");
      }
    };

    const observer = new ResizeObserver(update);
    observer.observe(collar);
    // The banner pins only from 1024px: a resize across that width changes its position, not its size.
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("scroll-padding-top");
    };
  }, []);

  return <span ref={ref} hidden />;
}
