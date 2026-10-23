import { cn } from "@/lib/utils";

/**
 * "You" beside the consultant on the signed-in doctor's own rows (D-42, owner
 * decision A; UI-44). The doctor's lists keep showing every consultant's
 * patients (the owner kept "everyone"), so the marker is how a doctor finds
 * their own at a glance. Identity, not a status: the accent's soft ground,
 * never a status tone; the word carries it (accent on accent-soft, 5.0:1).
 *
 * Used on the OPD Queue (/doctor); the Inpatients list (/doctor/inpatients)
 * can carry it the same way. Test hook: `data-you` on the marker.
 * Server-compatible: no "use client", no hooks.
 */
export function YouMarker({ className }: { className?: string }) {
  return (
    <span
      data-you
      className={cn(
        "ml-[6px] inline-flex h-[18px] items-center whitespace-nowrap rounded-chip border border-accent-border bg-accent-soft px-[6px] align-[1px] text-[11px] font-semibold leading-none text-accent",
        className
      )}
    >
      You
    </span>
  );
}
