import * as React from "react";
import { cn } from "@/lib/utils";
import { CardTitle } from "./card";
import { FIGURE_SIZE, FIGURE_TONE } from "./stat";

/**
 * The page and panel building blocks of the area screens, in the design-system tokens (globals.css) and the
 * released look of #20-#22. Server-compatible: no "use client", no hooks.
 */

/**
 * EmptyState lives in empty-state.tsx (block, compact and line variants); every
 * `import { EmptyState } from "@/components/ui/panel"` keeps working through this named re-export.
 */
export { EmptyState } from "./empty-state";

/**
 * The standard content container: a white surface with a hairline border and
 * the faintest shadow. Used for meaningful groups, not for every element.
 *
 * DOM order is behaviour: the header (title, then actions) comes before the
 * body, so the browser's implicit submission and tests/support/form-scan.ts
 * meet a header button first, as they always have. The border stays a
 * `border-<colour>` utility so a caller's `border-warn-border` replaces it.
 * `note`: the basis beside a string title (ignored for a custom title).
 */
export function Panel({
  title,
  note,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        // overflow-clip, not overflow-hidden: it still clips to the rounded
        // corners but does not make the panel a scroll container, so sticky
        // elements inside (a note's Sign & Save bar, section bands) still stick.
        "overflow-clip rounded-card border border-line bg-surface shadow-card",
        className
      )}
    >
      {(title || actions) && (
        <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-[12px] gap-y-[6px] border-b border-line px-gutter py-[10px]">
          {typeof title === "string" ? (
            note ? (
              <CardTitle title={title} note={note} />
            ) : (
              <h2 className="text-card-title font-semibold text-ink">{title}</h2>
            )
          ) : (
            title
          )}
          {actions && <div className="flex flex-wrap items-center gap-[8px]">{actions}</div>}
        </header>
      )}
      <div className={cn(bodyClassName ?? "p-gutter")}>{children}</div>
    </section>
  );
}

/**
 * Every page opens the same way: optional breadcrumb, title, one-line
 * description, and the primary action on the right. The breadcrumb slot is a
 * plain <div>: the app header already carries the one breadcrumb navigation.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  breadcrumb?: React.ReactNode;
}) {
  return (
    <div className="mb-[24px]">
      {breadcrumb && <div className="mb-[8px] text-label text-ink-3">{breadcrumb}</div>}
      <div className="flex flex-col gap-[16px] sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0 sm:min-w-[260px] sm:flex-1">
          <h1 className="text-page-title font-semibold text-ink">{title}</h1>
          {subtitle && <div className="mt-[6px] text-body text-ink-3">{subtitle}</div>}
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-[8px] sm:ml-auto">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * Label/value pair for record headers and summary strips. The value carries the
 * weight and the label recedes. Test hook: the `.microlabel` holds the label.
 * The value takes the figure scale's 15/20 step (stat.tsx).
 */
export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "critical";
}) {
  return (
    <div className="min-w-0">
      <div className="microlabel">{label}</div>
      <div
        className={cn(
          "mt-[4px] font-semibold tnum",
          FIGURE_SIZE.xs,
          FIGURE_TONE[tone === "critical" ? "critical" : "default"]
        )}
      >
        {value}
      </div>
    </div>
  );
}

/**
 * A strip of figures above a work surface: bed occupancy, queue counts, bill
 * totals. One white instrument panel (pages add their own hairline dividers),
 * not a row of separate cards.
 */
export function StatStrip({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-[20px] flex flex-wrap items-center gap-x-[32px] gap-y-[14px] rounded-card border border-line bg-surface px-gutter py-[14px] shadow-card",
        className
      )}
    >
      {children}
    </div>
  );
}
