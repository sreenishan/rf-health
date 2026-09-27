"use client";

import { useEffect, useRef } from "react";

/** A printed document longer than this is a bug, not a bill. Leave it unnumbered. */
const MAX_SHEETS = 60;

/**
 * "Page N of M" on every sheet of a printed document (§7).
 *
 * Chrome implements no `@page` margin boxes, so `content: counter(page)` prints
 * nothing and there is no pure-CSS route. What Chrome does give us is a fully
 * paginated live DOM: `matchMedia("print")` fires its change event just after
 * `beforeprint`, and by then the document has been re-laid-out at the sheet's
 * width with the print stylesheet applied. Geometry read in that state is in
 * Blink's *stitched* fragmentation space — offsets already include the gap left
 * behind when a `break-inside: avoid` row is pushed to the next sheet, and the
 * height of every repeated `thead`.
 *
 * The count itself is asked of Chrome rather than derived, see `readPagination`.
 *
 * The running footer is `position: fixed`, which is exactly why Chrome repeats
 * it on every sheet — and exactly why it cannot carry a per-sheet number. One
 * absolutely-positioned marker per sheet goes into the gutter the footer
 * reserves on its right instead, and is removed again on `afterprint`.
 *
 * Deliberately silent rather than wrong: a browser that never flips the print
 * media query (Firefox, Safari) gets no page numbers at all, because the only
 * geometry available there is the screen's, and this is a hospital bill.
 */
export function PrintPageNumbers() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const clear = () => {
      while (host.firstChild) host.removeChild(host.firstChild);
    };

    /**
     * Ask the paginator how many sheets it just produced.
     *
     * Two boxes that each force a fresh sheet are appended after all content.
     * The first lands at the top of the sheet *following* the document's last
     * one; the second, one sheet after that. So their spacing is the true
     * fragmentainer height, and the first one's offset is exactly
     * `sheet count × that height`. Both are removed before Chrome paints.
     *
     * Deriving the count arithmetically instead — document height over page
     * height — is what fails. The `@page` content box is 263mm ≈ 994.02px and
     * `documentElement.clientHeight` duly reports 994, but Chrome fragments at
     * 995px, and that slack is not a constant across paper sizes and margins.
     * A document that overflows by less than the slack (a wrapper's trailing
     * padding, say) stays on one sheet while the arithmetic claims two — which
     * is precisely the wrong number on a bill.
     */
    const readPagination = () => {
      const ruler = document.createElement("div");
      ruler.setAttribute("aria-hidden", "true");
      const marks = [0, 1].map(() => {
        const mark = document.createElement("span");
        mark.style.cssText =
          "display:block;break-before:page;height:1px;visibility:hidden";
        ruler.appendChild(mark);
        return mark;
      });

      document.body.appendChild(ruler);
      try {
        const origin = document.documentElement.getBoundingClientRect().top;
        const first = marks[0].getBoundingClientRect().top - origin;
        const second = marks[1].getBoundingClientRect().top - origin;
        return { firstFreeSheetAt: first, sheetHeight: second - first };
      } finally {
        ruler.remove();
      }
    };

    const paint = () => {
      clear();

      const { firstFreeSheetAt, sheetHeight } = readPagination();
      // On screen there is no fragmentation context, so both marks stack up and
      // the spacing collapses — that alone disqualifies a bogus reading.
      if (!(sheetHeight > 100) || !Number.isFinite(firstFreeSheetAt)) return;

      const total = Math.round(firstFreeSheetAt / sheetHeight);
      if (total < 1 || total > MAX_SHEETS) return;
      // The ruler starts a sheet, so its offset is a whole number of sheets.
      // Anything else means the reading is not what we think it is.
      if (Math.abs(total * sheetHeight - firstFreeSheetAt) > 1) return;

      // The footer is `position: fixed`, so its rect is already sheet-local:
      // exactly the offset the page number has to sit at to share its line.
      const footer = document.querySelector<HTMLElement>(".print-footer");
      if (!footer) return;
      const footerTopOnSheet = footer.getBoundingClientRect().top;
      if (!(footerTopOnSheet > 0) || footerTopOnSheet >= sheetHeight) return;

      // The host is absolutely positioned, so its origin is wherever its
      // containing block starts — the page box today, but measure rather than
      // assume, in case anything upstream ever becomes `position: relative`.
      const hostTop =
        host.getBoundingClientRect().top -
        document.documentElement.getBoundingClientRect().top;

      const markers = document.createDocumentFragment();
      for (let n = 1; n <= total; n++) {
        const marker = document.createElement("div");
        marker.className = "print-page-number";
        marker.style.top = `${(n - 1) * sheetHeight + footerTopOnSheet - hostTop}px`;
        marker.textContent = `Page ${n} of ${total}`;
        markers.appendChild(marker);
      }
      host.appendChild(markers);
    };

    const mq = window.matchMedia("print");
    const onMediaChange = (e: MediaQueryListEvent) => (e.matches ? paint() : clear());
    // Chrome applies print styles *after* beforeprint, so this is normally a
    // no-op — it only matters for an engine that flips the media query first.
    const onBeforePrint = () => {
      if (mq.matches) paint();
    };

    mq.addEventListener("change", onMediaChange);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", clear);
    if (mq.matches) paint();

    return () => {
      mq.removeEventListener("change", onMediaChange);
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", clear);
      clear();
    };
  }, []);

  return <div ref={hostRef} className="print-page-numbers" aria-hidden="true" />;
}
