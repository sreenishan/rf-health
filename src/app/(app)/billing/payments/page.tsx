import Link from "next/link";
import { Banknote, BedDouble, CircleAlert, IndianRupee, PiggyBank } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import { paymentsWorklist, type PaymentVisit } from "@/lib/payments-data";
import { receiptKindFor } from "@/lib/payments";
import { isClosedVisit } from "@/lib/visit-closure";
import { listMatches, listQuery } from "@/lib/list-search";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { ListSearch, ListSearchEmpty } from "@/components/list-search";
import { RefUnits } from "@/components/nowrap-units";

export const dynamic = "force-dynamic";

const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) => stackCell(S, o, className);
const NUM = "tnum tabular-nums whitespace-nowrap @min-[660px]:text-right";
const ROOMY = "@min-[660px]:py-[10px]";

/**
 * Payments (billing payments, owner approval 24 Nov 2026): where the billing
 * desk and the front desk find a visit to take money on. Three lists, each
 * row opening the visit's payments page (/billing/payments/<id>):
 *
 *  - Visits in progress: inpatients admitted or discharged and not yet
 *    billed, outpatients consulted and not yet billed, and today's other
 *    visits; a deposit is taken on these. Newest first.
 *  - Balance due: final bills with money still owed, oldest bill first.
 *  - Credit to refund (billing only, which refunds): final bills, and visits
 *    closed without a consultation, where the patient paid more than the
 *    patient share.
 *
 * A plain GET search (`?q=`, ListSearch) narrows all three by name or UHID.
 * Figures come from getBillTotals, the same sums as the bill.
 */
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const me = await requirePageAccess();
  await ensureSeeded();
  const query = listQuery((await searchParams).q);
  const { open, due, credit } = await paymentsWorklist();
  const refunds = canAct(me.role, "refundCredit");
  const keep = (v: PaymentVisit) => listMatches([v.patientName, v.uhid], query);
  const shown = { open: open.filter(keep), due: due.filter(keep), credit: refunds ? credit.filter(keep) : [] };
  const total = open.length + due.length + (refunds ? credit.length : 0);
  const count = shown.open.length + shown.due.length + shown.credit.length;

  const dueValue = due.reduce((n, v) => n + v.totals.balance, 0);
  const creditValue = credit.reduce((n, v) => n - v.totals.balance, 0);
  const figures: FigureCardItem[] = [
    { label: "Visits in progress", value: open.length, icon: BedDouble, note: "a deposit is taken on these" },
    { label: "Bills with a balance due", value: due.length, icon: CircleAlert, tone: due.length > 0 ? "warn" : "default" },
    { label: "Balance due", value: inr(dueValue), icon: IndianRupee, tone: dueValue > 0 ? "warn" : "default", note: "on final bills" },
    ...(refunds
      ? [{ label: "Credit to refund", value: inr(creditValue), icon: PiggyBank, tone: creditValue > 0 ? ("ok" as const) : ("default" as const), note: `on ${credit.length} visit${credit.length === 1 ? "" : "s"}` }]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Take a deposit on a visit in progress, or a payment against a final bill"
        actions={
          canAccess(me.role, "/billing/collections") ? (
            <Link href="/billing/collections" className={buttonVariants({ variant: "secondary" })}>
              <Banknote size={14} strokeWidth={2} aria-hidden />
              Collections
            </Link>
          ) : null
        }
      />

      <FigureCard label="Payments summary" figures={figures} size="md" />

      <Panel bodyClassName="p-0">
        {/* UI-37: a plain GET filter over the three lists (no server action, so Enter searches). */}
        <ListSearch
          action="/billing/payments"
          label="Search visits to take payment on"
          placeholder="Patient name or UHID"
          query={query}
          shown={count}
          total={total}
          noun={["visit", "visits"]}
        />
        {query && count === 0 && (
          <ListSearchEmpty action="/billing/payments" title={`No visit matches “${query}”`} message="Search by the patient's name or UHID." />
        )}
      </Panel>

      <VisitList
        title="Visits in progress"
        note="admitted, discharged or consulted and not yet billed, and today's visits"
        rows={shown.open}
        empty={query ? null : "No visit is in progress. A visit appears here from the day it is booked, and an inpatient until the final bill."}
        label="Visits in progress"
      />
      <VisitList
        title="Balance due"
        note="final bills with money still owed, oldest bill first"
        rows={shown.due}
        empty={query ? null : "Every final bill is paid in full."}
        label="Bills with a balance due"
      />
      {refunds && (
        <VisitList
          title="Credit to refund"
          note="the patient paid more than the patient share"
          rows={shown.credit}
          empty={query ? null : "No visit has credit to refund."}
          label="Visits with credit to refund"
        />
      )}
    </>
  );
}

function VisitList({
  title,
  note,
  rows,
  empty,
  label,
}: {
  title: string;
  note: string;
  rows: PaymentVisit[];
  /** The empty state's words; null to draw nothing when the list is empty (a search that kept none). */
  empty: string | null;
  label: string;
}) {
  if (rows.length === 0 && empty === null) return null;
  return (
    <Panel title={title} note={note} actions={rows.length ? <Badge tone="neutral">{rows.length}</Badge> : null} bodyClassName="p-0">
      {rows.length === 0 ? (
        <EmptyState variant="line" title={empty ?? ""} />
      ) : (
        <div className="@container">
          <Table role="table" aria-label={label} className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="min-w-[140px]">
                  Patient
                </TH>
                <TH role="columnheader" className="min-w-[120px]">
                  Visit
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Patient Share
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Paid
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Balance
                </TH>
                <TH role="columnheader" className="w-[1%]" srLabel="Action" />
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((v) => {
                const t = v.totals;
                const kind = receiptKindFor(v.status, isClosedVisit(v.status));
                const action = t.balance < 0 && kind !== "deposit" ? "Refund" : kind === "deposit" ? "Take Deposit" : kind === "payment" && t.balance > 0 ? "Take Payment" : "Open";
                return (
                  <TR key={v.encounterId} role="row" className={S.row} data-payment-visit={v.encounterId}>
                    <td role="cell" className={cell(ROOMY, { full: true })}>
                      <PatientCell
                        name={v.patientName}
                        href={`/patients/${v.patientId}`}
                        uhid={v.uhid}
                        trailing={<Badge tone="neutral">{v.type.toUpperCase()}</Badge>}
                        wrapTrailing
                      />
                    </td>
                    <td role="cell" data-label="Visit" className={cell(cn(ROOMY, "text-label text-ink-2"), { label: true })}>
                      {v.department}
                      <span className="block text-caption text-ink-3">
                        {ENCOUNTER_STATUS[v.status as EncounterStatus] ?? v.status} · {fmtDate(v.billNo ? t.billDate : v.startedAt)}
                      </span>
                      {v.billNo && (
                        <span className="block font-mono text-caption tnum text-ink-3">
                          <RefUnits value={v.billNo} whole />
                        </span>
                      )}
                    </td>
                    <td role="cell" data-label="Patient Share" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                      {inr(t.patientTotal)}
                    </td>
                    <td role="cell" data-label="Paid" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                      {/* Net paid: receipts (and any admission advance) less refunds. */}
                      {inr(t.received + t.advance - t.refunded)}
                    </td>
                    <td role="cell" data-label="Balance" className={cell(cn(NUM, ROOMY), { label: true })}>
                      <span className={cn("block font-semibold", t.balance > 0 ? "text-ink" : t.balance < 0 ? "text-ok" : "text-ink-3")}>
                        {inr(Math.abs(t.balance))}
                        {t.balance < 0 && <span className="ml-[3px] text-micro font-semibold text-ok">Cr</span>}
                      </span>
                      <span className="mt-[4px] flex @min-[660px]:justify-end">
                        {t.balance > 0 ? (
                          <StatusPill tone="warn">Balance due</StatusPill>
                        ) : t.balance < 0 ? (
                          <StatusPill tone="ok">Credit</StatusPill>
                        ) : (
                          <StatusPill tone="ok">Settled</StatusPill>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={cell(undefined, { end: true })}>
                      <Link
                        href={`/billing/payments/${v.encounterId}`}
                        aria-label={`${action} ${v.patientName}, ${v.uhid}`}
                        className={buttonVariants({ variant: action === "Open" ? "secondary" : "primary", size: "sm" })}
                      >
                        {action}
                      </Link>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}
