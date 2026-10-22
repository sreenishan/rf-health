import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Empty lists always explain themselves and offer the next step. No illustrations.
 *  - "block" (default): the centred state of a page or panel: icon tile, h3 title, one sentence, actions.
 *  - "compact": one row inside a card, for a list that is empty as a normal state (the dashboard's DashEmpty).
 *  - "line": one quiet line with the next step beside it (the dashboard's QuietLine).
 * The title element is fixed by the variant; there is no heading-level option (owner decision D-52 A).
 */
export function EmptyState({
  icon,
  title,
  message,
  action,
  variant = "block",
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  message?: React.ReactNode;
  action?: React.ReactNode;
  variant?: "block" | "compact" | "line";
  className?: string;
}) {
  if (variant === "line") {
    return (
      <p
        className={cn(
          "flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-gutter-sm py-[14px] text-[13px] text-ink-3 sm:px-gutter",
          className
        )}
      >
        <span>{title}</span>
        {action}
      </p>
    );
  }
  if (variant === "compact") {
    return (
      <div className={cn("flex items-start gap-[12px] px-gutter-sm py-[16px] sm:px-gutter", className)}>
        {icon && (
          <span
            aria-hidden
            className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-3 [&_svg]:h-[16px] [&_svg]:w-[16px]"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <p className="text-body font-medium text-ink">{title}</p>
          {message && <p className="mt-[2px] text-label text-ink-3">{message}</p>}
          {action && <div className="mt-[8px]">{action}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col items-center justify-center px-[24px] py-[48px] text-center", className)}>
      {icon && (
        <div
          aria-hidden
          className="mb-[14px] flex h-[44px] w-[44px] items-center justify-center rounded-card border border-line bg-surface-3 text-ink-3 shadow-card [&_svg]:h-[20px] [&_svg]:w-[20px]"
        >
          {icon}
        </div>
      )}
      <h3 className="text-card-title font-semibold text-ink">{title}</h3>
      {message && <p className="mt-[4px] max-w-[440px] text-pretty text-body text-ink-3">{message}</p>}
      {action && <div className="mt-[18px] flex flex-wrap items-center justify-center gap-[8px]">{action}</div>}
    </div>
  );
}
