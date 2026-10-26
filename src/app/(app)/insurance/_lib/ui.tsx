import * as React from "react";
import { cn } from "@/lib/utils";
import { CLAIM_STATUS, PREAUTH_STATUS } from "@/lib/constants";
import { Badge, type Tone } from "@/components/ui/badge";
import { FIGURE_TONE, type FigureTone } from "@/components/ui/stat";

/**
 * Insurance-desk visual pieces.
 *
 * The shared primitives carry the application's language and every screen here
 * uses them: the figure scale (`StatValue`, `FigureValue`), the worklists'
 * figure card (`FigureCard`, @/components/figure-card), the rail's label/value
 * list (`RailList`, `RailRow`), the settlement stack (`LedgerRow`) and the
 * field captions (`Label htmlFor`, UI-34) replace this module's own copies
 * (WAVE-PLAN section 12, Wave 6). What stays here is what only the insurance
 * desk needs: its status pills, a bar that shows a running bill against what
 * the payer has actually sanctioned, and the read-only facts of a recorded
 * document.
 *
 * Nothing here computes anything. Amounts arrive already formatted with `inr()`
 * so the arithmetic lives in @/lib/money and @/lib/billing alone.
 */

/* ────────────────────────────────────────────────────────────────────────────
 * Status
 * Semantic tone is fixed here so a pre-auth or a claim reads the same on the
 * worklist, on the record and in the rail:
 *   in progress → info, partial / queried → warn, done → ok, refused → critical.
 * ──────────────────────────────────────────────────────────────────────────── */

export const PREAUTH_TONE: Record<string, Tone> = {
  requested: "info",
  approved: "ok",
  partially_approved: "warn",
  rejected: "critical",
};

export const CLAIM_TONE: Record<string, Tone> = {
  submitted: "info",
  queried: "warn",
  settled: "ok",
  rejected: "critical",
};

export function PreauthBadge({ status }: { status: string }) {
  return (
    <Badge tone={PREAUTH_TONE[status] ?? "neutral"} dot>
      {PREAUTH_STATUS[status as keyof typeof PREAUTH_STATUS] ?? status}
    </Badge>
  );
}

export function ClaimBadge({ status }: { status: string }) {
  return (
    <Badge tone={CLAIM_TONE[status] ?? "neutral"} dot>
      {CLAIM_STATUS[status as keyof typeof CLAIM_STATUS] ?? status}
    </Badge>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Bars
 * Both are drawn on the shared Progress geometry (a 6px rounded bar on the
 * hairline track, ui/progress.tsx) but keep their own two-step colouring, so
 * they stay here. Decorative: the words beside each bar say the same thing.
 * ──────────────────────────────────────────────────────────────────────────── */

const BAR = "flex h-[6px] w-full overflow-hidden rounded-full bg-line";

/**
 * The running bill against the sanctioned amount.
 *
 * Under approval the consumed part is green on the track, and the track that
 * remains is the headroom left to spend. Once the bill passes the sanction the
 * part within the approval fades to a light amber and the part beyond it sets
 * solid amber: the excess is the only thing on the bar that matters then.
 */
export function CoverageBar({
  approved,
  billed,
  className,
}: {
  approved: number | null;
  billed: number;
  className?: string;
}) {
  // Nothing sanctioned yet: an empty track, so the row still has its shape and
  // a reader can see at a glance which stays are running unauthorised.
  if (approved === null || approved <= 0) {
    return <div aria-hidden className={cn(BAR, className)} />;
  }

  const denom = Math.max(approved, billed, 1);
  const within = (Math.min(billed, approved) / denom) * 100;
  const excess = (Math.max(0, billed - approved) / denom) * 100;

  return (
    <div aria-hidden className={cn(BAR, className)}>
      <div className={cn("h-full", excess > 0 ? "bg-warn/40" : "bg-ok")} style={{ width: `${within}%` }} />
      {excess > 0 && <div className="h-full bg-warn" style={{ width: `${excess}%` }} />}
    </div>
  );
}

/**
 * Where a claim's money actually went: settled, disallowed, and the part still
 * outstanding. Three semantic colours on one track (green recovered, red
 * written off, a light amber still owed), so a claim that was paid in full and
 * one that was half disallowed never look alike at a glance.
 */
export function RecoveryBar({
  claimed,
  settled,
  disallowed,
  className,
}: {
  claimed: number;
  settled: number;
  disallowed: number;
  className?: string;
}) {
  const denom = Math.max(claimed, 1);
  const paid = (Math.min(settled, claimed) / denom) * 100;
  const cut = (Math.min(disallowed, Math.max(0, claimed - settled)) / denom) * 100;

  return (
    <div aria-hidden className={cn(BAR, "bg-warn/40", className)}>
      <div className="h-full bg-ok" style={{ width: `${paid}%` }} />
      <div className="h-full bg-critical" style={{ width: `${cut}%` }} />
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Facts
 * ──────────────────────────────────────────────────────────────────────────── */

export type FactTone = "default" | "warn" | "ok" | "critical" | "muted";

/** A fact's value colour, on the figure scale's tones (ui/stat.tsx). */
const FACT_TONE: Record<FactTone, FigureTone> = {
  default: "default",
  warn: "warn",
  ok: "ok",
  critical: "critical",
  muted: "quiet",
};

/**
 * A read-only fact on a recorded document: request number, decision date,
 * settled amount. The value carries the weight; the caption recedes.
 *
 * Test hook (tests/insurance-amounts.spec.ts, enter-guard.spec.ts): a
 * `.microlabel` holding exactly the caption, followed by its value as the next
 * sibling `div`.
 */
export function Fact({
  label,
  value,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  tone?: FactTone;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="microlabel">{label}</div>
      <div
        className={cn(
          "mt-[4px] break-words text-card-title tnum",
          tone === "muted" ? "font-medium" : "font-semibold",
          FIGURE_TONE[FACT_TONE[tone]]
        )}
      >
        {value}
      </div>
    </div>
  );
}

/** A grid of facts: two a row on a phone, four from 768px, with the panel's gutters. */
export function FactGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    // Four facts to a row from 640px of card, two below it: the card's own width, not the window's, so beside
    // the rail at 1280 a request or claim number never breaks across two lines. A fact that takes the whole row
    // spans FACT_ROW.
    <div className={cn("@container", className)}>
      <div className="grid grid-cols-2 gap-x-[16px] gap-y-[14px] px-gutter-sm py-[16px] sm:px-gutter @min-[640px]:grid-cols-4">
        {children}
      </div>
    </div>
  );
}

/** A fact that takes the whole row of its FactGrid (the diagnosis, the payer's remarks). */
export const FACT_ROW = "col-span-2 @min-[640px]:col-span-4";

/** The quiet line under a compact form or a fact grid: what the buttons beside it will do. */
export const FOOTER_NOTE = "text-label text-ink-3";

/**
 * A form's footer bar: the note on the left, the buttons on the right, wrapping
 * under it on a narrow screen. On the raised neutral ground, under a hairline.
 */
export const FORM_FOOTER =
  "flex flex-col gap-[12px] border-t border-line bg-surface-3 px-gutter-sm py-[12px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-gutter";
