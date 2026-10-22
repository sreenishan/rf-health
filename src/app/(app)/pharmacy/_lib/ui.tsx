import * as React from "react";
import { AlertTriangle, type LucideIcon } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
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

/* ── Figures ─────────────────────────────────────────────────────────────── */

/** One figure of a pharmacy screen's summary card. */
export type PharmacyFigure = {
  label: string;
  /** A count (printed with Indian digit grouping) or an already formatted amount. */
  value: number | string;
  /** Decorative: the label says it in words. */
  icon: LucideIcon;
  /** The figure's colour; only where the state is the point, and the words say it too. */
  tone?: FigureTone;
  /** One line of support under the number. */
  note?: React.ReactNode;
};

/** Columns of the card by how many figures it holds: two a row on a phone, one row from a wide card. */
const GRID: Record<number, string> = {
  3: "grid-cols-2 @min-[560px]:grid-cols-3",
  4: "grid-cols-2 @min-[720px]:grid-cols-4",
  5: "grid-cols-2 @min-[560px]:grid-cols-3 @min-[960px]:grid-cols-5",
  6: "grid-cols-2 @min-[560px]:grid-cols-3 @min-[1024px]:grid-cols-6",
};

/** The last cell of an odd count, which would otherwise sit beside an empty slot. */
const LAST_SPAN: Record<number, string> = {
  3: "col-span-2 @min-[560px]:col-span-1",
  5: "col-span-2 @min-[960px]:col-span-1",
};

/** The icon takes the figure's tone; a plain figure keeps the quiet ink. */
const ICON_TONE: Partial<Record<FigureTone, string>> = {
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

/**
 * A pharmacy screen's figures on the shared figure card (the OPD Queue's look,
 * #22): one white card of cells with hairline separators, each a micro-label, a
 * decorative icon, the number on the shared figure scale (FigureValue, the
 * 22px secondary step, so six figures and rupee amounts fit one row) and one
 * line of support. Replaces the local `Figure` strip of Dispensing, Ward
 * Indents and Stock on Hand (WAVE-PLAN section 12). Presentation only: every
 * number is made by the page and passed in unchanged, with the tones it had.
 *
 * Layout (container queries on the card's own width): two cells a row on a
 * phone, three from a 560px card, all in one row from a wide card. Test hook:
 * each figure's `.microlabel` holds exactly its label, and its cell holds the
 * value and the note (StatCell).
 */
export function PharmacySummary({ label, figures }: { label: string; figures: PharmacyFigure[] }) {
  const n = figures.length;
  return (
    <section aria-label={label} className="@container mb-[20px]">
      <Card as="div">
        <ul className={cn("grid gap-px bg-line", GRID[n] ?? GRID[6])}>
          {figures.map((f, i) => {
            const Icon = f.icon;
            const tone = f.tone ?? "default";
            return (
              <StatCell
                key={f.label}
                label={f.label}
                icon={<Icon strokeWidth={2} />}
                iconClassName={ICON_TONE[tone]}
                className={i === n - 1 ? LAST_SPAN[n] : undefined}
              >
                <FigureValue
                  value={typeof f.value === "number" ? f.value.toLocaleString("en-IN") : f.value}
                  size="md"
                  tone={tone}
                  className="mt-[6px]"
                />
                {f.note && <span className="mt-[2px] text-label text-ink-3">{f.note}</span>}
              </StatCell>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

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

/**
 * The rail's label/value lines (the counter, the charge and payer, the stock
 * notes): the shared rail list since Wave 5 (WAVE-PLAN section 12), re-exported
 * by name so the screens' imports keep working. Same `dl > div > dt + dd`
 * structure, 12px caption left and fact right, same tones. A row whose label
 * is a drug name passes `wrap="label"`, so the long name wraps and the short
 * fact holds (as this module's own copy always laid it out).
 */
export { RailList, RailRow } from "@/components/ui/rail-list";

/*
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
