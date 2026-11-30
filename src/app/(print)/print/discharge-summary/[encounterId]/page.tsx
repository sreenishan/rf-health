import { desc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  labResult,
  labSample,
  patient,
  ward, first } from "@/lib/db";
import { AllergyPrintLine } from "@/components/allergy-status";
import { allergySummaryOf } from "@/lib/patient-allergies";
import { bedDays } from "@/lib/money";
import { documentSignedByText, signerOf, signersById } from "@/lib/signers";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DISCHARGE_TEMPLATE, DISCHARGE_TEMPLATE_KEY, ipNo } from "@/app/(app)/doctor/_lib/notes";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { DocBlock } from "@/app/(app)/doctor/_lib/doc-block";
import { encounterInvestigations } from "@/app/(app)/doctor/_lib/investigations";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { dischargeSummaryTitle } from "@/lib/document-titles";
import { DISCHARGE_TYPE_LABEL, SUMMARY_TEXT_FIELDS, dischargeTypeLabel, frequencyLabel } from "@/lib/discharge";
import { recordFirstPrint, summaryOfAdmission } from "@/lib/discharge-data";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the summary and its IP number (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ encounterId: string }> }) {
  return dischargeSummaryTitle((await params).encounterId);
}

/**
 * The printed discharge summary. Since hospital feedback step 3 (0023) a
 * stay's summary is a `discharge_summary` row: it prints once signed, and the
 * first opening of this page by a role that prints it (CLINICAL_PRINT_ROLES,
 * the only roles the page opens for) records who and when and moves it to
 * printed, once. A draft does not print. A stay discharged before 0023 prints
 * its signed clinical note exactly as before.
 */
export default async function DischargeSummaryDocument({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId } = await params;
  const id = parseId(encounterId);
  if (!id) notFound();

  const row = await db
      .select()
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, id)).then(first);
  if (!row) notFound();

  const enc = row.encounter;
  const pt = row.patient;
  // The treating consultant now, deliberately (not as of an earlier time, see
  // `consultantAsOf`): the summary is issued at discharge, and a discharged
  // stay's consultant can no longer change, so this is the consultant who
  // discharged the patient after any change during the stay (GAP-005).
  const doc = row.consultant;

  const adm = await db
      .select()
      .from(admission)
      .where(eq(admission.encounterId, id))
      .orderBy(desc(admission.admittedAt)).then(first);
  if (!adm) notFound();

  const place = await db
      .select({ bedNumber: bed.bedNumber, wardName: ward.name })
      .from(bedOccupancy)
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(eq(bedOccupancy.admissionId, adm.id))
      .orderBy(desc(bedOccupancy.fromTs), desc(bedOccupancy.id)).then(first);

  // The structured summary (0023); a stay discharged before it has none and reads its note.
  const record = await summaryOfAdmission(adm.id);
  const draftOnly = record?.summary.status === "draft";
  if (record && record.summary.status === "signed") await recordFirstPrint(record.summary.id, user);
  const structured = record && !draftOnly ? record.summary : null;
  const structuredSignedBy = structured?.signedAt
    ? documentSignedByText(
        "Discharge summary",
        signerOf(await signersById([structured.signedBy]), structured.signedBy),
        structured.signedAt
      )
    : undefined;

  const summaries = record
    ? []
    : (await db
        .select()
        .from(clinicalNote)
        .where(eq(clinicalNote.encounterId, id))
        .orderBy(desc(clinicalNote.createdAt), desc(clinicalNote.id)))
      .filter((n) => n.templateKey === DISCHARGE_TEMPLATE_KEY);
  const summary = summaries[0];
  // The sections as the summary was signed (0019); a summary from before reads in the current template.
  const summaryFields = (summary ? noteTemplateOf(summary, await storedTemplates([summary]), DISCHARGE_TEMPLATE) : DISCHARGE_TEMPLATE)
    .sections.flatMap((s) => s.fields);
  // Who signed the summary: the login on the note. The consultant of record
  // keeps the signature block as "Consultant".
  const signedBy = summary
    ? documentSignedByText(
        "Discharge summary",
        signerOf(await signersById([summary.authoredBy]), summary.authoredBy),
        summary.createdAt
      )
    : undefined;

  // Laboratory tests and imaging studies, each study once.
  const labs = await encounterInvestigations(id);
  // Where each one got to, so an order that was never done is not printed as
  // carried out: lab by sample and released result, imaging by its stage.
  const labIds = labs.filter((l) => l.kind === "lab").map((l) => Number(l.key.slice(4)));
  const [collected, results] = labIds.length
    ? await Promise.all([
        db.selectDistinct({ id: labSample.labOrderId }).from(labSample).where(inArray(labSample.labOrderId, labIds)),
        db
            .select({ id: labResult.labOrderId, validatedAt: labResult.validatedAt })
            .from(labResult)
            .where(inArray(labResult.labOrderId, labIds)),
      ])
    : [[], []];
  const collectedIds = new Set(collected.map((r) => r.id));
  const releasedIds = new Set(results.filter((r) => r.validatedAt).map((r) => r.id));
  // A result amended after release, or a report with an addendum (GAP-008),
  // says so: the printed report is the one to read.
  const statusOf = (l: (typeof labs)[number]): string => {
    if (l.kind === "imaging") {
      if (l.stage === "reported") return l.addenda.length > 0 ? "Reported, with addendum" : "Reported";
      return l.stage === "performed" ? "Performed, report pending" : "NOT DONE (ordered only)";
    }
    const lid = Number(l.key.slice(4));
    if (releasedIds.has(lid)) return l.amendedAt ? "Result released, amended" : "Result released";
    return collectedIds.has(lid) ? "Result pending" : "NOT DONE (sample not collected)";
  };

  const dischargedAt = adm.dischargedAt ?? new Date();
  const stay = bedDays(adm.admittedAt, dischargedAt);
  const allergies = pt.allergies?.trim();
  // The allergy list merged with the registration text (consents plan B6), each with its verification words.
  const allergySummary = await allergySummaryOf(pt);
  const payload = summary?.payload ?? {};

  return (
    <PrintLayout
      docTitle="DISCHARGE SUMMARY"
      meta={[
        { label: "IP No", value: ipNo(adm.id, adm.admittedAt) },
        { label: "UHID", value: pt.uhid },
        { label: "Date", value: fmtDate(dischargedAt) },
      ]}
      footerNote="Please carry this summary on every follow-up visit."
    >
      <DocFieldRow
        cols={4}
        fields={[
          { label: "Patient Name", value: pt.name },
          { label: "Age / Sex", value: ageSex(pt.age, pt.sex) },
          { label: "UHID", value: <span className="tnum">{pt.uhid}</span> },
          { label: "Consultant", value: doc.name },
        ]}
      />
      <div className="mt-2.5">
        <DocFieldRow
          cols={4}
          fields={[
            { label: "Department", value: enc.department },
            {
              label: "Ward / Bed",
              value: place ? `${place.wardName} · ${place.bedNumber}` : "–",
            },
            { label: "Date of Admission", value: fmtDateTime(adm.admittedAt) },
            {
              label: "Date of Discharge",
              value: adm.dischargedAt ? fmtDateTime(adm.dischargedAt) : "–",
            },
          ]}
        />
      </div>
      <div className="mt-2.5">
        <DocFieldRow
          cols={4}
          fields={[
            { label: "Admission Type", value: adm.admissionType },
            {
              label: "Discharge Type",
              value: structured?.dischargeType
                ? DISCHARGE_TYPE_LABEL[structured.dischargeType]
                : dischargeTypeLabel(adm.dischargeType) ?? "–",
            },
            { label: "Length of Stay", value: `${stay} day${stay === 1 ? "" : "s"}` },
            { label: "Blood Group", value: pt.bloodGroup ?? "Not recorded" },
          ]}
        />
      </div>

      {/* Red only when the text names an allergy (the shared rule in
          @/lib/allergy); "Nil known" and "Not recorded" print plainly. */}
      <AllergyPrintLine allergies={allergies} summary={allergySummary} />

      {/* ── A death: when, and both causes (0023) ─────────────────────────── */}
      {structured?.dischargeType === "death" && (
        <DocBlock title="Death">
          {`Date and time of death: ${fmtDateTime(structured.deathAt)}\nImmediate cause: ${structured.deathImmediateCause ?? "–"}\nUnderlying cause: ${structured.deathUnderlyingCause ?? "–"}`}
        </DocBlock>
      )}

      {/* ── The structured summary (0023), in its own order ───────────────── */}
      {structured &&
        SUMMARY_TEXT_FIELDS.filter((f) => structured[f.key]).map((f) => (
          <DocBlock key={f.key} title={f.label} whole={(structured[f.key] ?? "").length < 480}>
            {structured[f.key]}
          </DocBlock>
        ))}

      {structured && record && record.medications.length > 0 && (
        <section className="avoid-break mt-4">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Discharge Medication
          </h3>
          <Table>
            <THead>
              <TR>
                <TH className="w-[34px]">Sl.</TH>
                <TH>Drug</TH>
                <TH>Dose</TH>
                <TH>Frequency</TH>
                <TH>Duration</TH>
                <TH>Route / Notes</TH>
              </TR>
            </THead>
            <TBody>
              {record.medications.map((m, i) => (
                <TR key={m.id}>
                  <TD className="tnum text-ink-3">{i + 1}</TD>
                  <TD>{m.drugName}</TD>
                  <TD>{m.dose}</TD>
                  <TD>{frequencyLabel(m.frequency)}</TD>
                  <TD>{m.duration}</TD>
                  <TD>{m.notes ?? ""}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </section>
      )}

      {structured && (structured.followUpDate || record?.followUpConsultantName) && (
        <DocBlock title="Follow-up">
          {[
            structured.followUpDate ? `On ${fmtDate(new Date(`${structured.followUpDate}T00:00:00`))}` : null,
            record?.followUpConsultantName ? `with ${record.followUpConsultantName}` : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </DocBlock>
      )}

      {/* ── The six sections captured at discharge (a summary from before 0023) ── */}
      {!record &&
        summaryFields.filter((f) => payload[f.key]).map((f) => (
          <DocBlock key={f.key} title={f.label} whole={payload[f.key].length < 480}>
            {payload[f.key]}
          </DocBlock>
        ))}

      {labs.length > 0 && (
        <section className="avoid-break mt-4">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Investigations Ordered
          </h3>
          <Table>
            <THead>
              <TR>
                <TH className="w-[34px]">Sl.</TH>
                <TH>Investigation</TH>
                <TH className="w-[132px]">Ordered On</TH>
                <TH className="w-[170px]">Status</TH>
              </TR>
            </THead>
            <TBody>
              {labs.map((l, i) => (
                <TR key={l.key}>
                  <TD className="tnum text-ink-3">{i + 1}</TD>
                  <TD>{l.name}</TD>
                  <TD className="tnum whitespace-nowrap">{fmtDateTime(l.orderedAt)}</TD>
                  <TD>{statusOf(l)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </section>
      )}

      {structured && record && record.addenda.length > 0 && (
        <section className="mt-4">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Addenda
          </h3>
          {record.addenda.map((a) => (
            <div key={a.id} className="avoid-break mt-1.5 text-[11px] leading-relaxed text-ink">
              <p className="font-semibold">
                {a.reason} · {a.authorName ?? "Signer not recorded"} · {fmtDateTime(a.createdAt)}
              </p>
              <p className="whitespace-pre-wrap break-words">{a.text}</p>
            </div>
          ))}
        </section>
      )}

      {draftOnly && (
        <p className="mt-4 text-[11px] italic text-ink-2">
          The discharge summary for this admission is a draft. It prints once a doctor signs it.
        </p>
      )}
      {!record && !summary && (
        <p className="mt-4 text-[11px] italic text-ink-2">
          Discharge summary not yet completed for this admission.
        </p>
      )}

      <SignatureBlock consultant={doc} signedBy={record ? structuredSignedBy : signedBy} />
    </PrintLayout>
  );
}
