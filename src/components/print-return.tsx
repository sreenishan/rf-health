"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { inAppReturnPath } from "@/lib/return-path";

/**
 * The way back from a printed document to the screen that opened it (UI-12).
 * Prints open in the same tab, outside the app shell, and used to offer only
 * "/" (the role's home). The shell notes the screen a print was opened from
 * (a link to /print/..., or a form whose action lands on a print, such as
 * Generate Final Bill), and the print's back link returns there.
 *
 * Only that note is read, never the print's own address (a `?from=` there
 * could be written by anyone who sends a link), and the note is checked by
 * `inAppReturnPath` before it is used; otherwise "/". Per tab
 * (sessionStorage), never sent anywhere.
 */
const KEY = "rf:print-return";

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
    setHref(inAppReturnPath(noted) ?? "/");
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
