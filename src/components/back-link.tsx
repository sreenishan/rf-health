import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

/**
 * The way back from a detail or form screen to the list it was opened from,
 * as a header action ("Back to OPD Queue"). The page breadcrumbs are gone
 * (owner decision: the app header's breadcrumb is the one breadcrumb, and it
 * is not a link), so where a page breadcrumb used to lead back, this does:
 * the secondary medium button with the arrow (Wave 3, the look Casualty
 * Arrival's way back to the board already had). Its words are a button's, so
 * Title Case (D-50, D8): "Back to Board".
 *
 * API
 *  <BackLink href="/doctor">Back to OPD Queue</BackLink>
 *    href       the list, exactly where the old breadcrumb pointed
 *    children   the words: "Back to <the menu's name for the list>"
 *    className  e.g. "w-full sm:w-auto" when it is the header's only action
 *
 * Goes first in PageHeader's `actions`. Server-compatible: no "use client".
 */
export function BackLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link href={href} className={cn(buttonVariants({ variant: "secondary", size: "md" }), className)}>
      <ArrowLeft size={14} strokeWidth={2} aria-hidden />
      {children}
    </Link>
  );
}
