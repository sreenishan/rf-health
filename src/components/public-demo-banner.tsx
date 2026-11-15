import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** The banner's words (owner decision, 14 Nov 2026). */
export const PUBLIC_DEMO_BANNER_TEXT = "Demo environment. Data resets nightly.";

/**
 * The public demo's banner (HMS_PUBLIC_DEMO=1): one slim line at the very top
 * of every signed-in screen (above the app header, in the content column
 * beside the rail) and of the login page. It sits in the page's flow and
 * scrolls away with it, so it never covers the sticky header, a pinned patient
 * banner or a sticky action bar (all pinned to the window's top, which the
 * banner has left by then), and it wraps rather than scrolling sideways on a
 * phone. A note, not a status: it is read once in document order, not
 * announced. Info tone (navy on its soft ground): it is a fact about the
 * deployment, not a warning. Server-compatible (no hooks), so both the client
 * shell and the server login page render it.
 */
export function PublicDemoBanner({ className, variant = "strip" }: { className?: string; variant?: "strip" | "pill" }) {
  if (variant === "pill") {
    // The login page from lg up, where the page fits the window with no inner
    // scrollbars: the same words as a pill in its header row, so the banner takes
    // no height from the sign-in card (nothing clips on a short laptop window).
    return (
      <p
        role="note"
        aria-label="Demo environment"
        data-public-demo-banner
        className={cn(
          "flex h-[32px] min-w-0 items-center gap-[8px] rounded-full border border-info-border bg-info-soft px-[12px] text-label font-medium text-info h-600:h-[28px]",
          className
        )}
      >
        <Info size={14} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="truncate">{PUBLIC_DEMO_BANNER_TEXT}</span>
      </p>
    );
  }
  return (
    <div role="note" aria-label="Demo environment" data-public-demo-banner className={cn("border-b border-info-border bg-info-soft text-info", className)}>
      <p className="mx-auto flex min-h-[32px] w-full max-w-[1680px] items-center justify-center gap-[8px] px-[16px] py-[6px] text-center text-label font-medium leading-[18px] sm:px-[24px]">
        <Info size={14} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="min-w-0">{PUBLIC_DEMO_BANNER_TEXT}</span>
      </p>
    </div>
  );
}
