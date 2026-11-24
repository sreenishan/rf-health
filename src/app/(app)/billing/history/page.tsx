import Link from "next/link";
import { Banknote, Files, IndianRupee, PiggyBank, Printer, Receipt, ReceiptText, Search, Wallet } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBilledEncounters } from "@/lib/billing";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { PILLS_WRAP_NARROW, STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { RefUnits } from "@/components/nowrap-units";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { Input } from "@/components/ui/field";
import { ClearFiltersLink } from "@/components/clear-filters-link";

export const dynamic = "force-dynamic";

/**
 * A table on a tablet and every laptop (from 660px of card, STACK_660), stacked records on a phone. The name
 * wraps under a 140px floor, a payer's name longer than the column wraps between its words (PAYER), and Patient
 * Share's heading takes two lines where it must. From 860px of card the bill number and the balance's pill stay
 * on one line each; in a narrower card the number may break after a "/", the pill take two lines and the visit
 * type go under a long name, so the list needs at most about 660px there: it fits a 768 tablet's card (about
 * 703px with a scrollbar) and the 1024 window's with the labelled rail kept open (about 679px).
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
 * Every bill this hospital has raised, newest first, each one re-printable.
 *
 * Laid out as the released worklists are (#20-#22): the totals on the shared
 * figure card, then one row per bill: the bill (its number, which opens the
 * bill's own screen, UI-12, and its date), one identity cell for the patient
 * (PatientCell, UI-06: the name opens the record, the visit type beside it, the
 * UHID and the payer under it), the amounts, and the settlement under the
 * balance it describes, so Print stays in view at 1024px.
 *
 * Test hooks: in each row the first link to /billing/<id> is the bill number
 * (its text exactly the number), a link to /patients/<id>, and the print link
 * named "Print bill <number>" to /print/bill/<id>.
 *
 * A patient filter (hospital feedback round 1, 1.3): `?q=` keeps the bills of
 * patients whose name or UHID contains it (any case), as the patient register's
 * search does, and names each such patient's Bills & Payments
 * (`[data-patient-bills]`). The figures then cover the bills listed.
 */
export default async function BillHistoryPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const me = await requirePageAccess();
  await ensureSeeded();
  const query = String((await searchParams).q ?? "").trim().slice(0, 80);
  const needle = query.toLowerCase();
  const all = await getBilledEncounters();
  const rows = needle
    ? all.filter((r) => r.patientName.toLowerCase().includes(needle) || r.uhid.toLowerCase().includes(needle))
    : all;
  // Each patient listed once, with a link to their Bills & Payments (billing and the administrator).
  const patients = needle
    ? [...new Map(rows.map((r) => [r.patientId, { id: r.patientId, name: r.patientName, uhid: r.uhid }])).values()].filter((x) =>
        canAccess(me.role, `/billing/patient/${x.id}`)
      )
    : [];

  const gross = rows.reduce((n, r) => n + r.gross, 0);
  const patientShare = rows.reduce((n, r) => n + r.patientShare, 0);
  // A negative balance is credit (receipts and any admission advance over the
  // patient share), not a debt: the two are counted apart so neither ever nets
  // the other away. The balance is net of every receipt and refund (getBillTotals).
  const due = rows.reduce((n, r) => n + Math.max(0, r.balance), 0);
  const excess = rows.reduce((n, r) => n + Math.max(0, -r.balance), 0);
  const excessCount = rows.filter((r) => r.balance < 0).length;

  const figures: FigureCardItem[] = [
    { label: "Bills raised", value: rows.length, icon: ReceiptText },
    { label: "Gross billed", value: inr(gross), icon: IndianRupee },
    { label: "Patient share", value: inr(patientShare), icon: Wallet },
    {
      label: "Balance due",
      value: inr(due),
      icon: Banknote,
      tone: due > 0 ? "warn" : "default",
      note: "collectable at the counter",
    },
    {
      label: "Credit to refund",
      value: inr(excess),
      icon: PiggyBank,
      tone: excess > 0 ? "ok" : "default",
      note: excessCount
        ? `on ${excessCount} bill${excessCount === 1 ? "" : "s"}, nothing to collect`
        : "none",
    },
  ];

  return (
    <>
      <PageHeader
        title="Bill History"
        subtitle={
          rows.length
            ? "Every final bill raised at this hospital, newest first, each one re-printable"
            : "No bills raised yet"
        }
        actions={
          <Link href="/billing" className={buttonVariants({ variant: "secondary" })}>
            <Receipt size={14} strokeWidth={2} aria-hidden />
            Billable Encounters
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Bill history summary" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {/* The patient filter: a plain GET search, as the patient register's (Enter searches). */}
        <div className="flex flex-col gap-[10px] border-b border-line px-gutter-sm py-[14px] sm:px-gutter md:flex-row md:items-center md:justify-between">
          <form method="get" role="search" action="/billing/history" className="flex w-full items-center gap-[8px] md:w-[420px]">
            <label className="relative block min-w-0 flex-1">
              <span className="sr-only">Filter bills by patient name or UHID</span>
              <Search
                size={16}
                strokeWidth={2}
                aria-hidden
                className="pointer-events-none absolute left-[12px] top-1/2 -translate-y-1/2 text-ink-3"
              />
              <Input
                type="search"
                name="q"
                defaultValue={query}
                placeholder="Patient name or UHID"
                aria-label="Filter bills by patient name or UHID"
                autoComplete="off"
                className="pl-[36px]"
              />
            </label>
            <button type="submit" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Filter
            </button>
          </form>
          {query && (
            <p className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-2">
              <span>
                {rows.length} bill{rows.length === 1 ? "" : "s"} for &ldquo;{query}&rdquo;
              </span>
              {rows.length > 0 && <ClearFiltersLink href="/billing/history" />}
            </p>
          )}
        </div>
        {patients.length > 0 && (
          <ul className="flex flex-wrap gap-x-[16px] gap-y-[6px] border-b border-line px-gutter-sm py-[10px] text-label sm:px-gutter">
            {patients.slice(0, 6).map((x) => (
              <li key={x.id}>
                <Link data-patient-bills={x.id} href={`/billing/patient/${x.id}`} className="font-medium text-accent underline-offset-2 hover:underline">
                  Bills &amp; Payments: {x.name} <span className="font-mono text-caption tnum text-ink-3">{x.uhid}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {rows.length === 0 && query ? (
          <EmptyState
            icon={<Search strokeWidth={1.75} />}
            title="No bills match this patient"
            message="Check the name or the UHID, or clear the filter to see every bill."
            action={
              <Link href="/billing/history" className={buttonVariants({ variant: "secondary" })}>
                Clear Filters
              </Link>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Files strokeWidth={1.75} />}
            title="No bills raised yet"
            message="A bill lands here the moment a clerk finalises one from the billing worklist. Everything already posted stays editable-free and re-printable from this list."
            action={
              <Link href="/billing" className={buttonVariants({ variant: "secondary" })}>
                Go to Billable Encounters
              </Link>
            }
          />
        ) : (
          // A table on a tablet and wider, stacked records on a phone (STACK_660): the balance, its settlement and
          // Print never go behind a sideways scroll.
          <div className="@container">
          <Table role="table" aria-label="Bills raised" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="w-[1%]">
                  Bill No.
                </TH>
                <TH role="columnheader" className="min-w-[140px]">
                  Patient
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Gross
                </TH>
                <TH role="columnheader" numeric className="w-[1%] whitespace-normal">
                  Patient Share
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Balance
                </TH>
                <TH role="columnheader" className="w-[1%]" srLabel="Print" />
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => {
                const excessOnBill = r.balance < 0;
                return (
                  <TR key={r.encounterId} role="row" className={S.row}>
                    <td role="cell" data-label="Bill No." className={cell(ROOMY, { label: true })}>
                      {/* The bill's own screen, where it can be voided and its
                          history read (UI-12); the print is at the row's end. */}
                      <Link
                        href={`/billing/${r.encounterId}`}
                        title="Open this bill: its charges, void and history"
                        className="font-mono text-label font-medium tnum text-accent underline-offset-2 hover:underline"
                      >
                        <RefUnits value={r.billNo} whole />
                      </Link>
                      <span className="mt-[2px] block whitespace-nowrap text-caption tnum text-ink-3">
                        {fmtDate(r.billDate)}
                      </span>
                    </td>
                    {/* The patient leads a stacked record (order applies to the grid only; a table row keeps its columns). */}
                    <td role="cell" className={cell(cn(ROOMY, "order-first @min-[660px]:order-none"), { full: true })}>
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
                    <td role="cell" data-label="Gross" className={cell(cn(NUM, "whitespace-nowrap font-medium"), { label: true })}>
                      {inr(r.gross)}
                    </td>
                    <td role="cell" data-label="Patient Share" className={cell(cn(NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                      {inr(r.patientShare)}
                    </td>
                    {/* An over-paid advance is a credit, never a minus sign that
                        reads as a broken figure: it shows its own magnitude with
                        the accounting Cr marker beside it. The settlement says
                        the same in words under the amount. */}
                    {/* The amount on one line; its pill on one line from 860px of card, two lines where it must below. */}
                    <td role="cell" data-label="Balance" className={cell(cn(NUM, ROOMY, "whitespace-nowrap", PILLS_WRAP_NARROW), { label: true })}>
                      <span
                        className={
                          excessOnBill
                            ? "block font-semibold text-ok"
                            : r.balance > 0
                              ? "block font-semibold text-ink"
                              : "block text-label text-ink-3"
                        }
                      >
                        {inr(Math.abs(r.balance))}
                        {excessOnBill && <span className="ml-[3px] text-micro font-semibold text-ok">Cr</span>}
                      </span>
                      <span className="mt-[4px] flex @min-[660px]:justify-end">
                        {excessOnBill ? (
                          <StatusPill tone="ok">Credit</StatusPill>
                        ) : r.balance > 0 ? (
                          <StatusPill tone="warn">Balance due</StatusPill>
                        ) : (
                          <StatusPill tone="ok">Settled in full</StatusPill>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={cell(undefined, { end: true })}>
                      <Link
                        href={`/print/bill/${r.encounterId}`}
                        aria-label={`Print bill ${r.billNo}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <Printer size={12} strokeWidth={2} aria-hidden className="text-ink-3" />
                        Print
                      </Link>
                    </td>
                  </TR>
                );
              })}
            </TBody>
            <tfoot className={FOOT.foot}>
              <tr className={FOOT.row}>
                <td colSpan={2} className={cn(FOOT.cell, FOOT.title)}>
                  Total across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </td>
                <td data-label="Gross" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                  {inr(gross)}
                </td>
                <td data-label="Patient Share" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap text-label font-semibold text-ink-2")}>
                  {inr(patientShare)}
                </td>
                <td data-label="Balance" className={cn(FOOT.cell, FOOT.figure, "@min-[660px]:py-[10px]")}>
                  <span className={cn("block whitespace-nowrap font-semibold", due > 0 && "text-warn")}>
                    {inr(due)}
                  </span>
                  <span className="mt-[2px] block text-caption text-ink-3">
                    {excess > 0 ? `${inr(excess)} held in excess advances` : "No excess advances"}
                  </span>
                </td>
                <td className={cn(FOOT.cell, "hidden @min-[660px]:table-cell")} />
              </tr>
            </tfoot>
          </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
