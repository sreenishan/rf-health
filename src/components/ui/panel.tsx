import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The standard content container: a white surface with a hairline border and
 * the faintest shadow. Used for meaningful groups, not for every element.
 */
export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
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
        "overflow-clip rounded-[12px] border border-line bg-white shadow-[var(--shadow-card)]",
        className
      )}
    >
      {(title || actions) && (
        <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-[20px] py-[10px]">
          {typeof title === "string" ? (
            <h2 className="text-[14px] font-semibold tracking-[-0.012em] text-ink">{title}</h2>
          ) : (
            title
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(bodyClassName ?? "p-[20px]")}>{children}</div>
    </section>
  );
}

/**
 * Every page opens the same way: optional breadcrumb, title, one-line
 * description, and the primary action on the right.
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
      {breadcrumb && <div className="mb-[8px] text-[12.5px] text-ink-3">{breadcrumb}</div>}
      <div className="flex flex-col gap-[16px] sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0 sm:min-w-[260px] sm:flex-1">
          <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.025em] text-ink">
            {title}
          </h1>
          {subtitle && (
            <div className="mt-[6px] text-[13.5px] leading-[20px] text-ink-3">{subtitle}</div>
          )}
        </div>
        {actions && <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ml-auto">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * Empty lists always explain themselves and offer the next action. No
 * illustrations: an icon tile, a title, one sentence, a button.
 */
export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-[24px] py-[56px] text-center">
      {icon && (
        <div className="mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-[12px] border border-line bg-surface-3 text-ink-3 [&_svg]:h-[22px] [&_svg]:w-[22px]">
          {icon}
        </div>
      )}
      <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
      <p className="mt-[6px] max-w-[440px] text-[13px] leading-[20px] text-ink-3">{message}</p>
      {action && <div className="mt-[20px]">{action}</div>}
    </div>
  );
}

/**
 * Label/value pair for record headers and summary strips. The value carries the
 * weight and the label recedes.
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
          "mt-[4px] text-[15px] font-semibold leading-[20px] tracking-[-0.01em] tnum",
          tone === "critical" ? "text-critical" : "text-ink"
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
        "mb-[20px] flex flex-wrap items-center gap-x-[32px] gap-y-[14px] rounded-[12px] border border-line bg-white px-[20px] py-[14px] shadow-[var(--shadow-card)]",
        className
      )}
    >
      {children}
    </div>
  );
}
