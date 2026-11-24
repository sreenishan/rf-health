import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, refund } from "@/lib/db";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { parseId } from "@/lib/ids";
import { amountInWords, billNo, STATUS_BILLED } from "@/lib/billing";
import { refundDocument } from "@/lib/payments-data";
import { MODE_LABEL } from "@/lib/payments";
import { inr } from "@/lib/money";
import { ageSex, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the voucher number, never the patient's name; only for a role that may print it. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const raw = (await params).id;
  const user = await getCurrentUser();
  const id = parseId(raw);
  if (!user || !id || !canAccess(user.role, `/print/refund/${raw}`)) return {};
  const row = await db.select({ no: refund.refundNo }).from(refund).where(eq(refund.id, id)).then(first);
  return row ? { title: `Refund Voucher ${row.no}` } : {};
}

/**
 * A refund voucher (billing payments, owner approval 24 Nov 2026): the
 * number (RFD-<year>-<serial>, never reused), the patient and visit, the
 * amount in figures and words, the mode and reference, the reason, who paid
 * it and when, with lines for the patient's and the cashier's signatures.
 * Printed by REFUND_PRINT_ROLES (billing and the administrator; canAccess).
 */
export default async function RefundVoucherPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const doc = await refundDocument(id);
  if (!doc) notFound();
  const { r, patient: p } = doc;
  const number = doc.status === STATUS_BILLED ? await billNo(r.encounterId) : null;

  return (
    <PrintLayout
      docTitle="REFUND VOUCHER"
      meta={[
        { label: "Voucher No", value: r.refundNo },
        { label: "Date", value: fmtDateTime(r.refundedAt) },
      ]}
      footerNote="A computer-generated voucher, signed by the person receiving the money and the cashier."
    >
      <DocFieldRow
        cols={4}
        fields={[
          { label: "Patient Name", value: p.name },
          { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
          { label: "Age / Sex", value: ageSex(p.age, p.sex) },
          { label: number ? "Bill" : "Visit", value: number ?? `${doc.type.toUpperCase()} · ${doc.department} · #${r.encounterId}` },
        ]}
      />

      <section className="avoid-break mt-4 border-y-2 border-ink py-2" data-refund-amount={r.amount}>
        <div className="flex items-baseline justify-between gap-3 text-[13px] font-bold">
          <span>Refunded to the patient</span>
          <span className="tnum">{inr(r.amount)}</span>
        </div>
        <p className="mt-0.5 text-[10px] text-ink-2">{amountInWords(r.amount)}</p>
      </section>

      <DocFieldRow
        cols={4}
        fields={[
          { label: "Mode", value: MODE_LABEL[r.mode] },
          { label: "Reference", value: r.reference ?? "–" },
          { label: "Reason", value: r.reason },
          { label: "Paid by", value: doc.by ?? "–" },
        ]}
      />

      <div className="mt-12 flex justify-between gap-6">
        <div className="w-[60mm] border-t border-ink pt-1 text-center text-[10px] text-ink-2">Received by (patient or attendant)</div>
        <div className="w-[60mm] border-t border-ink pt-1 text-center text-[10px] text-ink-2">Cashier&apos;s signature</div>
      </div>
    </PrintLayout>
  );
}
