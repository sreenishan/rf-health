import * as React from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { TONE_SOFT } from "@/components/ui/tone";

/**
 * StatusScreen (UI-25 rest): the one surface for the screens that stand in for a page: not found, no access and
 * the error screens. Each has exactly one h1 (the screen's title), so `pageShown` and a screen reader's heading
 * list find it; the shell stays in place around it.
 *
 * API
 *  <StatusScreen tone="warn" icon={<ShieldX />} title="No access to this screen" message="..." actions={...} />
 *    icon       a lucide icon; drawn at 22px in a 48px tile in the tone's soft ground (decorative, aria-hidden)
 *    tone       "neutral" (default: not found) | "info" | "warn" (no access) | "critical" (an error)
 *    title      the screen's h1, word for word as today (tests match these titles exactly)
 *    message    one or two sentences under the title
 *    actions    optional; the buttons or links (the first is the way forward, e.g. Try Again)
 *    children   optional; anything else under the actions (rare)
 *    className  on the outer centring wrapper (the print error adds its no-print, A4-column classes here)
 *
 * Words are the caller's: this file adds none. Test hook: `data-status-screen` on the card. Server-compatible
 * and free of hooks, so the client error boundaries (error.tsx) can render it too.
 */
export function StatusScreen({
  icon,
  tone = "neutral",
  title,
  message,
  actions,
  children,
  className,
}: {
  icon: React.ReactNode;
  tone?: "neutral" | "info" | "warn" | "critical";
  title: string;
  message: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-[50vh] items-center justify-center", className)}>
      <Card
        as="div"
        data-status-screen={tone}
        className="w-full max-w-[480px] px-[24px] py-[32px] text-center sm:px-[32px] sm:py-[40px]"
      >
        <div
          aria-hidden
          className={cn(
            "mx-auto mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-card border [&_svg]:h-[22px] [&_svg]:w-[22px]",
            TONE_SOFT[tone]
          )}
        >
          {icon}
        </div>
        <h1 className="text-balance text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-ink">{title}</h1>
        <p className="mx-auto mt-[6px] max-w-[400px] text-pretty text-body text-ink-3">{message}</p>
        {actions && <div className="mt-[22px] flex flex-wrap items-center justify-center gap-[8px]">{actions}</div>}
        {children}
      </Card>
    </div>
  );
}
