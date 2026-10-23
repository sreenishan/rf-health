"use client";

import Link from "next/link";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";

/**
 * Error surface for printable documents (bills, discharge summaries, reports).
 * It sits on the A4 sheet's column with no app shell, so it always offers the
 * way back. Nothing here is meant for paper. Drawn on the shared StatusScreen
 * (UI-25), as the in-app error screen is; `no-print` and the A4 column ride on
 * its outer wrapper.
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
    <StatusScreen
      tone="critical"
      className="no-print mx-auto w-full max-w-[210mm] px-[16px] sm:px-0"
      icon={<AlertCircle strokeWidth={1.75} />}
      title="Unable to prepare this document"
      message="Something went wrong while building it for print. Try again, or go back to your workspace and open it from the patient's record."
      actions={
        <>
          <Button onClick={retry}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            Try Again
          </Button>
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Back to my workspace
          </Link>
        </>
      }
    />
  );
}
