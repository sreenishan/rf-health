import * as React from "react";
import { Progress } from "@/components/ui/progress";
import { StatValue, type FigureSize } from "@/components/ui/stat";
import { TONE_FILL } from "@/components/ui/tone";
import { cn } from "@/lib/utils";

/**
 * Billing's figures, on the shared design system (Wave 6, WAVE-PLAN section 12).
 *
 * The billing copies that used to live here are gone: the rail rows are the
 * shared `RailList` / `RailRow` (@/components/ui/rail-list), the settlement
 * stack is the shared `LedgerRow` (@/components/ui/ledger-row), the field
 * captions are the shared `Label htmlFor` (@/components/ui/field, UI-34), the
 * payer and patient split is the shared `Progress` (@/components/ui/progress)
 * and a figure is the shared `StatValue` (@/components/ui/stat).
 *
 * Nothing here computes anything. Amounts arrive already formatted with
 * `inr()`, so the arithmetic lives in @/lib/money and @/lib/billing alone.
 */

/** The billing sizes on the shared figure scale: xl the headline (28px), lg a strip figure (22px), md a small one (15px). */
const FIGURE_SIZE: Record<"xl" | "lg" | "md", FigureSize> = { xl: "lg", lg: "md", md: "xs" };

/**
 * A caption over a number, as the shared `StatValue` draws it (the micro-label,
 * then the tabular figure, then one line of support). Kept under this name for
 * the billing worklist and the bill history, which import it; it adds no look
 * of its own.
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
  tone?: "default" | "muted" | "warn" | "ok" | "critical";
  size?: "xl" | "lg" | "md";
  className?: string;
}) {
  return (
    <StatValue label={label} value={value} note={note} tone={tone} size={FIGURE_SIZE[size]} className={className} />
  );
}

/**
 * How the gross divides between payer and patient: the shared `Progress` bar,
 * with its two parts named under it. Neither part is a status, so neither
 * wears a status colour that means something else: the payer's part is the
 * quiet neutral fill, the patient's (the part the counter collects) the deep
 * navy one. The bar is announced as one image in words; the legend's dots are
 * decoration beside the words.
 */
export function PayerPatientSplit({
  payer,
  patient,
  payerAmount,
  patientAmount,
  className,
}: {
  /** The payer's share, in rupees (for the proportion). */
  payer: number;
  /** The patient's share, in rupees (for the proportion). */
  patient: number;
  /** The payer's share as shown, `inr()` already applied. */
  payerAmount: string;
  /** The patient's share as shown, `inr()` already applied. */
  patientAmount: string;
  className?: string;
}) {
  return (
    <div data-payer-split className={className}>
      <Progress
        total={payer + patient}
        segments={[
          { value: payer, tone: "neutral", label: "payer" },
          { value: patient, tone: "info", label: "patient" },
        ]}
        label={`Payer ${payerAmount}, patient ${patientAmount}`}
      />
      <div className="mt-[8px] flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[4px] text-caption text-ink-3">
        <span className="inline-flex items-center gap-[6px]">
          <span aria-hidden className={cn("h-[8px] w-[8px] shrink-0 rounded-full", TONE_FILL.neutral)} />
          Payer <span className="tnum font-medium text-ink-2">{payerAmount}</span>
        </span>
        <span className="inline-flex items-center gap-[6px]">
          <span aria-hidden className={cn("h-[8px] w-[8px] shrink-0 rounded-full", TONE_FILL.info)} />
          Patient <span className="tnum font-medium text-ink">{patientAmount}</span>
        </span>
      </div>
    </div>
  );
}
