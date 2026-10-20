import * as React from "react";
import { cn } from "@/lib/utils";
import { CLAIM_STATUS, PREAUTH_STATUS } from "@/lib/constants";
import { Badge, type Tone } from "@/components/ui/badge";

/**
 * Insurance-desk visual pieces.
 *
 * The shared primitives in @/components/ui carry the application's language and
 * every screen here uses them. These extras carry the two things the insurance
 * desk needs that no other screen does: money set large enough to be compared
 * at a glance against another number, and a bar that shows a running bill
 * against what the payer has actually sanctioned.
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
 * Figures
 * ──────────────────────────────────────────────────────────────────────────── */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-2",
  warn: "text-warn",
  ok: "text-ok",
  info: "text-info",
  critical: "text-critical",
} as const;

const FIGURE_SIZE = {
  /** The one number the desk watches: sanctioned against billed. */
  xl: "text-[27px] leading-none tracking-[-0.03em]",
  lg: "text-[19px] leading-none tracking-[-0.02em]",
  md: "text-[16px] leading-none tracking-[-0.015em]",
} as const;

/**
 * A caption that recedes over a number that does not. Tabular by default —
 * every figure on these screens is one a reader compares against another.
 */
export function Figure({
  label,
  value,
  note,
  tone = "default",
  size = "lg",
  className,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: keyof typeof FIGURE_TONE;
  size?: keyof typeof FIGURE_SIZE;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="microlabel">{label}</div>
      <div className={cn("tnum mt-1.5 font-semibold", FIGURE_SIZE[size], FIGURE_TONE[tone])}>
        {value}
      </div>
      {note && <div className="mt-1 text-[11px] leading-tight text-ink-3">{note}</div>}
    </div>
  );
}

/**
 * The running bill against the sanctioned amount.
 *
 * Under approval the consumed part is green on a light track, and the track
 * that remains is the headroom left to spend. Once the bill passes the
 * sanction the whole bar re-reads in amber and the part beyond the approval
 * sets solid — the excess is the only thing on the bar that matters then.
 */
export function CoverageBar({
  approved,
  billed,
}: {
  approved: number | null;
  billed: number;
}) {
  // Nothing sanctioned yet: an empty track, so the row still has its shape and
  // a reader can see at a glance which stays are running unauthorised.
  if (approved === null || approved <= 0) {
    return <div className="h-1.5 w-full rounded-full bg-surface-2 ring-1 ring-inset ring-line" />;
  }

  const denom = Math.max(approved, billed, 1);
  const within = (Math.min(billed, approved) / denom) * 100;
  const excess = (Math.max(0, billed - approved) / denom) * 100;

  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-inset ring-line">
      <div
        className={cn("h-full", excess > 0 ? "bg-warn/40" : "bg-ok")}
        style={{ width: `${within}%` }}
      />
      {excess > 0 && <div className="h-full bg-warn" style={{ width: `${excess}%` }} />}
    </div>
  );
}

/**
 * Where a claim's money actually went: settled, disallowed, and the part still
 * outstanding. Three semantic colours on one track — green recovered, red
 * written off, amber still owed — so a claim that was paid in full and one that
 * was half disallowed never look alike at a glance.
 */
export function RecoveryBar({
  claimed,
  settled,
  disallowed,
}: {
  claimed: number;
  settled: number;
  disallowed: number;
}) {
  const denom = Math.max(claimed, 1);
  const paid = (Math.min(settled, claimed) / denom) * 100;
  const cut = (Math.min(disallowed, Math.max(0, claimed - settled)) / denom) * 100;

  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-warn/40 ring-1 ring-inset ring-line">
      <div className="h-full bg-ok" style={{ width: `${paid}%` }} />
      <div className="h-full bg-critical" style={{ width: `${cut}%` }} />
    </div>
  );
}

/**
 * One line of a settlement stack. The variants are the steps of the sum:
 * a plain line, the subtotal it lands on, an indented note that explains part
 * of a figure above it, and the terminal number.
 */
export function LedgerRow({
  label,
  value,
  variant = "line",
  tone = "default",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  variant?: "line" | "sub" | "note" | "total";
  tone?: "default" | "warn" | "ok" | "critical";
}) {
  const toneClass =
    tone === "warn"
      ? "text-warn"
      : tone === "ok"
        ? "text-ok"
        : tone === "critical"
          ? "text-critical"
          : null;

  if (variant === "note") {
    return (
      <div className="flex items-baseline justify-between gap-3 pb-1 pl-3 text-[11px] leading-snug text-ink-3">
        <span className="min-w-0">{label}</span>
        <span className={cn("tnum shrink-0", toneClass)}>{value}</span>
      </div>
    );
  }

  if (variant === "total") {
    return (
      <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t-2 border-ink pt-2">
        <span className="text-[10.5px] font-semibold uppercase leading-tight tracking-[0.07em] text-ink">
          {label}
        </span>
        <span
          className={cn(
            "tnum shrink-0 text-[21px] font-semibold leading-none tracking-[-0.03em]",
            toneClass ?? "text-ink"
          )}
        >
          {value}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 py-[5px] text-[12px] leading-snug",
        variant === "sub" && "mt-0.5 border-t border-line-2 pt-1.5"
      )}
    >
      <span className={cn("min-w-0", variant === "sub" ? "font-semibold text-ink" : "text-ink-2")}>
        {label}
      </span>
      <span
        className={cn(
          "tnum shrink-0",
          variant === "sub" ? "text-[13.5px] font-semibold" : "",
          toneClass ?? (variant === "sub" ? "text-ink" : "text-ink-2")
        )}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * Label/value line for the reference cards in the right rail — payer terms,
 * policy, stay dates. Reads as a spec sheet: caption left, fact right, hairline
 * between, everything numeric on the same right edge.
 */
export function RailRow({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "warn" | "ok" | "critical" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[6px] text-[12px] leading-snug">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd
        className={cn(
          "tnum min-w-0 text-right font-medium",
          tone === "warn"
            ? "text-warn"
            : tone === "ok"
              ? "text-ok"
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

/** The hairline-divided list the rail rows sit in. */
export function RailList({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}

/**
 * Field caption inside a compact tool — a table-head-weight label sitting on
 * its control. A real `<label>` immediately before the control it names, and
 * tied to it by `htmlFor`, the control's `id` (UI-34), so a screen reader
 * names the field by its caption. The id is unique on the page.
 */
export function Cap({
  htmlFor,
  children,
  className,
}: {
  htmlFor: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={cn("microlabel mb-1 block", className)}>
      {children}
    </label>
  );
}

/**
 * A read-only fact on a recorded document — request number, decision date,
 * settled amount. The value carries the weight; the caption recedes.
 */
export function Fact({
  label,
  value,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "warn" | "ok" | "critical" | "muted";
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="microlabel">{label}</div>
      <div
        className={cn(
          "tnum mt-1 text-[13px] font-medium leading-snug",
          tone === "warn"
            ? "text-warn"
            : tone === "ok"
              ? "text-ok"
              : tone === "critical"
                ? "text-critical"
                : tone === "muted"
                  ? "text-ink-3"
                  : "text-ink"
        )}
      >
        {value}
      </div>
    </div>
  );
}
