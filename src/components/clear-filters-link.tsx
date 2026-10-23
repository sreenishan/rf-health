import Link from "next/link";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A worklist toolbar's "Clear Filters": an accent text button with an X, on a
 * 32px target (40px on touch, UI-50). One look on every toolbar that narrows a
 * list (/patients, /follow-ups). When nothing matches, the empty state's own
 * Clear Filters (a secondary button) takes over and this one is not shown, so
 * the screen offers one at a time (D-50, UI-49).
 *
 * Server-compatible: no "use client", no hooks.
 */
export function ClearFiltersLink({ href, className }: { href: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-[32px] items-center gap-[4px] rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]",
        className
      )}
    >
      <X size={13} strokeWidth={2.25} aria-hidden />
      Clear Filters
    </Link>
  );
}
