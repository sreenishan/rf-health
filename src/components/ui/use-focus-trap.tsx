"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex !== -1 && el.getClientRects().length > 0
  );
}

/**
 * Modal focus handling for the shell's dialogs (navigation drawer, command
 * palette, patient quick view). While `active`:
 * - focus moves to `initialFocus` (or the first focusable element) on open;
 * - Tab and Shift+Tab cycle inside `container` and never reach the page behind;
 * - on close, focus returns to `returnFocus`, or else to whatever had focus
 *   when the dialog opened (if it is still on the page).
 */
export function useFocusTrap(
  active: boolean,
  container: RefObject<HTMLElement | null>,
  opts: {
    initialFocus?: RefObject<HTMLElement | null>;
    returnFocus?: RefObject<HTMLElement | null>;
  } = {}
) {
  const { initialFocus, returnFocus } = opts;

  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement as HTMLElement | null;

    const frame = requestAnimationFrame(() => {
      const root = container.current;
      if (!root || root.contains(document.activeElement)) return;
      (initialFocus?.current ?? focusables(root)[0] ?? root).focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const root = container.current;
      // Not rendered (e.g. the mobile drawer after the window grows past
      // 1024px): leave Tab alone rather than trapping it in nothing.
      if (!root || root.getClientRects().length === 0) return;
      const items = focusables(root);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const inside = !!current && root.contains(current);
      if (e.shiftKey && (!inside || current === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || current === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      const target = returnFocus?.current ?? previous;
      if (target && target.isConnected && target !== document.body) {
        // After the dialog unmounts, so the element is focusable again.
        requestAnimationFrame(() => target.focus({ preventScroll: true }));
      }
    };
  }, [active, container, initialFocus, returnFocus]);
}
