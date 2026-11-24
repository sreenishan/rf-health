import Link from "next/link";
import { CircleCheck, ClipboardList, Files, IndianRupee, ListPlus, Receipt, ReceiptText } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBillableEncounters } from "@/lib/billing";
import { balanceDueBills } from "@/lib/payments-data";
import { RefUnits } from "@/components/nowrap-units";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { worklistAction } from "./_lib/worklist-action";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table on a tablet and every laptop (from 660px of card, STACK_660), stacked records on a phone. The names
 * and the consultant wrap under lower floors, a payer's name longer than the column wraps between its words
 * (PAYER), and in a card under 860px the visit type may go under a long name (wrapTrailing), so the worklist
 * needs at most about 660px there: it fits a 768 tablet's card (about 703px with a scrollbar) and the 1024 window's
 * with the labelled rail kept open (about 679px).
 */
const S = STACK_660;
/**
 * The payer under the UHID: one unit where it fits the line, as the identity cell's facts are, and wrapping
 * between its words only when it alone is wider than the column (a long TPA name), so it never widens the table.
 */
const PAYER = "inline-block max-w-full whitespace-normal";
const FOOT = STACK_660_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[660px]:text-right";

/**
 * §5.10 — the billing clerk's worklist. Discharged inpatients and consulted
 * outpatients, with what is still waiting to be posted on each and what it is
 * worth. The figures above the table are the desk's own position: how much work
 * is outstanding, and how much money is sitting un-invoiced behind it.
 *
 * Laid out as the released worklists are (#20-#22): the figures on the shared
 * figure card, then the worklist with one identity cell per row (PatientCell,
 * UI-06: the name opens the record, the visit type beside it, the UHID and the
 * payer under it), so the amounts and the row's action stay in view at 1024px.
 * Each row's state ("N to post" or "All posted") sits under its To Post amount.
 *
 * Oldest waiting first, by the Closed date (D-49, in getBillableEncounters).
 * Each row has one action, named for the next step and primary only where a
 * final bill is ready (D-49 / UI-40, ./_lib/worklist-action.ts).
 *
 * Below it, the final bills with a balance due (billing payments, 24 Nov
 * 2026), oldest bill first, each with Take Payment (/billing/payments/<id>).
 *
 * Test hooks: each row's links to /patients/<id> and /billing/<encounterId>;
 * `data-closed-at` on each row (its Closed instant, ISO); the summary's
 * "Encounters open" label followed by the row count; `tr[data-balance-due]`
 * with `data-bill-date` on the balance-due list.
 */
export default async function BillingQueuePage() {
  await requirePageAccess();
  await ensureSeeded();

  const [rows, owed] = await Promise.all([getBillableEncounters(), balanceDueBills()]);

  const pendingItems = rows.reduce((n, r) => n + r.unbilledCount, 0);
  const pendingValue = rows.reduce((n, r) => n + r.unbilledAmount, 0);
  const postedValue = rows.reduce((n, r) => n + r.postedTotal, 0);
  const readyToBill = rows.filter((r) => r.unbilledCount === 0).length;

  const figures: FigureCardItem[] = [
    { label: "Encounters open", value: rows.length, icon: ClipboardList },
    {
      label: "Charges to post",
      value: pendingItems,
      icon: ListPlus,
      tone: pendingItems > 0 ? "warn" : "default",
      note: `across ${rows.length - readyToBill} encounter${rows.length - readyToBill === 1 ? "" : "s"}`,
    },
    {
      label: "Value to post",
      value: inr(pendingValue),
      icon: IndianRupee,
      tone: pendingValue > 0 ? "warn" : "default",
    },
    { label: "Posted, not yet billed", value: inr(postedValue), icon: ReceiptText },
    {
      label: "Fully posted",
      value: `${readyToBill} of ${rows.length}`,
      icon: CircleCheck,
      note: "ready for a final bill",
    },
  ];

  return (
    <>
      <PageHeader
        title="Billable Encounters"
        subtitle={
          rows.length
            ? "Discharged inpatients and consulted outpatients waiting to be invoiced, oldest first"
            : "Nothing waiting to be billed"
        }
        actions={
          <Link href="/billing/history" className={buttonVariants({ variant: "secondary" })}>
            <Files size={14} strokeWidth={2} aria-hidden />
            Bill History
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Billing summary" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Receipt strokeWidth={1.75} />}
            title="No encounters awaiting billing"
            message="Encounters appear here once an inpatient is discharged or an outpatient consultation is complete. Bills already raised stay available in the history."
            action={
              <Link href="/billing/history" className={buttonVariants({ variant: "secondary" })}>
                View Bill History
              </Link>
            }
          />
        ) : (
          // A table on a tablet and wider, stacked records on a phone (STACK_660): the amounts, their pills and
          // the row's one action never go behind a sideways scroll.
          <div className="@container">
            <Table role="table" aria-label="Billable encounters" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="min-w-[96px]">
                    Consultant
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Closed
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    To Post
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Posted
                  </TH>
                  <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((r) => {
                  const action = worklistAction(r);
                  return (
                    <TR key={r.encounterId} role="row" data-closed-at={r.closedAt.toISOString()} className={S.row}>
                      <td role="cell" className={cell(ROOMY, { full: true })}>
                        {/* One identity cell (UI-06): the name opens the record, the
                            visit type beside it, the UHID and the payer under it. */}
                        <PatientCell
                          name={r.patientName}
                          href={`/patients/${r.patientId}`}
                          uhid={r.uhid}
                          meta={<span className={PAYER}>{r.payerName}</span>}
                          trailing={<Badge tone="neutral">{r.type.toUpperCase()}</Badge>}
                          wrapTrailing
                        />
                      </td>
                      <td role="cell" data-label="Consultant" className={cell(cn(ROOMY, "text-label text-ink-2"), { label: true })}>
                        {r.consultantName}
                        <span className="block text-caption text-ink-3">{r.department}</span>
                      </td>
                      <td role="cell" data-label="Closed" className={cell("whitespace-nowrap text-label tnum text-ink-2", { label: true })}>
                        {fmtDate(r.closedAt)}
                      </td>
                      <td role="cell" data-label="To Post" className={cell(cn(NUM, ROOMY, "whitespace-nowrap"), { label: true })}>
                        {r.unbilledAmount > 0 ? (
                          <span className="block font-semibold text-warn">{inr(r.unbilledAmount)}</span>
                        ) : (
                          <span className="block text-label text-ink-3">–</span>
                        )}
                        <span className="mt-[4px] flex @min-[660px]:justify-end">
                          {r.unbilledCount > 0 ? (
                            <StatusPill tone="warn">{r.unbilledCount} to post</StatusPill>
                          ) : (
                            <StatusPill tone="ok">All posted</StatusPill>
                          )}
                        </span>
                      </td>
                      <td
                        role="cell"
                        data-label="Posted"
                        className={cell(
                          cn(NUM, r.postedTotal > 0 ? "whitespace-nowrap font-semibold" : "text-label text-ink-3"),
                          { label: true }
                        )}
                      >
                        {r.postedTotal > 0 ? inr(r.postedTotal) : "–"}
                      </td>
                      <td role="cell" className={cell(undefined, { end: true })}>
                        {/* Named for its row (the visible words first), as the coding worklist's Code is. */}
                        <Link
                          href={`/billing/${r.encounterId}`}
                          aria-label={`${action.label} ${r.patientName}, ${r.uhid}`}
                          className={buttonVariants({ variant: action.primary ? "primary" : "secondary", size: "sm" })}
                        >
                          {action.label}
                        </Link>
                      </td>
                    </TR>
                  );
                })}
              </TBody>
              <tfoot className={FOOT.foot}>
                <tr className={FOOT.row}>
                  <td colSpan={3} className={cn(FOOT.cell, FOOT.title)}>
                    Total across {rows.length} encounter{rows.length === 1 ? "" : "s"}
                  </td>
                  <td data-label="To Post" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold", pendingValue > 0 && "text-warn")}>
                    {inr(pendingValue)}
                  </td>
                  <td data-label="Posted" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                    {inr(postedValue)}
                  </td>
                  <td className={cn(FOOT.cell, "hidden @min-[660px]:table-cell")} />
                </tr>
              </tfoot>
            </Table>
          </div>
        )}
      </Panel>

      {/* Final bills with money still owed (billing payments, 24 Nov 2026), oldest bill first. */}
      <Panel
        title="Balance Due"
        note={owed.length ? "final bills with money still owed, oldest bill first" : "every final bill is paid in full"}
        actions={owed.length ? <StatusPill tone="warn">{inr(owed.reduce((n, v) => n + v.totals.balance, 0))}</StatusPill> : null}
        bodyClassName="p-0"
      >
        {owed.length === 0 ? (
          <EmptyState variant="line" title="No final bill has a balance due." />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Bills with a balance due" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Bill
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Patient Share
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Balance
                  </TH>
                  <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {owed.map((v) => (
                  <TR key={v.encounterId} role="row" className={S.row} data-balance-due={v.encounterId} data-bill-date={v.totals.billDate.toISOString()}>
                    <td role="cell" className={cell(ROOMY, { full: true })}>
                      <PatientCell
                        name={v.patientName}
                        href={`/patients/${v.patientId}`}
                        uhid={v.uhid}
                        meta={<span className={PAYER}>{v.totals.payer.name}</span>}
                        trailing={<Badge tone="neutral">{v.type.toUpperCase()}</Badge>}
                        wrapTrailing
                      />
                    </td>
                    <td role="cell" data-label="Bill" className={cell(cn(ROOMY, "whitespace-nowrap"), { label: true })}>
                      <Link href={`/billing/${v.encounterId}`} className="font-mono text-label font-medium tnum text-accent hover:underline">
                        <RefUnits value={v.billNo ?? ""} whole />
                      </Link>
                      <span className="mt-[2px] block text-caption tnum text-ink-3">{fmtDate(v.totals.billDate)}</span>
                    </td>
                    <td role="cell" data-label="Patient Share" className={cell(cn(NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                      {inr(v.totals.patientTotal)}
                    </td>
                    <td role="cell" data-label="Balance" className={cell(cn(NUM, "whitespace-nowrap font-semibold text-warn"), { label: true })}>
                      {inr(v.totals.balance)}
                    </td>
                    <td role="cell" className={cell(undefined, { end: true })}>
                      <Link
                        href={`/billing/payments/${v.encounterId}`}
                        aria-label={`Take Payment ${v.patientName}, ${v.uhid}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        Take Payment
                      </Link>
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
