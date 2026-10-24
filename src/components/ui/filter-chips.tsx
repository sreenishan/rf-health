import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LinkPending } from "./link-pending";

/**
 * Filter chips: a row of rounded links that narrow one list (a status, a worklist tab), each with its count.
 * The released look of the Appointments List status chips (#21, `appointments/_lib/list-view.tsx`), which also
 * replaces the chip rows of `/follow-ups` and `/surgeries` (WAVE-PLAN section 12).
 *
 * API
 *  <FilterChips label="Status" items={[{ href, label, current, count, icon, attention }]} />
 *    label             the nav's accessible name (e.g. "Status", "Follow-up tabs", "Surgery lists"); keep the
 *                      name the screen's tests already use
 *    items[].href      the full link, built by the caller with its own params (plain GET links: Back and a
 *                      shared URL keep the filter)
 *    items[].label     the chip's word
 *    items[].current   the chosen chip: aria-current="page", accent ground and a semibold label
 *    items[].count     optional; a small tabular pill after the label (0 shows, quietly). It stays inside the
 *                      link, so the link's name is "label count" (tests match /^Label/)
 *    items[].icon      optional decorative lucide icon before the label (aria-hidden)
 *    items[].attention optional; the count needs attention (e.g. Overdue with anything in it): drawn in the warn
 *                      tone while the chip is not the current one. The label says it in words too
 *    pendingIndicator  optional; the pressed chip shows a spinner while its page loads (as SegmentedNav)
 *    className         on the <nav> (default "min-w-0"); any data-* / aria attribute passes through to it
 *
 * Markup: nav[aria-label] > ul > li > a. Server-compatible: no "use client", no hooks (LinkPending is the
 * client island, as in SegmentedNav). The hover fade names its properties (color, background, border):
 * Tailwind v4's transition-colors also fades outline-color, which drew the focus ring from the text colour
 * into teal instead of in the accent at once.
 */

export type FilterChipItem = {
  href: string;
  label: string;
  current?: boolean;
  count?: number;
  icon?: LucideIcon;
  attention?: boolean;
};

export function FilterChips({
  label,
  items,
  pendingIndicator = false,
  className,
  ...rest
}: {
  label: string;
  items: FilterChipItem[];
  pendingIndicator?: boolean;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <nav {...rest} aria-label={label} className={cn("min-w-0", className)}>
      <ul className="flex flex-wrap gap-[6px]">
        {items.map((it) => {
          const Icon = it.icon;
          const current = Boolean(it.current);
          const n = it.count;
          return (
            <li key={it.href + it.label}>
              <Link
                href={it.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex h-[30px] items-center gap-[6px] whitespace-nowrap rounded-full border px-[11px] text-label motion-safe:transition-[color,background-color,border-color] pointer-coarse:h-[36px]",
                  current
                    ? "border-accent-border bg-accent-soft font-semibold text-accent"
                    : "border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2"
                )}
              >
                {Icon && <Icon size={13} strokeWidth={2} aria-hidden className={current ? undefined : "text-ink-3"} />}
                {it.label}
                {n !== undefined && (
                  <span
                    className={cn(
                      "min-w-[20px] rounded-full px-[6px] text-center text-micro font-semibold tnum",
                      current
                        ? "bg-surface text-accent"
                        : it.attention && n > 0
                          ? "bg-warn-soft text-warn"
                          : n
                            ? "bg-surface-2 text-ink-2"
                            : "text-ink-3"
                    )}
                  >
                    {n.toLocaleString("en-IN")}
                  </span>
                )}
                {pendingIndicator && <LinkPending id={it.href} />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
