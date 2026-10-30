"use client";

import { AlertCircle, RotateCcw } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";

/**
 * One calm, non-technical error surface for every in-app route. The shell
 * (sidebar, header) stays in place, so the user is never stranded. Drawn on
 * the shared StatusScreen (UI-25): one h1, the critical tone, Try Again first.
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
    <StatusScreen
      tone="critical"
      icon={<AlertCircle strokeWidth={1.75} />}
      title="Unable to load this page"
      message="Something went wrong while retrieving the data. Try again, or return to your workspace."
      actions={
        <>
          <Button onClick={retry}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            Try Again
          </Button>
          {/* "/" sends every role to its own landing page (not every role can open /patients). */}
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            Back to my workspace
          </Link>
        </>
      }
    />
  );
}
