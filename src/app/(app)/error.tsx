"use client";

import { AlertCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * One calm, non-technical error surface for every in-app route. The shell
 * (sidebar, header) stays in place, so the user is never stranded.
 *
 * "Try Again" uses retry(), not reset(): reset() only clears the boundary and
 * re-renders what the browser already holds, so an error from the server (a
 * dropped database connection, say) came straight back. retry() refreshes the
 * route from the server first, then clears the boundary.
 */
export default function RouteError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="w-full max-w-[460px] rounded-[12px] border border-line bg-white px-[28px] py-[32px] text-center shadow-[var(--shadow-card)]">
        <div className="mx-auto mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-[12px] border border-critical-border bg-critical-soft text-critical">
          <AlertCircle size={22} strokeWidth={1.75} aria-hidden />
        </div>
        <h1 className="text-[16px] font-semibold text-ink">Unable to load this page</h1>
        <p className="mt-[6px] text-[13px] leading-[20px] text-ink-3">
          Something went wrong while retrieving the data. Try again, or return to your
          workspace.
        </p>
        <div className="mt-[20px] flex flex-wrap items-center justify-center gap-[8px]">
          <Button onClick={retry}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            Try Again
          </Button>
          {/* "/" sends every role to its own landing page (not every role can open /patients). */}
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Back to my workspace
          </Link>
        </div>
      </div>
    </div>
  );
}
