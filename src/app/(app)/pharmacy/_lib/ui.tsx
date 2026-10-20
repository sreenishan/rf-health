import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import type { BatchState, StockBatch } from "./data";

/**
 * Pharmacy-local visual pieces.
 *
 * The shared primitives in @/components/ui carry the application's language and
 * every screen here uses them. These extras carry the one thing a store screen
 * needs that no other screen does: the state of a batch, said the same way in
 * eight places — a picker option, a stock row, a rail note and a refusal.
 *
 * Nothing here reads the database or computes stock. Batch state arrives already
 * derived from ./data, so the screen and the server action can never disagree
 * about whether a batch is issuable.
 */

/* ── Batch state ─────────────────────────────────────────────────────────────
 * Semantic and fixed: amber is a batch approaching expiry, red is one past it.
 * Anything in date and outside the window is unremarkable and stays neutral. */

const BATCH_TONE: Record<BatchState, Tone> = {
  ok: "neutral",
  expiring: "warn",
  expired: "critical",
};

export function BatchBadge({ batch }: { batch: Pick<StockBatch, "state" | "daysToExpiry"> }) {
  if (batch.state === "expired") {
    return (
      <Badge tone="critical" dot>
        Expired {-batch.daysToExpiry}d ago
      </Badge>
    );
  }
  if (batch.state === "expiring") {
    return (
      <Badge tone="warn" dot>
        Expires in {batch.daysToExpiry}d
      </Badge>
    );
  }
  return <Badge tone={BATCH_TONE.ok}>In date</Badge>;
}

/** "BN-4471 · exp 12 Mar 2027 · 120 left" — one batch in one line of text. */
export function batchOptionLabel(batch: StockBatch, unit: string): string {
  const expiry = batch.state === "expired" ? "EXPIRED" : "exp";
  return `${batch.batchNo} · ${expiry} ${fmtDate(batch.expiryAt)} · ${batch.qtyOnHand} ${unit}`;
}

/* ── Figures and rails ───────────────────────────────────────────────────── */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-3",
  warn: "text-warn",
  ok: "text-ok",
  critical: "text-critical",
} as const;

const FIGURE_SIZE = {
  xl: "text-[27px] leading-none tracking-[-0.03em]",
  lg: "text-[22px] leading-none tracking-[-0.025em]",
  md: "text-[16px] leading-none tracking-[-0.015em]",
} as const;

/** A caption that recedes over a number that does not. Tabular, always. */
export function Figure({
  label,
  value,
  note,
  tone = "default",
  size = "lg",
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: keyof typeof FIGURE_TONE;
  size?: keyof typeof FIGURE_SIZE;
}) {
  return (
    <div className="min-w-0">
      <div className="microlabel">{label}</div>
      <div className={cn("tnum mt-1.5 font-semibold", FIGURE_SIZE[size], FIGURE_TONE[tone])}>
        {value}
      </div>
      {note && <div className="mt-1 text-[11px] leading-tight text-ink-3">{note}</div>}
    </div>
  );
}

/** Label/value line for the right rail — reads as a spec sheet. */
export function RailRow({
  label,
  value,
  tone = "default",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  tone?: "default" | "warn" | "critical" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[6px] text-[12px] leading-snug">
      <dt className="min-w-0 text-ink-3">{label}</dt>
      <dd
        className={cn(
          "tnum shrink-0 text-right font-medium",
          tone === "warn"
            ? "text-warn"
            : tone === "critical"
              ? "text-critical"
              : tone === "muted"
                ? "text-ink-3"
                : "text-ink"
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export function RailList({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}

/**
 * Field caption inside a compact tool — table-head weight, sitting on its
 * control, and tied to it by `htmlFor`, the control's `id` (UI-34), so a
 * screen reader names the field by its caption. The id is unique on the page:
 * a control drawn once per row carries the row's id in it.
 */
export function Cap({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="microlabel mb-1 block">
      {children}
    </label>
  );
}

/* ── Refusals ────────────────────────────────────────────────────────────── */

/**
 * What the counter would not do, and what to do instead. Red, because both
 * refusals are the same class of fact as an allergy warning: the system knows
 * something about the physical world that the person at the screen does not.
 */
export function RefusalNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-md border border-critical-border bg-critical-soft px-3 py-2.5">
      <AlertTriangle size={15} strokeWidth={2.5} className="mt-px shrink-0 text-critical" />
      <div className="min-w-0">
        <p className="text-[12.5px] font-semibold leading-tight text-critical">{title}</p>
        <p className="mt-1 text-[12px] leading-snug text-ink-2">{children}</p>
      </div>
    </div>
  );
}

/* ── Small inline marks ──────────────────────────────────────────────────── */

/** The unobtrusive "nothing here" mark for a numeric cell. */
export const DASH = <span className="text-ink-3">–</span>;
