import { AlertTriangle } from "lucide-react";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { LAB_ORDER_STATUS } from "@/lib/constants";
import { flagLabel, flagMark, type Analyte, type Flag } from "./analytes";
import { LAB_STAGE_TONE, type FlagCounts, type LabStage } from "./queries";

/**
 * Laboratory-local furniture. Two things this module needs that no other screen
 * does: a stage badge for an order whose status is derived rather than stored,
 * and an abnormality marker that survives a monochrome printer.
 */

export function StageBadge({ stage }: { stage: LabStage }) {
  return (
    <Badge tone={LAB_STAGE_TONE[stage]} dot>
      {LAB_ORDER_STATUS[stage]}
    </Badge>
  );
}

/**
 * The abnormality marker.
 *
 * Colour alone would vanish on the laser printer in the ward, so the mark is a
 * letter in a box — H above range, L below, A for a qualitative abnormality,
 * with an asterisk where the value is past the panic limit. On screen the box
 * also carries the semantic tone; on paper the letter and the weight do all the
 * work. Same component, same letters, both places.
 */
export function FlagMark({
  flag,
  kind = "numeric",
  print = false,
}: {
  flag: Flag | string;
  kind?: Analyte["kind"];
  print?: boolean;
}) {
  if (flag === "normal") return null;
  const f = flag as Flag;
  const mark = flagMark(f, kind);

  if (print) {
    return (
      <span
        className="inline-block min-w-[16px] border border-ink px-1 text-center text-[9px] font-bold leading-[1.35] tracking-[0.04em]"
        title={flagLabel(f, kind)}
      >
        {mark}
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-[2px] text-[10.5px] font-semibold leading-none tracking-[0.04em]",
        f === "critical"
          ? "border-critical-border bg-critical-soft text-critical"
          : "border-warn-border bg-warn-soft text-warn"
      )}
    >
      <span className="tnum">{mark}</span>
      {flagLabel(f, kind)}
    </span>
  );
}

/**
 * One line each from 860px of a list's card. In a narrower card a mark may take two lines where the column needs
 * it, breaking only between its parts ("C *" beside the icon, then "1 critical"), never inside a word or between
 * a letter and its count.
 */
const MARK =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border px-1.5 py-[2px] text-[10.5px] font-semibold leading-none tracking-[0.04em] @max-[860px]:flex-wrap";

/**
 * A critical value on a list (UI-04): its own red mark, with an icon and
 * the words, ahead of everything else in the cell. Red is kept for critical.
 */
export function CriticalMark({ count, className }: { count: number; className?: string }) {
  return (
    <span data-critical-mark className={cn(MARK, "border-critical-border bg-critical-soft text-critical", className)}>
      <AlertTriangle size={11} strokeWidth={2.5} aria-hidden />
      <span className="tnum">C *</span>
      {count} critical
    </span>
  );
}

/**
 * The out-of-range values of one order on a list (UI-04): a critical value
 * first, in red, then which way the others are off, in warn ("H 2", "L 2",
 * "A 1" for a choice outside its normal set), then "4 of 9". Letters as well
 * as colour, as on the report.
 */
export function FlagSummary({ flags, abnormal, total }: { flags: FlagCounts; abnormal: number; total: number }) {
  if (abnormal === 0) return <span className="text-caption text-ink-3">All within range</span>;
  const others: [string, number, string][] = [
    ["H", flags.high, "High"],
    ["L", flags.low, "Low"],
    ["A", flags.abnormal, "Abnormal"],
  ];
  return (
    <span
      data-flag-summary
      data-critical={flags.critical}
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption font-medium"
    >
      {flags.critical > 0 && <CriticalMark count={flags.critical} />}
      {others
        .filter(([, n]) => n > 0)
        .map(([mark, n, label]) => (
          // A warn mark is one unit ("H 2"): its letter never parts from its count.
          <span key={mark} title={`${n} ${label}`} className={cn(MARK, "border-warn-border bg-warn-soft text-warn @max-[860px]:flex-nowrap")}>
            <span className="tnum">{mark}</span>
            {n}
          </span>
        ))}
      <span className={cn("tnum", flags.critical > 0 ? "text-ink-2" : "text-warn")}>
        {abnormal} of {total}
      </span>
    </span>
  );
}

/**
 * A list row holding a critical value: tinted. Its red edge comes from the row's stacked-table set
 * (`S.critical`, src/components/ui/stacked-table.ts): on the first cell in the table, on the record itself once
 * the row is a stacked record (on the first cell there it would sit over the patient's name). Pointing at it deepens
 * the same red, never the list's amber or grey hover.
 */
export const CRITICAL_ROW = "bg-critical-soft/60 hover:bg-critical-soft";

/**
 * Who asked for the test and when it was ordered (1.2a, 1.2b), under the
 * investigation on Result Entry and Released Reports: `[data-ordered-by]`
 * ("Ordered by Dr X", else "Consultant Dr Y" as of the order; labOrderFacts) and
 * `[data-ordered-at]` (its date and time). Lines that wrap, never a wider column.
 */
export function OrderedLines({ askedBy, orderedAt }: { askedBy: string; orderedAt: Date }) {
  return (
    <>
      <span data-ordered-by className="mt-[2px] block text-label text-ink-2 wrap-anywhere">
        {askedBy}
      </span>
      <span data-ordered-at className="block text-caption tnum text-ink-3">
        Ordered {fmtDate(orderedAt)}, {fmtTime(orderedAt)}
      </span>
    </>
  );
}
