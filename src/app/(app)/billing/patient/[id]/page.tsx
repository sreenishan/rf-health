import Link from "next/link";
import { notFound } from "next/navigation";
import { Files, Printer, Receipt } from "lucide-react";
import { desc, eq, inArray } from "drizzle-orm";
import { admission, appUser, billLine, billVoid, db, encounter, first, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { STATUS_BILLED, billNos, getBillTotals } from "@/lib/billing";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { PILLS_WRAP_NARROW, STACK_860, stackCell } from "@/components/ui/stacked-table";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { RefUnits } from "@/components/nowrap-units";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

const S = STACK_860;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums whitespace-nowrap @min-[860px]:text-right";
const ROOMY = "@min-[860px]:py-[10px]";

/**
 * Bills & Payments (hospital feedback round 1, 1.3): one patient's bills, for
 * the billing desk (and the administrator, read-only: the page has no
 * action). It sits under /billing, so it opens for the roles whose menu holds
 * Billing (canAccess), and is reached from the patient record and from Bill
 * History's patient filter. A page of its own rather than a tab on the record:
 * the record is every role's, and its tabs are the clinical record; a bill
 * list belongs with the billing desk's screens, and this way no other role's
 * record reads a bill.
 *
 * Every visit with a bill: a final bill (the visit billed), a provisional one
 * (charges posted, no final bill yet), and each voided version of a final
 * bill (bill_void, marked Voided, with its gross, reason and time). Each bill
 * shows the visit's type and dates, its number and date, the gross, the payer
 * and patient shares, what was paid (receipts, less refunds, and the advance
 * typed at admission for a stay admitted before receipts) and the balance
 * with its settlement, with links to open and print it and to its payments.
 * The figures are the shared bill totals (getBillTotals, the same sums as the
 * printed bill; billing payments, 24 Nov 2026).
 *
 * Test hooks: `tr[data-bill-row="<encounterId>"]` with `[data-bill-kind]`
 * ("final" or "provisional") and `[data-settlement]`; `tr[data-voided-bill]`.
 */
export default async function PatientBillsPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  await ensureSeeded();
  const { id } = await params;
  const patientId = parseId(id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  const visits = await db
    .select({
      id: encounter.id,
      type: encounter.type,
      department: encounter.department,
      startedAt: encounter.startedAt,
      endedAt: encounter.endedAt,
      status: encounter.status,
    })
    .from(encounter)
    .where(eq(encounter.patientId, p.id))
    .orderBy(desc(encounter.startedAt), desc(encounter.id));
  const ids = visits.map((v) => v.id);
  const [posted, voids, stays] = ids.length
    ? await Promise.all([
        db.selectDistinct({ encounterId: billLine.encounterId }).from(billLine).where(inArray(billLine.encounterId, ids)),
        db
          .select({
            id: billVoid.id,
            encounterId: billVoid.encounterId,
            billNo: billVoid.billNo,
            gross: billVoid.gross,
            reason: billVoid.reason,
            voidedAt: billVoid.voidedAt,
            by: appUser.name,
          })
          .from(billVoid)
          .leftJoin(appUser, eq(appUser.id, billVoid.voidedBy))
          .where(inArray(billVoid.encounterId, ids))
          .orderBy(desc(billVoid.voidedAt), desc(billVoid.id)),
        db
          .select({ encounterId: admission.encounterId, admittedAt: admission.admittedAt, dischargedAt: admission.dischargedAt })
          .from(admission)
          .where(inArray(admission.encounterId, ids)),
      ])
    : [[], [], []];
  const withLines = new Set(posted.map((r) => r.encounterId));
  const voided = new Set(voids.map((v) => v.encounterId));
  const billed = visits.filter((v) => v.status === STATUS_BILLED || withLines.has(v.id) || voided.has(v.id));
  const billedIds = billed.map((v) => v.id);
  const [totals, numbers] = await Promise.all([getBillTotals(billedIds), billNos(billedIds)]);
  const stayOf = new Map(stays.map((s) => [s.encounterId, s]));
  const opensBill = canAccess(me.role, "/billing/0");
  const opensPayments = canAccess(me.role, "/billing/payments/0");
  const printsBill = canAccess(me.role, "/print/bill/0");

  return (
    <>
      <PageHeader
        title="Bills & Payments"
        subtitle="Every bill on this patient's visits, newest first: final, provisional and voided"
        actions={
          <>
            <BackLink href={`/patients/${p.id}`}>Back to Patient Record</BackLink>
            {canAccess(me.role, "/billing/history") && (
              <Link href="/billing/history" className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Files size={14} strokeWidth={2} aria-hidden />
                Bill History
              </Link>
            )}
          </>
        }
      />
      <PatientHeader patient={p} />

      <Panel
        title="Bills"
        note="The balance is the patient share less discounts and what was paid (receipts, less refunds, and any advance recorded at admission)"
        bodyClassName="p-0"
      >
        {billed.length === 0 ? (
          <EmptyState
            icon={<Receipt strokeWidth={1.75} />}
            title="No bills on this patient's visits"
            message="A bill appears here once a charge is posted on one of the patient's visits."
          />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Bills and payments" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[150px]">
                    Visit
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Bill
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Gross
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%] whitespace-normal">
                    Payer Share
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%] whitespace-normal">
                    Patient Share
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Paid
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Balance
                  </TH>
                  <TH role="columnheader" className="w-[1%]" srLabel="Open or print" />
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {billed.flatMap((v) => {
                  const t = totals.get(v.id)!;
                  const final = v.status === STATUS_BILLED;
                  const stay = stayOf.get(v.id);
                  const no = numbers.get(v.id) ?? "";
                  const from = stay?.admittedAt ?? v.startedAt;
                  const to = stay ? stay.dischargedAt : v.endedAt;
                  const rows = [
                    <TR key={`bill-${v.id}`} role="row" className={S.row} data-bill-row={v.id}>
                      <td role="cell" className={cell(ROOMY, { full: true })}>
                        <span className="flex flex-wrap items-center gap-[6px]">
                          <Badge tone={v.type === "ipd" ? "info" : "neutral"}>{v.type.toUpperCase()}</Badge>
                          <span className="font-medium text-ink">{v.department}</span>
                        </span>
                        <span className="mt-[2px] block text-caption tnum text-ink-3">
                          {fmtDate(from)}
                          {to && fmtDate(to) !== fmtDate(from) ? ` to ${fmtDate(to)}` : ""}
                        </span>
                      </td>
                      <td role="cell" data-label="Bill" className={cell(ROOMY, { label: true })}>
                        <span className="block font-mono text-label font-medium tnum text-ink">
                          <RefUnits value={no} whole />
                        </span>
                        <span className="mt-[2px] block whitespace-nowrap text-caption tnum text-ink-3">{fmtDate(t.billDate)}</span>
                        <span className="mt-[4px] flex" data-bill-kind={final ? "final" : "provisional"}>
                          {final ? <StatusPill tone="ok">Final bill</StatusPill> : <StatusPill tone="warn">Provisional</StatusPill>}
                        </span>
                      </td>
                      <td role="cell" data-label="Gross" className={cell(cn(NUM, "font-medium"), { label: true })}>
                        {inr(t.gross)}
                      </td>
                      <td role="cell" data-label="Payer Share" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                        {inr(t.payerTotal)}
                        <span className="mt-[2px] block text-caption font-normal text-ink-3 @min-[860px]:whitespace-normal">{t.payer.name}</span>
                      </td>
                      <td role="cell" data-label="Patient Share" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                        {inr(t.patientTotal)}
                      </td>
                      <td role="cell" data-label="Paid" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })} data-paid={t.received + t.advance - t.refunded}>
                        {inr(t.received + t.advance - t.refunded)}
                        {(t.advance > 0 || t.refunded > 0) && (
                          <span className="mt-[2px] block text-caption font-normal text-ink-3 @min-[860px]:whitespace-normal">
                            {[
                              t.received > 0 ? `${inr(t.received)} received` : null,
                              t.advance > 0 ? `${inr(t.advance)} advance at admission` : null,
                              t.refunded > 0 ? `${inr(t.refunded)} refunded` : null,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        )}
                      </td>
                      <td role="cell" data-label="Balance" className={cell(cn(NUM, ROOMY, PILLS_WRAP_NARROW), { label: true })}>
                        <span className={cn("block font-semibold", t.balance < 0 ? "text-ok" : t.balance > 0 ? "text-ink" : "text-ink-3")}>
                          {inr(Math.abs(t.balance))}
                          {t.balance < 0 && <span className="ml-[3px] text-micro font-semibold text-ok">Cr</span>}
                        </span>
                        <span className="mt-[4px] flex @min-[860px]:justify-end" data-settlement>
                          {t.balance < 0 ? (
                            <StatusPill tone="ok">Credit</StatusPill>
                          ) : t.balance > 0 ? (
                            <StatusPill tone="warn">Balance due</StatusPill>
                          ) : (
                            <StatusPill tone="ok">Settled</StatusPill>
                          )}
                        </span>
                      </td>
                      <td role="cell" className={cell("whitespace-nowrap", { end: true })}>
                        <span className="inline-flex flex-wrap gap-[6px] @min-[860px]:justify-end">
                          {opensBill && (
                            <Link
                              href={`/billing/${v.id}`}
                              aria-label={`Open bill ${no}`}
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                            >
                              Open
                            </Link>
                          )}
                          {opensPayments && (
                            <Link
                              href={`/billing/payments/${v.id}`}
                              aria-label={`Payments on bill ${no}`}
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                            >
                              Payments
                            </Link>
                          )}
                          {printsBill && (
                            <Link
                              href={`/print/bill/${v.id}`}
                              aria-label={`Print bill ${no}`}
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                            >
                              <Printer size={12} strokeWidth={2} aria-hidden className="text-ink-3" />
                              Print
                            </Link>
                          )}
                        </span>
                      </td>
                    </TR>,
                  ];
                  for (const x of voids.filter((x) => x.encounterId === v.id)) {
                    rows.push(
                      <TR key={`void-${x.id}`} role="row" className={cn(S.row, "bg-surface-3")} data-voided-bill={x.id}>
                        <td role="cell" className={cell("text-caption text-ink-3", { full: true })}>
                          Earlier version of this visit&rsquo;s bill
                        </td>
                        <td role="cell" data-label="Bill" className={cell(ROOMY, { label: true })}>
                          <span className="block font-mono text-label tnum text-ink-3 line-through">
                            <RefUnits value={x.billNo} whole />
                          </span>
                          <span className="mt-[4px] flex">
                            <StatusPill tone="critical">Voided</StatusPill>
                          </span>
                        </td>
                        <td role="cell" data-label="Gross" className={cell(cn(NUM, "text-label text-ink-3"), { label: true })}>
                          {inr(x.gross)}
                        </td>
                        <td role="cell" colSpan={5} data-label="Voided" className={cell("text-caption text-ink-3", { label: true, full: true })}>
                          {x.reason} · {fmtDateTime(x.voidedAt)}
                          {x.by ? ` · by ${x.by}` : ""}
                        </td>
                      </TR>
                    );
                  }
                  return rows;
                })}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
