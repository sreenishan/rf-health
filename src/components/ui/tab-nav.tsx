import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LinkPending } from "./link-pending";

/**
 * Underline tabs: the views of one page as links on a hairline, the current one underlined in the accent. From
 * the patient record's tabs (`patients/[id]/page.tsx`, UI-09) and the Audit Log views (`audit/page.tsx`)
 * (WAVE-PLAN section 12).
 *
 * API
 *  <TabNav label="Patient record" data-record-tabs density="compact" wrap items={[...]}>
 *    <CurrentTabInView current={tab} />
 *  </TabNav>
 *    label            the nav's accessible name (keep the screen's own: "Patient record", "Audit Log views")
 *    items[].href     the tab's link (plain GET links: Back and a shared URL keep the tab)
 *    items[].label    the tab's word
 *    items[].current  the shown tab: aria-current="page", accent underline, semibold label, accent icon
 *    items[].icon     optional decorative lucide icon (aria-hidden)
 *    items[].count    optional; a small tabular pill after the label (null or undefined draws none)
 *    density          "default" (14px tab padding, icons always) | "compact" (10px padding, icons only from
 *                     2xl, so eight tabs fit one row from 1280: the record, UI-09)
 *    wrap             false (default: one row; the strip scrolls sideways if it must) | true (below 1280 the tabs
 *                     wrap to a second row rather than hide; one row from 1280)
 *    trayOnPhone      optional, with wrap; below 640px the wrapped tabs sit in one bordered tray as segments (the
 *                     SegmentedNav look: the current one raised on the surface with a ring), so several rows of
 *                     tabs read as one set rather than unruled rows of links; from 640px the underline tabs.
 *                     Every tab stays in view: no sideways scroll on a phone (D22)
 *    pendingIndicator optional; the pressed tab shows a spinner while its page loads (as SegmentedNav)
 *    className        on the <nav> (default bottom margin 20px); data-* attributes pass through (data-record-tabs)
 *    children         rendered inside the nav after the list, i.e. inside the scroller (CurrentTabInView)
 *
 * Every tab carries `focus-inset` (UI-09): the focus ring is drawn inside the tab, so the strip's scroller can
 * never clip it (ui-layout-fixes.spec.ts reads outline width + offset <= 0). The hover fade names its properties
 * (color, background, border): Tailwind v4's transition-colors also fades outline-color, which drew the focus ring
 * from the text colour into teal instead of in the accent at once. Markup: nav > ul > li > a.
 * Server-compatible: no "use client", no hooks (LinkPending is the client island, as in SegmentedNav).
 */

export type TabNavItem = {
  href: string;
  label: string;
  current?: boolean;
  icon?: LucideIcon;
  count?: number | null;
};

const DENSITY = {
  default: { list: "gap-[4px]", tab: "gap-[8px] px-[14px]", icon: "" },
  compact: { list: "gap-x-[2px]", tab: "gap-[6px] px-[10px]", icon: "hidden 2xl:block" },
} as const;

export function TabNav({
  label,
  items,
  density = "default",
  wrap = false,
  pendingIndicator = false,
  trayOnPhone = false,
  className,
  children,
  ...rest
}: {
  label: string;
  items: TabNavItem[];
  density?: "default" | "compact";
  wrap?: boolean;
  pendingIndicator?: boolean;
  trayOnPhone?: boolean;
  className?: string;
  children?: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  const d = DENSITY[density];
  return (
    <nav {...rest} aria-label={label} className={cn("-mx-[4px] mb-[20px] overflow-x-auto px-[4px]", className)}>
      <ul
        className={cn(
          "flex border-b border-line",
          d.list,
          wrap ? "flex-wrap xl:min-w-max xl:flex-nowrap" : "min-w-max",
          trayOnPhone && "max-sm:gap-[2px] max-sm:rounded-control max-sm:border max-sm:border-line max-sm:bg-surface-2 max-sm:p-[2px]"
        )}
      >
        {items.map((it) => {
          const Icon = it.icon;
          const on = Boolean(it.current);
          return (
            <li key={it.href + it.label}>
              <Link
                href={it.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "focus-inset -mb-px flex h-[44px] items-center whitespace-nowrap border-b-2 text-body motion-safe:transition-[color,background-color,border-color]",
                  d.tab,
                  on
                    ? "border-accent font-semibold text-ink"
                    : "border-transparent text-ink-2 hover:border-line-2 hover:text-ink",
                  trayOnPhone && "max-sm:mb-0 max-sm:h-[36px] max-sm:rounded-chip max-sm:border-b-0 max-sm:text-label",
                  trayOnPhone && (on ? "max-sm:bg-surface max-sm:shadow-card max-sm:ring-1 max-sm:ring-line-2" : "max-sm:hover:bg-surface")
                )}
              >
                {Icon && (
                  <Icon
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden
                    className={cn("shrink-0", d.icon, on ? "text-accent" : "text-ink-3")}
                  />
                )}
                {it.label}
                {it.count != null && (
                  <span
                    className={cn(
                      "min-w-[20px] rounded-full px-[6px] text-center text-micro font-semibold tnum",
                      on ? "bg-accent-soft text-accent" : "bg-surface-2 text-ink-3"
                    )}
                  >
                    {it.count.toLocaleString("en-IN")}
                  </span>
                )}
                {pendingIndicator && <LinkPending id={it.href} />}
              </Link>
            </li>
          );
        })}
      </ul>
      {children}
    </nav>
  );
}
