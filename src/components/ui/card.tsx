import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The bare card surface and its header: the released look of the dashboard (#20), Appointments (#21) and the
 * OPD Queue (#22). Panel (panel.tsx) stays the titled container of the area screens.
 */

/**
 * White, hairline border, faint navy shadow, 12px radius. `overflow-clip` keeps rows inside the rounded corners
 * without making the card a scroll container. `interactive`: a card that is itself one link lifts a step on hover.
 * Children render directly inside the root (the OPD queue test reads `table.parentElement` as the card).
 */
export function Card({
  as: Tag = "section",
  className,
  interactive = false,
  children,
  ...rest
}: {
  as?: "section" | "div" | "article" | "li";
  className?: string;
  interactive?: boolean;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag
      className={cn(
        "min-w-0 overflow-clip rounded-card border border-line bg-surface shadow-card",
        interactive && "hover:border-line-2 hover:shadow-card-hover",
        className
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

/** A card or panel title with its basis beside it; the basis drops under the title where it does not fit. */
export function CardTitle({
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
    <div className="flex min-w-0 flex-1 basis-[150px] flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[8px]">
      <Heading id={id} className="text-card-title font-semibold text-ink">
        {title}
      </Heading>
      {note && <span className="text-label text-ink-3">{note}</span>}
    </div>
  );
}

/** A card's header row: title and basis on the left, one action on the right that stays on the title row. */
export function CardHeader({
  title,
  note,
  id,
  as,
  action,
  leading,
  className,
}: {
  title: string;
  note?: React.ReactNode;
  id?: string;
  as?: "h2" | "h3";
  action?: React.ReactNode;
  /** A small icon or dot before the title. */
  leading?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex min-h-[52px] flex-wrap items-center gap-x-[12px] gap-y-[6px] border-b border-line px-gutter-sm py-[12px] sm:px-gutter",
        className
      )}
    >
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      <CardTitle title={title} note={note} id={id} as={as} />
      {action && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-[6px]">{action}</div>}
    </header>
  );
}

/** A page section's heading outside any card: a 15px title, its basis, controls on the right that wrap under it. */
export function SectionHeader({
  title,
  note,
  id,
  actions,
  className,
}: {
  title: string;
  note?: React.ReactNode;
  id?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-[12px] flex flex-wrap items-end justify-between gap-x-[16px] gap-y-[10px]", className)}>
      <div className="flex min-w-0 flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[10px]">
        <h2 id={id} className="text-section-title font-semibold text-ink">
          {title}
        </h2>
        {note && <span className="text-label text-ink-3">{note}</span>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-[8px]">{actions}</div>}
    </div>
  );
}

/** The link a card header carries ("Open queue" and an arrow). 32px tall, 40px on touch. */
export function CardLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-[32px] items-center gap-[4px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]",
        className
      )}
    >
      {children}
      <ArrowRight size={13} strokeWidth={2} aria-hidden />
    </Link>
  );
}

/** An inline text link in the accent colour, for quiet lines, empty states and footers. */
export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("font-medium text-accent underline-offset-2 hover:underline", className)}>
      {children}
    </Link>
  );
}

/** A responsive grid of equal cards; `min` is the narrowest a card may get before the grid drops a column. */
export function CardGrid({
  children,
  min = 220,
  className,
  as: Tag = "div",
}: {
  children: React.ReactNode;
  min?: number;
  className?: string;
  as?: "div" | "ul";
}) {
  return (
    <Tag
      className={cn("grid gap-stack", className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` }}
    >
      {children}
    </Tag>
  );
}
