"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { canAccess } from "@/lib/access";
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
 * `inAppReturnPath`, and must be a screen the signed-in role may open
 * (`canAccess`), before it is used; otherwise "/". Per tab (sessionStorage),
 * never sent anywhere, and forgotten on sign-out and on switching user.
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

/**
 * Forgets the noted screen: on sign-out and on switching user, beside
 * clearNoteDrafts, so the next login in this tab is never handed it.
 */
export function clearPrintReturn() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

/**
 * The print toolbar's back link. The noted screen is used only when the
 * signed-in role may open it (`canAccess`, as every other link is gated), so
 * a screen noted for an earlier login in this tab never leads to No access.
 * `modules`: the administration modules the login holds (step 5), so a
 * Payroll login's payslip leads back to the register it was opened from.
 */
export function PrintBackLink({ role, modules = [] }: { role: string; modules?: readonly string[] }) {
  const [href, setHref] = useState("/");
  const held = modules.join(",");
  useEffect(() => {
    let noted: string | null = null;
    try {
      noted = sessionStorage.getItem(KEY);
    } catch {}
    const path = inAppReturnPath(noted);
    const mods = held ? held.split(",") : [];
    setHref(path && canAccess(role, new URL(path, window.location.origin).pathname, mods) ? path : "/");
  }, [role, held]);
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
