import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LinkPending } from "./link-pending";

export type SegmentedNavItem = { href: string; label: string; current?: boolean; icon?: LucideIcon };

/** Link height and padding per size. sm: a filter or period switch. md: a page's primary view switch. */
const SIZE = {
  sm: "h-[30px] px-[10px] pointer-coarse:h-[36px]",
  md: "h-[32px] px-[12px] pointer-coarse:h-[38px]",
} as const;

/**
 * A row of links that pick one of a few views: a <nav> with its own name; the current link carries
 * aria-current="page", a raised white ground and a ring (and, at md, a semibold label and its icon in the accent),
 * so it is never shown by colour alone. Plain links: Back and a shared URL keep the choice.
 *  - `pendingIndicator`: the pressed link shows a spinner while its page loads (and tells a BusyRegion).
 *  - `fill`: below 640px the control takes the full width in equal parts.
 */
export function SegmentedNav({
  label,
  items,
  pendingIndicator = false,
  size = "sm",
  fill = false,
  className,
}: {
  label: string;
  items: SegmentedNavItem[];
  pendingIndicator?: boolean;
  size?: "sm" | "md";
  fill?: boolean;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn(fill ? "w-full sm:w-auto" : "inline-flex max-w-full", className)}>
      <ul className={cn("flex gap-[2px] rounded-control border border-line bg-surface-2 p-[2px]", !fill && "flex-wrap")}>
        {items.map((it) => {
          const Icon = it.icon;
          return (
            <li key={it.href + it.label} className={fill ? "flex-1 sm:flex-none" : undefined}>
              <Link
                href={it.href}
                aria-current={it.current ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-[6px] whitespace-nowrap rounded-chip text-label font-medium motion-safe:transition-colors",
                  SIZE[size],
                  fill && "w-full justify-center",
                  it.current
                    ? cn("bg-surface text-ink shadow-card ring-1 ring-line-2", size === "md" && "font-semibold")
                    : "text-ink-2 hover:bg-surface hover:text-ink active:bg-surface-3"
                )}
              >
                {Icon && (
                  <Icon
                    size={14}
                    strokeWidth={2}
                    aria-hidden
                    className={cn("shrink-0", it.current ? "text-accent" : "text-ink-3")}
                  />
                )}
                {it.label}
                {pendingIndicator && <LinkPending id={it.href} />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
