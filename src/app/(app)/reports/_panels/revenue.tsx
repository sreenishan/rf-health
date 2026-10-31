import Link from "next/link";
import { Receipt } from "lucide-react";
import { inr } from "@/lib/money";
import { BILL_CATEGORIES } from "@/lib/constants";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { StatValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_560, STACK_560_FOOT, stackCell } from "@/components/ui/stacked-table";
import { TONE_FILL } from "@/components/ui/tone";
import { cn } from "@/lib/utils";
import type { Revenue, RevenueSlice } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { DayBars, HeaderFigure, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * Revenue: what was billed, who bears it, and what is still to collect.
 *
 * Every rupee here is a whole rupee read straight off `bill_line`: the gross is
 * the sum of the line amounts, and the payer and patient columns are the shares
 * that were computed and stored when the charge was posted. Nothing is
 * re-derived and nothing is apportioned, so these totals equal the printed
 * bills to the rupee. A charge reversed on a voided bill (GAP-010) has a
 * reversal entry, a line of its own with the amount and shares negated, dated
 * when it was entered: the figures are net of every reversal entered in the
 * period, and the line counts include the entries.
 *
 * Outstanding is the patient's part less the advance already held, floored at
 * zero per encounter: an over-paid advance is not a debt anyone can chase, and
 * netting it against another patient's balance would flatter the figure.
 *
 * Who pays is a proportion, not a status: the shared Progress in the quiet
 * neutral fill for the payer's part and the deep navy for the patient's (the
 * part the counter collects), as on the billing screens, announced in the same
 * words as before ("payer 1200, patient 300").
 */
export function RevenuePanel({ revenue, range }: { revenue: Revenue; range: DateRange }) {
  const { gross, payerShare, patientShare } = revenue;
  const share = (n: number) => (gross === 0 ? 0 : Math.round((n / gross) * 100));
  const peak = revenue.series.points.reduce((m, p) => Math.max(m, p.value), 0);
  // Cells after the first get a left hairline once all six share one row.
  const cell = "min-w-0 @min-[1100px]:border-l @min-[1100px]:border-line @min-[1100px]:pl-[20px]";

  return (
    <Panel
      className="col-span-12"
      bodyClassName="p-0"
      title="Revenue"
      note={`billed charges · ${range.label.replace(/^Today · /, "")}`}
      actions={<HeaderFigure label="Gross" value={inr(gross)} labelFirst />}
    >
      {revenue.lineCount === 0 ? (
        <EmptyState
          icon={<Receipt />}
          title="Nothing was billed in this period"
          message="No charge was posted to any bill between these dates, so there is no revenue to break down. Widen the range, or open billing to post charges on a discharged encounter."
          action={
            <Link href="/billing" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Open Billing
            </Link>
          }
        />
      ) : (
        <>
          {/* ── The money, top line ──────────────────────────────────────────
              Gross leads; its two shares, how they divide, the advances held
              and what is left to collect follow. Two a row on a phone, three on
              a tablet, all six in one row on a wide panel. */}
          <div className="@container border-b border-line">
            <div className="grid grid-cols-2 gap-x-[16px] gap-y-[18px] px-gutter-sm py-[16px] @min-[640px]:grid-cols-3 @min-[1100px]:grid-cols-[minmax(0,1.25fr)_repeat(5,minmax(0,1fr))] @min-[1100px]:gap-x-[20px]">
              <div className="col-span-2 min-w-0 @min-[640px]:col-span-1">
                <StatValue
                  label="Billed Gross"
                  value={inr(gross)}
                  note={`${revenue.lineCount} lines · ${revenue.encounters} encounter${revenue.encounters === 1 ? "" : "s"}`}
                />
              </div>
              <div className={cell}>
                <StatValue
                  label="Payer Share"
                  value={inr(payerShare)}
                  size="md"
                  tone="muted"
                  note={`${share(payerShare)}% of gross`}
                />
              </div>
              <div className={cell}>
                <StatValue
                  label="Patient Share"
                  value={inr(patientShare)}
                  size="md"
                  note={`${share(patientShare)}% of gross`}
                />
              </div>
              <div className={cn("col-span-2 flex min-w-0 flex-col justify-center @min-[640px]:col-span-1", cell)}>
                <Progress
                  total={payerShare + patientShare}
                  segments={[
                    { value: payerShare, tone: "neutral", label: "payer" },
                    { value: patientShare, tone: "info", label: "patient" },
                  ]}
                  label={`payer ${payerShare}, patient ${patientShare}`}
                />
                <div className="mt-[8px] flex items-baseline justify-between text-micro text-ink-3">
                  <span className="inline-flex items-center gap-[5px]">
                    <span aria-hidden className={`h-[6px] w-[6px] rounded-full ${TONE_FILL.neutral}`} />
                    Payer
                  </span>
                  <span className="inline-flex items-center gap-[5px]">
                    Patient
                    <span aria-hidden className={`h-[6px] w-[6px] rounded-full ${TONE_FILL.info}`} />
                  </span>
                </div>
              </div>
              <div className={cell}>
                <StatValue
                  label="Advances Held"
                  value={inr(revenue.advances)}
                  size="md"
                  tone="muted"
                  note="collected at admission"
                />
              </div>
              <div className={cell}>
                <StatValue
                  label="Balance Outstanding"
                  value={inr(revenue.outstanding)}
                  size="md"
                  tone={revenue.outstanding > 0 ? "critical" : "ok"}
                  note="patient share less advance"
                />
              </div>
            </div>
          </div>

          {/* ── Billed per day ───────────────────────────────────────────── */}
          <div className="border-b border-line px-gutter-sm py-[16px]">
            <DayBars series={revenue.series} format={(n) => inr(n)} ticks className="w-full" />
            <TrendCaption left="Billed per day" right={`peak ${inr(peak)}`} />
          </div>

          {/* ── Two breakdowns of the same gross ─────────────────────────── */}
          {/* Side by side once the panel holds two of the category table with a whole name (about 600px each:
              472px of figures and about 110px for 'Consultation'), so from 1200px of panel (a 1920 window); one
              under the other below that, 1440 and 1536 included. */}
          <div className="@container">
          <div className="grid grid-cols-1 divide-y divide-line @min-[1200px]:grid-cols-2 @min-[1200px]:divide-x @min-[1200px]:divide-y-0">
            <div className="min-w-0">
              <SubHead title="By category" right={`${revenue.categories.length} of ${categoryTotal(revenue.categories)} in use`} />
              <BreakdownTable head="Category" rows={revenue.categories} gross={gross} detailed />
            </div>
            <div className="min-w-0">
              <SubHead
                title="By payer"
                right={`${revenue.payers.length} payer${revenue.payers.length === 1 ? "" : "s"}`}
              />
              {/* Payer names run long, so this table drops the two narrow
                  columns rather than squeezing the name into an ellipsis. */}
              <BreakdownTable head="Payer" rows={revenue.payers} gross={gross} />
            </div>
          </div>
          </div>
        </>
      )}
    </Panel>
  );
}

/**
 * The "of" in "N of M in use": the seven fixed bill categories (BILL_CATEGORIES), plus any other category a bill
 * line in the period actually carries, so the count in use is never larger than its total. It used to be a fixed
 * 7. The app's screens offer and post only the seven (imaging is billed under Laboratory), but a line can carry another name:
 * the long demo data writes a CT study's line straight into the table under "Radiology", which read "8 of 7".
 * Display only: the count reads the labels the report already has, no query changed.
 */
function categoryTotal(categories: RevenueSlice[]): number {
  return new Set<string>([...BILL_CATEGORIES, ...categories.map((c) => c.label)]).size;
}

const S = STACK_560;
const FOOT = STACK_560_FOOT;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[560px]:text-right";

/**
 * One breakdown of the gross. The same columns either way, so the eye can jump
 * from the category table to the payer table without re-learning it: what it
 * is, how many lines, the gross, and how that gross divides.
 */
function BreakdownTable({
  head,
  rows,
  gross,
  detailed = false,
}: {
  head: string;
  rows: RevenueSlice[];
  gross: number;
  /** Adds the line count and share-of-gross columns. Only where names are short. */
  detailed?: boolean;
}) {
  const totals = rows.reduce(
    (a, r) => ({
      lines: a.lines + r.lines,
      gross: a.gross + r.gross,
      payerShare: a.payerShare + r.payerShare,
      patientShare: a.patientShare + r.patientShare,
    }),
    { lines: 0, gross: 0, payerShare: 0, patientShare: 0 }
  );

  return (
    // Its own container: a table from 560px of its column, captioned stacked records on a phone (D22), so a
    // name, its badge and every amount keep a line of their own instead of the fixed columns taking the name's room.
    <div className="@container">
      <Table density="compact" role="table" aria-label={`Revenue by ${head.toLowerCase()}`} className={cn(S.table, "@min-[560px]:table-fixed")}>
        <THead role="rowgroup" className={S.head}>
          <TR role="row">
            <TH role="columnheader">{head}</TH>
            {detailed && (
              <TH role="columnheader" numeric className="w-[56px]">
                Lines
              </TH>
            )}
            <TH role="columnheader" numeric className="w-[100px]">
              Gross
            </TH>
            {detailed && (
              <TH role="columnheader" numeric className="w-[48px]">
                %
              </TH>
            )}
            <TH role="columnheader" numeric className="w-[96px]">
              Payer
            </TH>
            <TH role="columnheader" numeric className="w-[96px]">
              Patient
            </TH>
            <TH role="columnheader" className="w-[76px]">
              Split
            </TH>
          </TR>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((r) => (
            <TR key={r.label} role="row" className={S.row}>
              <td role="cell" title={r.label} className={stackCell(S, { full: true }, "font-medium @min-[560px]:font-normal")}>
                <span className="flex min-w-0 flex-wrap items-center gap-[6px] @min-[560px]:flex-nowrap">
                  <span className="min-w-0 break-words">{r.label}</span>
                  {r.sub && (
                    <Badge tone="neutral" className="shrink-0">
                      {r.sub}
                    </Badge>
                  )}
                </span>
              </td>
              {detailed && (
                <td role="cell" data-label="Lines" className={stackCell(S, { label: true }, cn(NUM, "text-label text-ink-3"))}>
                  {r.lines}
                </td>
              )}
              <td role="cell" data-label="Gross" className={stackCell(S, { label: true }, cn(NUM, "font-semibold"))}>
                {inr(r.gross)}
              </td>
              {detailed && (
                <td role="cell" data-label="%" className={stackCell(S, { label: true }, cn(NUM, "text-label text-ink-3"))}>
                  {gross === 0 ? 0 : Math.round((r.gross / gross) * 100)}
                </td>
              )}
              <td role="cell" data-label="Payer" className={stackCell(S, { label: true }, cn(NUM, "text-label text-ink-2"))}>
                {inr(r.payerShare)}
              </td>
              <td role="cell" data-label="Patient" className={stackCell(S, { label: true }, cn(NUM, "text-label text-ink-2"))}>
                {inr(r.patientShare)}
              </td>
              <td role="cell" data-label="Split" className={stackCell(S, { label: true })}>
                <Progress
                  size="sm"
                  total={r.payerShare + r.patientShare}
                  segments={[
                    { value: r.payerShare, tone: "neutral", label: "payer" },
                    { value: r.patientShare, tone: "info", label: "patient" },
                  ]}
                  label={`payer ${r.payerShare}, patient ${r.patientShare}`}
                />
              </td>
            </TR>
          ))}
        </TBody>
        <tfoot className={cn(FOOT.foot, "border-t border-line-2 bg-surface-3")}>
          <TR role="row" className={cn(FOOT.row, "hover:bg-transparent")}>
            <td role="cell" className={cn(FOOT.cell, FOOT.title, "text-ink-2")}>
              Total
            </td>
            {detailed && (
              <td role="cell" data-label="Lines" className={cn(FOOT.cell, FOOT.figure, "text-label text-ink-2")}>
                {totals.lines}
              </td>
            )}
            <td role="cell" data-label="Gross" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
              {inr(totals.gross)}
            </td>
            {detailed && <td role="cell" className={cn(FOOT.cell, "hidden @min-[560px]:table-cell")} />}
            <td role="cell" data-label="Payer" className={cn(FOOT.cell, FOOT.figure, "text-label font-semibold text-ink-2")}>
              {inr(totals.payerShare)}
            </td>
            <td role="cell" data-label="Patient" className={cn(FOOT.cell, FOOT.figure, "text-label font-semibold text-ink-2")}>
              {inr(totals.patientShare)}
            </td>
            <td role="cell" className={cn(FOOT.cell, "hidden @min-[560px]:table-cell")} />
          </TR>
        </tfoot>
      </Table>
    </div>
  );
}
