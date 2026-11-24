import Link from "next/link";
import { Ban, Banknote, IndianRupee, Printer, Undo2, Wallet } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { cashierLogins, collections, collectionsFilter } from "@/lib/payments-data";
import { KIND_LABEL, MODE_LABEL, PAYMENT_MODES, type ReceiptKind } from "@/lib/payments";
import { dayBounds, isoDate } from "@/lib/scheduling";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";

export const dynamic = "force-dynamic";

const S = STACK_660;
const FOOT = STACK_660_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) => stackCell(S, o, className);
const NUM = "tnum tabular-nums whitespace-nowrap @min-[660px]:text-right";

/**
 * Collections (billing payments, owner approval 24 Nov 2026): the day-end
 * report a cashier hands over with the cash. For one day (today unless
 * another is chosen) and optionally one cashier:
 *  - per mode and in all: received (receipts taken that day), cancelled
 *    (receipts cancelled that day, against the cashier who took them),
 *    refunded (refunds paid that day) and net;
 *  - every receipt, cancellation and refund, in time order.
 * Printable (/print/collections, same filter). The filter is a plain GET
 * form (Enter applies it). Billing, the front desk and the administrator.
 */
export default async function CollectionsPage({ searchParams }: { searchParams: Promise<{ date?: string; cashier?: string }> }) {
  const me = await requirePageAccess();
  await ensureSeeded();
  const sp = await searchParams;
  const { day, cashierId } = collectionsFilter(sp);
  const { start, end } = dayBounds(day);
  const [report, logins] = await Promise.all([collections(start, end, cashierId), cashierLogins()]);
  const cashier = logins.find((l) => l.id === cashierId) ?? null;
  const printHref = `/print/collections?date=${isoDate(day)}${cashierId ? `&cashier=${cashierId}` : ""}`;
  const t = report.total;

  const figures: FigureCardItem[] = [
    { label: "Received", value: inr(t.received), icon: Wallet, note: `${report.entries.filter((e) => e.kind === "receipt").length} receipts` },
    { label: "Cancelled", value: inr(t.cancelled), icon: Ban, tone: t.cancelled > 0 ? "warn" : "default" },
    { label: "Refunded", value: inr(t.refunded), icon: Undo2, tone: t.refunded > 0 ? "warn" : "default" },
    { label: "Net collected", value: inr(t.net), icon: IndianRupee, note: "received less cancelled and refunded" },
    { label: "Net cash", value: inr(report.byMode.cash.net), icon: Banknote, note: "to hand over in cash" },
  ];

  return (
    <>
      <PageHeader
        title="Collections"
        subtitle={`${fmtDate(day)}${cashier ? ` · ${cashier.name}` : " · every cashier"}`}
        actions={
          canAccess(me.role, "/print/collections") ? (
            <Link href={printHref} className={buttonVariants({ variant: "secondary" })}>
              <Printer size={14} strokeWidth={2} aria-hidden />
              Print Collections
            </Link>
          ) : null
        }
      />

      <Panel bodyClassName="p-0">
        {/* A plain GET filter (no server action): Enter applies it. */}
        <form method="get" action="/billing/collections" role="search" aria-label="Collections for a day" className="flex flex-wrap items-end gap-[10px] px-gutter py-[14px]">
          <div>
            <Label htmlFor="collections-date">Day</Label>
            <Input id="collections-date" name="date" type="date" defaultValue={isoDate(day)} max={isoDate(new Date())} className="tnum" />
          </div>
          <div className="min-w-[200px]">
            <Label htmlFor="collections-cashier">Cashier</Label>
            <Select id="collections-cashier" name="cashier" defaultValue={cashierId ? String(cashierId) : ""}>
              <option value="">Every cashier</option>
              {logins.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Show
          </button>
        </form>
      </Panel>

      <FigureCard label="Collections summary" figures={figures} size="md" />

      <Panel title="By Mode" bodyClassName="p-0">
        <div className="@container">
          <Table role="table" aria-label="Collections by mode" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader">Mode</TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Received
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Cancelled
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Refunded
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Net
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {PAYMENT_MODES.map((m) => {
                const x = report.byMode[m];
                return (
                  <TR key={m} role="row" className={S.row} data-mode={m}>
                    <td role="cell" className={cell("font-medium text-ink", { full: true })}>
                      {MODE_LABEL[m]}
                    </td>
                    <td role="cell" data-label="Received" className={cell(NUM, { label: true })}>
                      {inr(x.received)}
                    </td>
                    <td role="cell" data-label="Cancelled" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                      {inr(x.cancelled)}
                    </td>
                    <td role="cell" data-label="Refunded" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                      {inr(x.refunded)}
                    </td>
                    <td role="cell" data-label="Net" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                      {inr(x.net)}
                    </td>
                  </TR>
                );
              })}
            </TBody>
            <tfoot className={FOOT.foot}>
              <tr className={FOOT.row}>
                <td className={cn(FOOT.cell, FOOT.title)}>Total</td>
                <td data-label="Received" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                  {inr(t.received)}
                </td>
                <td data-label="Cancelled" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                  {inr(t.cancelled)}
                </td>
                <td data-label="Refunded" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                  {inr(t.refunded)}
                </td>
                <td data-label="Net" className={cn(FOOT.cell, FOOT.figure, "font-semibold")} data-net-total={t.net}>
                  {inr(t.net)}
                </td>
              </tr>
            </tfoot>
          </Table>
        </div>
      </Panel>

      <Panel title="Receipts and Refunds" note="in the order they happened" bodyClassName="p-0">
        {report.entries.length === 0 ? (
          <EmptyState variant="line" title={`Nothing was received, cancelled or refunded on ${fmtDate(day)}${cashier ? ` by ${cashier.name}` : ""}.`} />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Receipts and refunds" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="w-[1%]">
                    Time
                  </TH>
                  <TH role="columnheader">Number</TH>
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Mode
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Amount
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Cashier
                  </TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {report.entries.map((e) => (
                  <TR key={`${e.kind}-${e.id}`} role="row" className={S.row} data-collection-entry={e.kind} data-number={e.number}>
                    <td role="cell" data-label="Time" className={cell("whitespace-nowrap text-label tnum text-ink-2", { label: true })}>
                      {fmtTime(e.at)}
                    </td>
                    <td role="cell" className={cell(undefined, { full: true })}>
                      <span className="flex flex-wrap items-center gap-[6px]">
                        <Link href={`/billing/payments/${e.encounterId}`} className="font-mono text-label font-medium tnum text-accent hover:underline">
                          {e.number}
                        </Link>
                        {e.kind === "receipt" ? (
                          <StatusPill tone="neutral">{KIND_LABEL[e.receiptKind as ReceiptKind]}</StatusPill>
                        ) : e.kind === "cancelled" ? (
                          <StatusPill tone="critical">Cancelled</StatusPill>
                        ) : (
                          <StatusPill tone="info">Refund</StatusPill>
                        )}
                      </span>
                      {e.note && <span className="mt-[2px] block text-caption text-ink-3">{e.note}</span>}
                    </td>
                    <td role="cell" data-label="Patient" className={cell("text-label text-ink-2", { label: true })}>
                      {e.patientName}
                      <span className="block font-mono text-caption tnum text-ink-3">{e.uhid}</span>
                    </td>
                    <td role="cell" data-label="Mode" className={cell("text-label text-ink-2", { label: true })}>
                      {MODE_LABEL[e.mode]}
                      {e.reference && <span className="block break-all text-caption text-ink-3">{e.reference}</span>}
                    </td>
                    <td role="cell" data-label="Amount" className={cell(cn(NUM, e.kind === "receipt" ? "font-semibold" : "text-critical"), { label: true })}>
                      {e.kind === "receipt" ? inr(e.amount) : `− ${inr(e.amount)}`}
                    </td>
                    <td role="cell" data-label="Cashier" className={cell("text-label text-ink-2", { label: true })}>
                      {e.cashierName ?? "unknown"}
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
