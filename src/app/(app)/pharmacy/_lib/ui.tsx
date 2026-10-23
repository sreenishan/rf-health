import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { fmtDate } from "@/lib/utils";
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

/* ── Rails and captions ──────────────────────────────────────────────────── */

/*
 * The rail's label/value lines (the counter, the charge and payer, the stock
 * notes) are the shared rail list since Wave 5 (WAVE-PLAN section 12): the
 * screens import RailList and RailRow from @/components/ui/rail-list, as the
 * lab and radiology screens do. A row whose label is a drug name passes
 * `wrap="label"`, so the long name wraps and the short fact holds.
 *
 * Field captions: the shared `Label htmlFor` (@/components/ui/field) since
 * Wave 5 (UI-34, WAVE-PLAN section 12), tied to the control's `id` so a screen
 * reader names the field by its caption. The id is unique on the page: a
 * control drawn once per row carries the row's id in it.
 */

/* ── Refusals ────────────────────────────────────────────────────────────── */

/**
 * What the counter would not do, and what to do instead. Red, because both
 * refusals are the same class of fact as an allergy warning: the system knows
 * something about the physical world that the person at the screen does not.
 */
export function RefusalNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-[20px] flex items-start gap-[12px] rounded-card border border-critical-border bg-critical-soft px-[16px] py-[12px] sm:px-gutter">
      <AlertTriangle size={16} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0 text-critical" />
      <div className="min-w-0">
        <p className="text-body-sm font-semibold text-critical">{title}</p>
        <p className="mt-[2px] text-label text-ink-2">{children}</p>
      </div>
    </div>
  );
}

/* ── Small inline marks ──────────────────────────────────────────────────── */

/** The unobtrusive "nothing here" mark for a numeric cell. */
export const DASH = <span className="text-ink-3">–</span>;
