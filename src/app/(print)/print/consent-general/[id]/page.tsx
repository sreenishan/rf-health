import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordConsentPrinted } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { generalConsentTitle } from "@/lib/document-titles";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import {
  GENERAL_SCOPE,
  GUARDIAN_REASON_LABEL,
  PRINT_WATERMARK,
  SIGNER_LABEL,
  STATUS_LABEL,
  generalConsentNo,
  type GuardianReason,
} from "@/lib/consents";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { PrintTick, PrintWatermark, SignatureLines } from "@/components/consent-print";
import { RecordPrint } from "@/components/print-recorder";
import { generalConsentById } from "@/app/(app)/consents/_lib/queries";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the consent and its number, never the patient's name. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return generalConsentTitle((await params).id);
}

/**
 * The General Consent form, to be signed in ink (OD-3) and kept by medical
 * records: the wording word for word with its version, the three items it
 * covers, lines for the patient or guardian, the witness and the date, and the
 * staff member's attestation. A pending consent prints blank for signing, with
 * "PENDING – not valid until recorded" across it; a declined, revoked,
 * superseded or expired one prints with that status across it, never as a
 * clean copy. An accepted one prints with what was recorded.
 *
 * Printed by CONSENT_PRINT_ROLES only (OD-14, canAccess). Opening this page
 * writes nothing; the Print button logs the print (OD-13, RecordPrint). An id
 * with no consent is "not found".
 */
export default async function GeneralConsentPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const c = await generalConsentById(id);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();

  const watermark = PRINT_WATERMARK[c.effective];
  const signer = c.signerName ? `${c.signerName}${c.signerType ? ` (${SIGNER_LABEL[c.signerType]})` : ""}` : null;
  const guardian = c.guardianRelationship
    ? `${c.guardianRelationship}${c.guardianReason ? `, ${GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason}` : ""}`
    : null;

  return (
    <PrintLayout
      docTitle="GENERAL CONSENT"
      meta={[
        { label: "Consent No.", value: generalConsentNo(c.id) },
        { label: "Version", value: c.consentVersion },
        { label: "Status", value: STATUS_LABEL[c.effective] },
      ]}
      footerNote="Signed in ink. The signed original is kept by Medical Records."
    >
      <RecordPrint action={recordConsentPrinted} fields={{ kind: "general", consentId: String(c.id) }} />
      <div className="relative">
        {watermark && <PrintWatermark text={watermark} />}

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Patient Name", value: p.name },
            { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
            { label: "Age / Sex (as registered)", value: ageSex(p.age, p.sex) },
            { label: "Form created", value: fmtDateTime(c.createdAt) },
          ]}
        />

        <section className="avoid-break mt-[12px]" data-print-wording>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Consent</h3>
          <div className="mt-[6px] whitespace-pre-line text-[12px] leading-relaxed text-ink">{c.consentText}</div>
        </section>

        <section className="avoid-break mt-[12px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">I agree to (tick each)</h3>
          <ul className="mt-[6px] flex flex-col gap-[4px]">
            {GENERAL_SCOPE.map((s) => (
              <PrintTick key={s.key} ticked={c.scope?.[s.key] === true}>
                <span className="font-semibold">{s.label}</span>
              </PrintTick>
            ))}
          </ul>
        </section>

        <section className="avoid-break mt-[14px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Signatures</h3>
          <SignatureLines
            lines={[
              { caption: "Signature of patient or guardian" },
              { caption: "Name of the person signing", recorded: signer },
              { caption: "If a guardian: relationship and reason (minor, unconscious, lacks capacity)", recorded: guardian },
              { caption: "Date and time of signing", recorded: c.signedAt ? fmtDateTime(c.signedAt) : null },
              { caption: "Signature of witness" },
              { caption: "Name of witness", recorded: c.witnessName },
            ]}
          />
        </section>

        <section className="avoid-break mt-[18px] border-t border-line pt-[10px]">
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Staff attestation</h3>
          <p className="mt-[4px] text-[11px] leading-snug text-ink-2">
            I confirm that this form was signed in my presence by the person named above, with the witness, and that the
            patient&rsquo;s age was confirmed with them today.
          </p>
          <SignatureLines
            cols={3}
            lines={[
              { caption: "Staff name", recorded: c.attestedByName },
              { caption: "Staff signature" },
              { caption: "Medical Records file reference", recorded: c.paperFormRef },
            ]}
          />
        </section>

        {(c.validUntil || c.revokedAt || c.declineReason) && (
          <section className="avoid-break mt-[14px] text-[11px] leading-snug text-ink-2" data-print-recorded>
            {c.validUntil && <p>Valid until {fmtDate(c.validUntil)}, unless revoked.</p>}
            {c.declineReason && <p>Declined: {c.declineReason}</p>}
            {c.revokedAt && (
              <p>
                Revoked on {fmtDateTime(c.revokedAt)}
                {c.revocationSignerName ? ` at the request of ${c.revocationSignerName}` : ""}
                {c.revokeReason ? `: ${c.revokeReason}` : ""}. It applies from that moment; care already given stands.
              </p>
            )}
          </section>
        )}
      </div>
    </PrintLayout>
  );
}
