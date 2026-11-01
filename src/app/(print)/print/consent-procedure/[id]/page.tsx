import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordConsentPrinted } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { procedureConsentTitle } from "@/lib/document-titles";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import {
  GUARDIAN_REASON_LABEL,
  PROCEDURE_STATUS_LABEL,
  PROCEDURE_TEXT_FIELDS,
  SIGNER_LABEL,
  procedureConsentNo,
  procedurePrintWatermark,
  type GuardianReason,
} from "@/lib/consents";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { PrintWatermark, SignatureLines } from "@/components/consent-print";
import { RecordPrint } from "@/components/print-recorder";
import { procedureConsentById } from "@/app/(app)/consents/_lib/queries";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the consent and its number, never the patient's name. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return procedureConsentTitle((await params).id);
}

/**
 * The Procedure Consent form, for one surgery (OD-11), to be signed in ink
 * (OD-3) and kept by medical records: the procedure, the doctor's explanation
 * (purpose, benefits, risks, alternatives, questions and answers) as written,
 * the patient's acknowledgement with its version, lines for the patient or
 * guardian, the witness and an interpreter, the doctor's signature block
 * (consultant name and registration number), and the staff attestation. Any
 * state but a valid accepted (or used) consent prints with its state across
 * the sheet: PENDING, DECLINED, REVOKED, SUPERSEDED, EXPIRED, SURGERY
 * CANCELLED, or PROCEDURE CHANGED.
 *
 * Printed by PROCEDURE_CONSENT_PRINT_ROLES only (canAccess). Opening this page
 * writes nothing; the Print button logs the print (OD-13). An id with no
 * consent is "not found".
 */
export default async function ProcedureConsentPrint({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const c = await procedureConsentById(id);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();

  const watermark = procedurePrintWatermark(c.shown, c.changed);
  const signer = c.signerName ? `${c.signerName}${c.signerType ? ` (${SIGNER_LABEL[c.signerType]})` : ""}` : null;
  const guardian = c.guardianRelationship
    ? `${c.guardianRelationship}${c.guardianReason ? `, ${GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason}` : ""}`
    : null;

  return (
    <PrintLayout
      docTitle="PROCEDURE CONSENT"
      meta={[
        { label: "Consent No.", value: procedureConsentNo(c.id) },
        { label: "Version", value: c.consentVersion },
        { label: "Status", value: PROCEDURE_STATUS_LABEL[c.shown] },
      ]}
      footerNote="Signed in ink. The signed original is kept by Medical Records."
    >
      <RecordPrint action={recordConsentPrinted} fields={{ kind: "procedure", consentId: String(c.id) }} />
      <div className="relative">
        {watermark && <PrintWatermark text={watermark} />}

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Patient Name", value: p.name },
            { label: "UHID", value: <span className="tnum">{p.uhid}</span> },
            { label: "Age / Sex (as registered)", value: ageSex(p.age, p.sex) },
            { label: "Form written", value: fmtDateTime(c.createdAt) },
          ]}
        />

        <section className="avoid-break mt-[12px]" data-print-procedure>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Procedure</h3>
          <p className="mt-[4px] text-[13px] font-semibold text-ink">{c.procedureName}</p>
          <p className="text-[11px] text-ink-2">
            Surgery #{c.surgery.id}
            {c.surgery.surgeonName ? `, surgeon ${c.surgery.surgeonName}` : ""}. This consent covers this procedure only.
          </p>
        </section>

        <section className="mt-[12px]" data-print-explanation>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">The doctor&rsquo;s explanation</h3>
          <dl className="mt-[6px] flex flex-col gap-[8px]">
            {PROCEDURE_TEXT_FIELDS.map((f) => (
              <div key={f.key} className="avoid-break">
                <dt className="text-[11px] font-semibold text-ink">{f.label}</dt>
                <dd className="whitespace-pre-line text-[12px] leading-relaxed text-ink">{c[f.key]}</dd>
              </div>
            ))}
            <div className="avoid-break">
              <dt className="text-[11px] font-semibold text-ink">The patient&rsquo;s questions, and the answers given</dt>
              <dd className="whitespace-pre-line text-[12px] leading-relaxed text-ink">
                {c.patientQuestions || c.answersGiven ? `${c.patientQuestions ?? ""}${c.answersGiven ? `\n${c.answersGiven}` : ""}` : "None recorded."}
              </dd>
            </div>
          </dl>
        </section>

        <section className="avoid-break mt-[12px]" data-print-wording>
          <h3 className="doc-section-title text-[11px] font-bold uppercase tracking-[0.08em]">Acknowledgement</h3>
          <div className="mt-[6px] whitespace-pre-line text-[12px] leading-relaxed text-ink">{c.consentText}</div>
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
              { caption: "Interpreter, if one was used", recorded: c.interpreterName },
            ]}
          />
        </section>

        {c.doctorConsultant && (
          <SignatureBlock
            consultant={c.doctorConsultant}
            caption="Doctor who explained the procedure"
            signedBy={c.doctorSignedAt ? `Signed by ${c.doctorName ?? c.doctorConsultant.name} on ${fmtDateTime(c.doctorSignedAt)}` : undefined}
          />
        )}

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
            {c.validUntil && c.shown !== "used" && c.shown !== "used_changed" && <p>Valid until {fmtDate(c.validUntil)} for this surgery, unless revoked.</p>}
            {c.shown === "used" && <p>Used for the surgery on {fmtDate(c.surgery.scheduledAt ?? c.surgery.statusAt)}.</p>}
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
