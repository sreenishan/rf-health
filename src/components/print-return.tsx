"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * The way back from a printed document to the screen that opened it (UI-12).
 * Prints open in the same tab, outside the app shell, and used to offer only
 * "/" (the role's home). The shell notes the screen a print was opened from
 * (a link to /print/..., or a form whose action lands on a print, such as
 * Generate Final Bill), and the print's back link returns there.
 *
 * A `?from=` on the print's address, when it names an in-app screen, wins;
 * otherwise the noted screen; otherwise "/". Per tab (sessionStorage), never
 * sent anywhere, and only an in-app path is ever used.
 */
const KEY = "rf:print-return";

/** An in-app screen path: "/..." (not "//host"), not a print, not the sign-in page. */
export function inAppReturnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 512) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/^\/(print|login|api)(\/|\?|$)/.test(value)) return null;
  return value;
}

/** Mounted once in the app shell: notes the current screen when a print may be opened from it. */
export function RememberPrintReturn() {
  useEffect(() => {
    const note = () => {
      try {
        sessionStorage.setItem(KEY, window.location.pathname + window.location.search);
      } catch {
        // Storage blocked: the print's back link falls back to "/".
      }
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (a && a.getAttribute("href")?.startsWith("/print/")) note();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", note, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", note, true);
    };
  }, []);
  return null;
}

/** The print toolbar's back link. */
export function PrintBackLink() {
  const [href, setHref] = useState("/");
  useEffect(() => {
    let noted: string | null = null;
    try {
      noted = sessionStorage.getItem(KEY);
    } catch {}
    const from = new URLSearchParams(window.location.search).get("from");
    setHref(inAppReturnPath(from) ?? inAppReturnPath(noted) ?? "/");
  }, []);
  return (
    <Link
      href={href}
      data-print-back={href}
      className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-accent"
    >
      <ArrowLeft size={14} />
      Back to hospital system
    </Link>
  );
}
