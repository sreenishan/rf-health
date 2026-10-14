import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The dashboard's small shared pieces: a panel title with its basis beside it,
 * the link a panel header carries, and the one-line message a block shows
 * when it has nothing to list.
 */

/**
 * A panel or section title with its basis. It takes the header's free width
 * (so the panel's action stays on the title row) and the note drops under the
 * title on a phone, or wherever it does not fit beside it.
 */
export function SectionTitle({
  title,
  note,
  as: Heading = "h2",
  id,
}: {
  title: string;
  note?: React.ReactNode;
  as?: "h2" | "h3";
  id?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-0 flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[8px]">
      <Heading id={id} className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
        {title}
      </Heading>
      {note && <span className="text-[12.5px] text-ink-3">{note}</span>}
    </div>
  );
}

export function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-[4px] rounded-[6px] px-[8px] py-[4px] text-[12.5px] font-medium text-accent hover:bg-accent-soft"
    >
      {children}
      <ArrowRight size={13} strokeWidth={2} aria-hidden />
    </Link>
  );
}

/** What a block says when it has nothing to list, with the next step beside it. */
export function QuietLine({
  children,
  action,
  className,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-[20px] py-[14px] text-[13px] text-ink-3",
        className
      )}
    >
      <span>{children}</span>
      {action}
    </p>
  );
}

/** An inline text link in the accent colour, for quiet lines and footers. */
export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("font-medium text-accent hover:underline", className)}>
      {children}
    </Link>
  );
}
