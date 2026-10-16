import Link from "next/link";
import { Receipt } from "lucide-react";
import { inr } from "@/lib/money";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { Revenue, RevenueSlice } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import {
  DayBars,
  Figure,
  FigureRule,
  PanelTitle,
  SplitBar,
  SubHead,
  TrendCaption,
} from "../_lib/report-ui";

/**
 * Revenue — what was billed, who bears it, and what is still to collect.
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
 * zero per encounter — an over-paid advance is not a debt anyone can chase, and
 * netting it against another patient's balance would flatter the figure.
 */
export function RevenuePanel({ revenue, range }: { revenue: Revenue; range: DateRange }) {
  const { gross, payerShare, patientShare } = revenue;
  const share = (n: number) => (gross === 0 ? 0 : Math.round((n / gross) * 100));
  const peak = revenue.series.points.reduce((m, p) => Math.max(m, p.value), 0);

  return (
    <Panel
      className="col-span-12"
      bodyClassName="p-0"
      title={
        <PanelTitle
          title="Revenue"
          note={`billed charges · ${range.label.replace(/^Today · /, "")}`}
        />
      }
      actions={
        <span className="flex items-baseline gap-2">
          <span className="microlabel">Gross</span>
          <span className="tnum text-[13px] font-semibold text-ink">{inr(gross)}</span>
        </span>
      }
    >
      {revenue.lineCount === 0 ? (
        <EmptyState
          icon={<Receipt size={26} strokeWidth={1.5} />}
          title="Nothing was billed in this period"
          message="No charge was posted to any bill between these dates, so there is no revenue to break down. Widen the range, or open billing to post charges on a discharged encounter."
          action={
            <Link href="/billing" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Open billing
            </Link>
          }
        />
      ) : (
        <>
          {/* ── The money, top line ──────────────────────────────────────── */}
          <div className="flex flex-wrap items-center gap-x-7 gap-y-3 border-b border-line px-[20px] py-2.5">
            <Figure
              label="Billed Gross"
              value={inr(gross)}
              note={`${revenue.lineCount} lines · ${revenue.encounters} encounter${revenue.encounters === 1 ? "" : "s"}`}
            />
            <FigureRule />
            <Figure
              label="Payer Share"
              value={inr(payerShare)}
              size="md"
              tone="muted"
              note={`${share(payerShare)}% of gross`}
            />
            <Figure
              label="Patient Share"
              value={inr(patientShare)}
              size="md"
              note={`${share(patientShare)}% of gross`}
            />
            <div className="w-[150px]">
              <SplitBar payer={payerShare} patient={patientShare} />
              <div className="mt-1.5 flex items-baseline justify-between text-[10.5px] leading-none text-ink-3">
                <span>Payer</span>
                <span>Patient</span>
              </div>
            </div>
            <FigureRule />
            <Figure
              label="Advances Held"
              value={inr(revenue.advances)}
              size="md"
              tone="muted"
              note="collected at admission"
            />
            <Figure
              label="Balance Outstanding"
              value={inr(revenue.outstanding)}
              size="md"
              tone={revenue.outstanding > 0 ? "critical" : "ok"}
              note="patient share less advance"
            />

            <div className="ml-auto w-[190px]">
              <DayBars
                series={revenue.series}
                className="w-full"
                format={(n) => inr(n)}
                height={28}
              />
              <TrendCaption left="Billed per day" right={`peak ${inr(peak)}`} />
            </div>
          </div>

          {/* ── Two breakdowns of the same gross ─────────────────────────── */}
          <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <div className="min-w-0">
              <SubHead title="By category" right={`${revenue.categories.length} of 7 in use`} />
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
        </>
      )}
    </Panel>
  );
}

/**
 * One breakdown of the gross. The same six columns either way, so the eye can
 * jump from the category table to the payer table without re-learning it: what
 * it is, how many lines, the gross, and how that gross divides.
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
    <Table density="compact" className="table-fixed">
      <THead>
        <TR>
          <TH>{head}</TH>
          {detailed && (
            <TH numeric className="w-[46px]">
              Lines
            </TH>
          )}
          <TH numeric className="w-[92px]">
            Gross
          </TH>
          {detailed && (
            <TH numeric className="w-[42px]">
              %
            </TH>
          )}
          <TH numeric className="w-[88px]">
            Payer
          </TH>
          <TH numeric className="w-[88px]">
            Patient
          </TH>
          <TH className="w-[62px] pr-2.5">Split</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.label}>
            <TD title={r.label}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{r.label}</span>
                {r.sub && (
                  <Badge tone="neutral" className="shrink-0 px-1.5 py-[2px] text-[10px]">
                    {r.sub}
                  </Badge>
                )}
              </span>
            </TD>
            {detailed && (
              <TD numeric className="text-[12px] text-ink-3">
                {r.lines}
              </TD>
            )}
            <TD numeric className="text-[13.5px] font-semibold">
              {inr(r.gross)}
            </TD>
            {detailed && (
              <TD numeric className="text-[12px] text-ink-3">
                {gross === 0 ? 0 : Math.round((r.gross / gross) * 100)}
              </TD>
            )}
            <TD numeric className="text-[12px] text-ink-2">
              {inr(r.payerShare)}
            </TD>
            <TD numeric className="text-[12px] text-ink-2">
              {inr(r.patientShare)}
            </TD>
            <TD className="pr-2.5">
              <SplitBar payer={r.payerShare} patient={r.patientShare} />
            </TD>
          </TR>
        ))}
      </TBody>
      <tfoot className="border-t-2 border-ink">
        <TR className="hover:bg-transparent">
          <TD className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink">
            Total
          </TD>
          {detailed && (
            <TD numeric className="text-[12px] text-ink-2">
              {totals.lines}
            </TD>
          )}
          <TD numeric className="text-[14px] font-semibold">
            {inr(totals.gross)}
          </TD>
          {detailed && <TD />}
          <TD numeric className="text-[12px] font-semibold text-ink-2">
            {inr(totals.payerShare)}
          </TD>
          <TD numeric className="text-[12px] font-semibold text-ink-2">
            {inr(totals.patientShare)}
          </TD>
          <TD />
        </TR>
      </tfoot>
    </Table>
  );
}
