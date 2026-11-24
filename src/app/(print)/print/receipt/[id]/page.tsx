import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, receipt } from "@/lib/db";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { parseId } from "@/lib/ids";
import { amountInWords, billNo, getBillSummary, STATUS_BILLED } from "@/lib/billing";
import { receiptDocument } from "@/lib/payments-data";
import { KIND_LABEL, MODE_LABEL } from "@/lib/payments";
import { inr } from "@/lib/money";
import { ageSex, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { PrintWatermark } from "@/components/consent-print";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the receipt number, never the patient's name; only for a role that may print it. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const raw = (await params).id;
  const user = await getCurrentUser();
  const id = parseId(raw);
  if (!user || !id || !canAccess(user.role, `/print/receipt/${raw}`)) return {};
  const row = await db.select({ no: receipt.receiptNo }).from(receipt).where(eq(receipt.id, id)).then(first);
  return row ? { title: `Receipt ${row.no}` } : {};
}

/**
 * A receipt slip (billing payments, owner approval 24 Nov 2026): the number
 * (RCP-<year>-<serial>, never reused), the patient and visit, deposit or
 * payment, the amount in figures and words, the mode and reference, who
 * received it and when, and the visit's balance as it stands now. A
 * cancelled receipt prints with CANCELLED across it and its reason, never as
 * a clean slip. Printed by RECEIPT_PRINT_ROLES (billing, the front desk, the
 * administrator; canAccess); anyone else gets No access.
 */
export default async function ReceiptPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const doc = await receiptDocument(id);
  if (!doc) notFound();
  const { r, patient: p } = doc;
  const summary = await getBillSummary(r.encounterId);
  const number = doc.status === STATUS_BILLED ? await billNo(r.encounterId) : null;
  const balance = summary.balance;

  return (
    <PrintLayout
      docTitle={r.kind === "deposit" ? "DEPOSIT RECEIPT" : "PAYMENT RECEIPT"}
      meta={[
        { label: "Receipt No", value: r.receiptNo },
        { label: "Date", value: fmtDateTime(r.receivedAt) },
      ]}
      footerNote="A computer-generated receipt. Keep it until the visit's final bill is settled."
    >
      <div className="relative">
        {r.cancelledAt && <PrintWatermark text="Cancelled" />}
        <DocFieldRow
          cols={4}
          fields={[
            { label: "Patient Name", value: p.name },
            { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
            { label: "Age / Sex", value: ageSex(p.age, p.sex) },
            { label: "Visit", value: `${doc.type.toUpperCase()} · ${doc.department} · #${r.encounterId}` },
          ]}
        />

        <section className="avoid-break mt-4 border-y-2 border-ink py-2" data-receipt-amount={r.amount}>
          <div className="flex items-baseline justify-between gap-3 text-[13px] font-bold">
            <span>
              {KIND_LABEL[r.kind]} received{number ? ` against bill ${number}` : ""}
            </span>
            <span className="tnum">{inr(r.amount)}</span>
          </div>
          <p className="mt-0.5 text-[10px] text-ink-2">{amountInWords(r.amount)}</p>
        </section>

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Mode", value: MODE_LABEL[r.mode] },
            { label: "Reference", value: r.reference ?? "–" },
            { label: "Paid by", value: r.paidBy ?? "Patient" },
            { label: "Received by", value: doc.by ?? "–" },
          ]}
        />

        {r.cancelledAt ? (
          <p className="mt-3 text-[11px] text-ink-2" data-receipt-cancelled>
            Cancelled on {fmtDateTime(r.cancelledAt)} by {doc.cancelledByName ?? "–"}: {r.cancelReason}. This amount does not
            count towards the visit&apos;s balance.
          </p>
        ) : (
          <p className="mt-3 text-[11px] text-ink-2">
            Balance on this visit as printed:{" "}
            <span className="font-semibold tnum">
              {balance > 0 ? `${inr(balance)} due` : balance < 0 ? `${inr(-balance)} in credit` : "settled"}
            </span>
            {doc.status !== STATUS_BILLED ? " (charges may still be added before the final bill)." : "."}
          </p>
        )}

        <div className="mt-10 flex justify-end">
          <div className="w-[60mm] border-t border-ink pt-1 text-center text-[10px] text-ink-2">Cashier&apos;s signature</div>
        </div>
      </div>
    </PrintLayout>
  );
}
