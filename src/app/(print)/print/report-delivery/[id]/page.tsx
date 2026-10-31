import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordConsentPrinted } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { reportDeliveryTitle } from "@/lib/document-titles";
import { ageSex, fmtDateTime } from "@/lib/utils";
import {
  DELIVERY_METHODS,
  DELIVERY_METHOD_LABEL,
  DELIVERY_RECORDED_LINE,
  DELIVERY_SCOPES,
  DELIVERY_SCOPE_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_WATERMARK,
  GUARDIAN_REASON_LABEL,
  NOT_AVAILABLE_YET,
  SIGNER_LABEL,
  deliveryMethodApproved,
  reportDeliveryNo,
  type GuardianReason,
} from "@/lib/consents";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { PrintTick, PrintWatermark, SignatureLines } from "@/components/consent-print";
import { RecordPrint } from "@/components/print-recorder";
import { reportDeliveryById } from "@/app/(app)/consents/_lib/queries";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the consent and its number, never the patient's name. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return reportDeliveryTitle((await params).id);
}

/**
 * The Report Delivery Consent form (Phase 7; OD-6, OD-3: signed in ink): the
 * reports it covers and the method, each method listed with only Collect in
 * person in use (the others "Not available yet"), the wording word for word
 * with its version, lines for the patient or guardian, and the staff
 * attestation. A revoked consent prints with REVOKED across it, never as a
 * clean copy. Nothing is sent anywhere.
 *
 * Printed by REPORT_DELIVERY_PRINT_ROLES only (canAccess). Opening this page
 * writes nothing; the Print button logs the print (OD-13, RecordPrint, kind
 * "report_delivery"). An id with no consent is "not found".
 */
export default async function ReportDeliveryPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const c = await reportDeliveryById(id);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();

  const watermark = DELIVERY_WATERMARK[c.status];
  const reason = c.guardianReason ? (GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason) : null;
  const signer = `${c.signerName} (${SIGNER_LABEL[c.signerType]}${c.guardianRelationship ? `, ${c.guardianRelationship}` : ""}${reason ? `, ${reason}` : ""})`;

  return (
    <PrintLayout
      docTitle="REPORT DELIVERY CONSENT"
      meta={[
        { label: "Consent No.", value: reportDeliveryNo(c.id) },
        { label: "Version", value: c.consentVersion },
        { label: "Status", value: DELIVERY_STATUS_LABEL[c.status] },
      ]}
      footerNote="Signed in ink. The signed original is kept by Medical Records."
    >
      <RecordPrint action={recordConsentPrinted} fields={{ kind: "report_delivery", consentId: String(c.id) }} />
      <div className="relative">
        {watermark && <PrintWatermark text={watermark} />}

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Patient Name", value: p.name },
            { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
            { label: "Age / Sex (as registered)", value: ageSex(p.age, p.sex) },
            { label: "Registered mobile", value: <span className="tnum">{c.contactSnapshot ?? "Not on record"}</span> },
          ]}
        />

        <section className="avoid-break mt-[12px]" data-print-delivery-scope>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Reports covered</h3>
          <ul className="mt-[6px] grid grid-cols-3 gap-[6px]">
            {DELIVERY_SCOPES.map((s) => (
              <PrintTick key={s} ticked={s === c.scope}>
                {DELIVERY_SCOPE_LABEL[s]}
              </PrintTick>
            ))}
          </ul>
        </section>

        <section className="avoid-break mt-[12px]" data-print-delivery-methods>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">How the reports are received</h3>
          <ul className="mt-[6px] grid grid-cols-2 gap-[6px]">
            {DELIVERY_METHODS.map((m) => (
              <PrintTick key={m} ticked={m === c.method}>
                {DELIVERY_METHOD_LABEL[m]}
                {!deliveryMethodApproved(m) && <span className="text-ink-3"> ({NOT_AVAILABLE_YET})</span>}
              </PrintTick>
            ))}
          </ul>
          <p className="mt-[6px] text-[11px] leading-snug text-ink-2">{DELIVERY_RECORDED_LINE}. Nothing is sent by SMS, email or a portal.</p>
        </section>

        <section className="avoid-break mt-[12px]" data-print-wording>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Consent</h3>
          <div className="mt-[6px] whitespace-pre-line text-[12px] leading-relaxed text-ink">{c.consentText}</div>
        </section>

        <section className="avoid-break mt-[14px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Signature</h3>
          <SignatureLines
            lines={[
              { caption: "Signature of patient or guardian" },
              { caption: "Name of the person signing", recorded: signer },
            ]}
          />
        </section>

        <section className="avoid-break mt-[18px] border-t border-line pt-[10px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Staff attestation</h3>
          <p className="mt-[4px] text-[11px] leading-snug text-ink-2">
            I confirm that this form was signed in my presence by the person named above.
          </p>
          <SignatureLines
            cols={3}
            lines={[
              { caption: "Staff name", recorded: c.attestedByName },
              { caption: "Date and time of signing", recorded: fmtDateTime(c.signedAt) },
              { caption: "Recorded on", recorded: fmtDateTime(c.createdAt) },
            ]}
          />
        </section>

        {c.revokedAt && (
          <section className="avoid-break mt-[14px] text-[11px] leading-snug text-ink-2" data-print-recorded>
            <p>
              Revoked on {fmtDateTime(c.revokedAt)}
              {c.revokedByName ? ` by ${c.revokedByName}` : ""}
              {c.revokeReason ? `: ${c.revokeReason}` : ""}.
            </p>
          </section>
        )}
      </div>
    </PrintLayout>
  );
}
