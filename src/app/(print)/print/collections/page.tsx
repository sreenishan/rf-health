import { requirePageAccess } from "@/lib/auth";
import { cashierLogins, collections, collectionsFilter } from "@/lib/payments-data";
import { KIND_LABEL, MODE_LABEL, PAYMENT_MODES, type ReceiptKind } from "@/lib/payments";
import { dayBounds } from "@/lib/scheduling";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PrintLayout } from "@/components/print-layout";

export const dynamic = "force-dynamic";

export const metadata = { title: "Day-end Collections" };

const TH = "px-1.5 py-1 text-left font-semibold";
const THN = "px-1.5 py-1 text-right font-semibold";
const TD = "px-1.5 py-1";
const TDN = "px-1.5 py-1 text-right tnum";

/**
 * The day-end collections, printed (billing payments, owner approval 24 Nov
 * 2026): the same day and cashier as /billing/collections (?date=, ?cashier=),
 * the totals by mode (received, cancelled, refunded, net) and every entry,
 * with lines for the cashier handing over and the person receiving the cash.
 * Printed by COLLECTIONS_PRINT_ROLES (billing, the front desk, the
 * administrator; canAccess).
 */
export default async function CollectionsPrint({ searchParams }: { searchParams: Promise<{ date?: string; cashier?: string }> }) {
  await requirePageAccess();
  const { day, cashierId } = collectionsFilter(await searchParams);
  const { start, end } = dayBounds(day);
  const [report, logins] = await Promise.all([collections(start, end, cashierId), cashierLogins()]);
  const cashier = logins.find((l) => l.id === cashierId) ?? null;
  const t = report.total;

  return (
    <PrintLayout
      docTitle="DAY-END COLLECTIONS"
      meta={[
        { label: "Day", value: fmtDate(day) },
        { label: "Cashier", value: cashier?.name ?? "Every cashier" },
        { label: "Printed", value: fmtDateTime(new Date()) },
      ]}
      footerNote="Received is every receipt taken that day; cancelled, the receipts cancelled that day; refunded, the refunds paid that day."
    >
      <table className="w-full border-collapse text-[11px]" data-print-by-mode>
        <thead>
          <tr className="border-y border-ink bg-surface-3 uppercase tracking-wide text-ink-2">
            <th className={TH}>Mode</th>
            <th className={THN}>Received</th>
            <th className={THN}>Cancelled</th>
            <th className={THN}>Refunded</th>
            <th className={THN}>Net</th>
          </tr>
        </thead>
        <tbody>
          {PAYMENT_MODES.map((m) => (
            <tr key={m} className="border-b border-line">
              <td className={TD}>{MODE_LABEL[m]}</td>
              <td className={TDN}>{inr(report.byMode[m].received)}</td>
              <td className={TDN}>{inr(report.byMode[m].cancelled)}</td>
              <td className={TDN}>{inr(report.byMode[m].refunded)}</td>
              <td className={TDN}>{inr(report.byMode[m].net)}</td>
            </tr>
          ))}
          <tr className="border-y-2 border-ink font-bold">
            <td className={TD}>Total</td>
            <td className={TDN}>{inr(t.received)}</td>
            <td className={TDN}>{inr(t.cancelled)}</td>
            <td className={TDN}>{inr(t.refunded)}</td>
            <td className={TDN}>{inr(t.net)}</td>
          </tr>
        </tbody>
      </table>

      <h3 className="doc-section-title mt-4 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">Entries</h3>
      {report.entries.length === 0 ? (
        <p className="mt-1 text-[11px] text-ink-2">Nothing was received, cancelled or refunded.</p>
      ) : (
        <table className="mt-1 w-full border-collapse text-[10.5px]" data-print-entries>
          <thead>
            <tr className="border-y border-ink bg-surface-3 uppercase tracking-wide text-ink-2">
              <th className={TH}>Time</th>
              <th className={TH}>Number</th>
              <th className={TH}>Entry</th>
              <th className={TH}>Patient</th>
              <th className={TH}>Mode</th>
              <th className={THN}>Amount</th>
              <th className={TH}>Cashier</th>
            </tr>
          </thead>
          <tbody>
            {report.entries.map((e) => (
              <tr key={`${e.kind}-${e.id}`} className="border-b border-line align-top">
                <td className={`${TD} tnum`}>{fmtTime(e.at)}</td>
                <td className={`${TD} tnum`}>{e.number}</td>
                <td className={TD}>
                  {e.kind === "receipt" ? KIND_LABEL[e.receiptKind as ReceiptKind] : e.kind === "cancelled" ? "Cancelled" : "Refund"}
                  {e.note ? <span className="block text-[9px] text-ink-3">{e.note}</span> : null}
                </td>
                <td className={TD}>
                  {e.patientName}
                  <span className="block text-[9px] text-ink-3 tnum">{e.uhid}</span>
                </td>
                <td className={TD}>
                  {MODE_LABEL[e.mode]}
                  {e.reference ? <span className="block text-[9px] text-ink-3">{e.reference}</span> : null}
                </td>
                <td className={TDN}>{e.kind === "receipt" ? inr(e.amount) : `− ${inr(e.amount)}`}</td>
                <td className={TD}>{e.cashierName ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="mt-12 flex justify-between gap-6">
        <div className="w-[60mm] border-t border-ink pt-1 text-center text-[10px] text-ink-2">Handed over by (cashier)</div>
        <div className="w-[60mm] border-t border-ink pt-1 text-center text-[10px] text-ink-2">Received by</div>
      </div>
    </PrintLayout>
  );
}
