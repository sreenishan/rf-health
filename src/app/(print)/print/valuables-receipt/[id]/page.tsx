import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordConsentPrinted } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { valuablesReceiptTitle } from "@/lib/document-titles";
import { ageSex, fmtDateTime } from "@/lib/utils";
import {
  GUARDIAN_REASON_LABEL,
  VALUABLES_SIGNER_LABEL,
  VALUABLES_STATUS_LABEL,
  VALUABLES_WATERMARK,
  VALUABLE_TYPE_LABEL,
  valuablesNo,
  type GuardianReason,
} from "@/lib/consents";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { PrintWatermark, SignatureLines } from "@/components/consent-print";
import { RecordPrint } from "@/components/print-recorder";
import { valuablesById } from "@/app/(app)/consents/_lib/queries";
import { itemWhere } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the declaration and its number, never the patient's name. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return valuablesReceiptTitle((await params).id);
}

/**
 * The valuables receipt (Phase 4, B5), signed in ink (OD-3): every item with
 * its type, quantity and where it is now (kept by the patient, handed to the
 * relative named, in the hospital's custody with the custodian, returned to
 * whom and when), the acknowledgement word for word with its version, lines
 * for the patient or guardian (or staff on the patient's behalf), the
 * witnesses and the custodian, and the staff attestation. A voided
 * declaration prints with VOIDED across it, never as a clean receipt.
 *
 * Printed by VALUABLES_PRINT_ROLES only (canAccess). Opening this page writes
 * nothing; the Print button logs the print (RecordPrint, kind "valuables").
 * An id with no declaration is "not found".
 */
export default async function ValuablesReceiptPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const v = await valuablesById(id);
  if (!v) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, v.patientId)).then(first);
  if (!p) notFound();

  const watermark = VALUABLES_WATERMARK[v.status];
  const custodians = [...new Set(v.items.filter((i) => i.disposition === "hospital_custody").map((i) => i.custodianName).filter(Boolean))];
  const reason = v.guardianReason ? (GUARDIAN_REASON_LABEL[v.guardianReason as GuardianReason] ?? v.guardianReason) : null;
  const signer = `${v.signerName} (${VALUABLES_SIGNER_LABEL[v.signerType]}${v.guardianRelationship ? `, ${v.guardianRelationship}` : ""}${reason ? `, ${reason}` : ""})`;

  return (
    <PrintLayout
      docTitle="VALUABLES RECEIPT"
      meta={[
        { label: "Declaration No.", value: valuablesNo(v.id) },
        { label: "Version", value: v.acknowledgementVersion },
        { label: "Status", value: VALUABLES_STATUS_LABEL[v.status] },
      ]}
      footerNote="Signed in ink. The signed original is kept by Medical Records; a copy is given to the patient or relative."
    >
      <RecordPrint action={recordConsentPrinted} fields={{ kind: "valuables", consentId: String(v.id) }} />
      <div className="relative">
        {watermark && <PrintWatermark text={watermark} />}

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Patient Name", value: p.name },
            { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
            { label: "Age / Sex (as registered)", value: ageSex(p.age, p.sex) },
            { label: "Recorded", value: fmtDateTime(v.createdAt) },
          ]}
        />

        <table className="mt-3 w-full border-collapse text-[11px]" data-print-items>
          <thead>
            <tr className="border-y border-ink bg-surface-3 text-[11px] uppercase tracking-wide text-ink-2">
              <th className="w-[8mm] px-1.5 py-1 text-left font-semibold">Sl.</th>
              <th className="px-1.5 py-1 text-left font-semibold">Description</th>
              <th className="w-[22mm] px-1.5 py-1 text-left font-semibold">Type</th>
              <th className="w-[12mm] px-1.5 py-1 text-right font-semibold">Qty</th>
              <th className="w-[62mm] px-1.5 py-1 text-left font-semibold">Where it is now</th>
            </tr>
          </thead>
          <tbody>
            {v.items.map((i, n) => (
              <tr key={i.id} className="border-b border-line align-top" data-print-item={i.id}>
                <td className="px-1.5 py-1 tnum">{n + 1}</td>
                <td className="px-1.5 py-1 font-medium text-ink">{i.description}</td>
                <td className="px-1.5 py-1">{VALUABLE_TYPE_LABEL[i.itemType]}</td>
                <td className="px-1.5 py-1 text-right tnum">{i.quantity}</td>
                <td className="px-1.5 py-1">
                  {itemWhere(i)}
                  {i.receiverPhone ? `, ${i.receiverPhone}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="avoid-break mt-[12px]" data-print-wording>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Acknowledgement</h3>
          <div className="mt-[6px] whitespace-pre-line text-[12px] leading-relaxed text-ink">{v.acknowledgementText}</div>
        </section>

        <section className="avoid-break mt-[14px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Signatures</h3>
          <SignatureLines
            lines={[
              { caption: "Signature of patient, guardian, or staff on the patient's behalf" },
              { caption: "Name of the person signing", recorded: signer },
              { caption: "Signature of witness" },
              { caption: "Name of witness", recorded: v.witnessName },
              { caption: "Signature of second witness (when staff sign on the patient's behalf)" },
              { caption: "Name of second witness", recorded: v.witness2Name },
              { caption: "Signature of custodian (items in hospital custody)" },
              { caption: "Name of custodian", recorded: custodians.length ? custodians.join(", ") : null },
            ]}
          />
        </section>

        <section className="avoid-break mt-[18px] border-t border-line pt-[10px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Staff attestation</h3>
          <p className="mt-[4px] text-[11px] leading-snug text-ink-2">
            I confirm that I checked each item listed, and that this receipt was signed in my presence by the person named above,
            with the witness.
          </p>
          <SignatureLines
            cols={3}
            lines={[
              { caption: "Staff name", recorded: v.attestedByName },
              { caption: "Date and time of signing", recorded: fmtDateTime(v.signedAt) },
              { caption: "Medical Records file reference", recorded: v.paperFormRef },
            ]}
          />
        </section>

        {v.voidedAt && (
          <section className="avoid-break mt-[14px] text-[11px] leading-snug text-ink-2" data-print-recorded>
            <p>
              Voided on {fmtDateTime(v.voidedAt)}
              {v.voidedByName ? ` by ${v.voidedByName}` : ""}
              {v.voidReason ? `: ${v.voidReason}` : ""}.
            </p>
          </section>
        )}
      </div>
    </PrintLayout>
  );
}
