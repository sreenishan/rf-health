import * as React from "react";
import { AlertTriangle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_SOFT } from "./tone";

/**
 * Notice: a callout that stops the user before they go on. A refusal that came
 * back, a slot that is not available, a visit already open today, a likely
 * duplicate registration, a password that must be changed first. The look of
 * the shared inpatient warning (`inpatient-notice.tsx`): the tone's soft ground
 * and hairline, an icon in the tone, a semibold first line in ink (a <p>, never
 * a heading) and the detail in secondary ink. Wave 2 promoted it from the
 * booking screens (`appointments/_lib/scheduling-ui.tsx`) so the registration
 * and account warnings share it.
 *
 * API
 *  <Notice tone="warn" title="…" actions={<SubmitButton …/>} role="alert">detail</Notice>
 *    tone       critical | warn | info | ok; the words always say it too
 *    title      optional first line (semibold, ink)
 *    icon       optional lucide icon (default AlertTriangle), decorative (aria-hidden)
 *    actions    optional; on the right from 640px, under the words below it
 *    className  on the outer box (margins are the caller's: the box has none)
 *    role, data-* and any other div attribute pass through (refusals and
 *    held-back confirmations are role="alert", as the tests read them)
 *
 * Server-compatible: no "use client", no hooks.
 */

/** The tones a notice takes. */
export type NoticeTone = "critical" | "warn" | "info" | "ok";

export function Notice({
  tone,
  title,
  icon: Icon = AlertTriangle,
  actions,
  children,
  className,
  ...rest
}: {
  tone: NoticeTone;
  title?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children" | "title">) {
  return (
    <div
      {...rest}
      className={cn(
        "flex flex-col gap-[12px] rounded-card border px-gutter-sm py-[14px] sm:flex-row sm:items-center sm:justify-between",
        TONE_SOFT[tone],
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-[10px]">
        <Icon size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
        <div className="min-w-0 text-body-sm leading-[19px] text-ink-2">
          {title && <p className="text-body font-semibold text-ink">{title}</p>}
          {children}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-[8px]">{actions}</div>}
    </div>
  );
}
