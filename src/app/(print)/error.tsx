"use client";

import Link from "next/link";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * Error surface for printable documents (bills, discharge summaries, reports).
 * It sits on the A4 sheet's column with no app shell, so it always offers the
 * way back. Nothing here is meant for paper.
 *
 * "Try Again" uses retry() for the same reason as the in-app screen: it
 * refreshes the document from the server rather than re-showing the failure.
 * Print pages only read, and nothing prints until the user presses Print, so a
 * retry is as safe here as anywhere.
 */
export default function PrintError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <div className="no-print mx-auto flex min-h-[50vh] w-full max-w-[210mm] items-center justify-center px-[16px] sm:px-0">
      <div className="w-full max-w-[460px] rounded-[12px] border border-line bg-white px-[28px] py-[32px] text-center shadow-[var(--shadow-card)]">
        <div className="mx-auto mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-[12px] border border-critical-border bg-critical-soft text-critical">
          <AlertCircle size={22} strokeWidth={1.75} aria-hidden />
        </div>
        <h1 className="text-[16px] font-semibold text-ink">Unable to prepare this document</h1>
        <p className="mt-[6px] text-[13px] leading-[20px] text-ink-3">
          Something went wrong while building it for print. Try again, or go back to your
          workspace and open it from the patient&apos;s record.
        </p>
        <div className="mt-[20px] flex flex-wrap items-center justify-center gap-[8px]">
          <Button onClick={retry}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            Try Again
          </Button>
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Back to my workspace
          </Link>
        </div>
      </div>
    </div>
  );
}
