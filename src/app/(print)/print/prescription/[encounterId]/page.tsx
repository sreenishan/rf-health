import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import {
  db,
  clinicalNote,
  consultant,
  encounter,
  patient,
  prescription,
  vitals, first } from "@/lib/db";
import { encounterNoteTemplate } from "@/lib/specialties";
import { documentSignedByText, signerOf, signersById } from "@/lib/signers";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { findNoteDiagnosis, findNoteField, noteMode, opNo } from "@/app/(app)/doctor/_lib/notes";
import { DocBlock } from "@/app/(app)/doctor/_lib/doc-block";
import { encounterInvestigations } from "@/app/(app)/doctor/_lib/investigations";
import { latestByEncounter, vitalsParts } from "@/app/(app)/doctor/_lib/vitals";
import { requireSignedIn } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function PrescriptionDocument({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  await requireSignedIn();
  const { encounterId } = await params;
  const id = Number(encounterId);

  const row = await db
      .select()
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, id)).then(first);
  if (!row) notFound();

  const enc = row.encounter;
  const pt = row.patient;
  const doc = row.consultant;

  const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, id))
      .orderBy(asc(clinicalNote.createdAt));
  // The template the visit's notes were written in.
  const template = await encounterNoteTemplate(enc, notes);
  const note =
    notes.find((n) => n.templateKey === template.key && noteMode(template, n.payload) === "consult") ??
    notes.find((n) => n.templateKey === template.key);

  const diagnosis = note
    ? findNoteDiagnosis(template, note.payload, noteMode(template, note.payload))
    : null;
  const advice = note
    ? findNoteField(template, note.payload, noteMode(template, note.payload), /plan|advice/)
    : null;

  // The note this document quotes (diagnosis, advice) was signed by the login
  // on it. The medicines record no prescriber, so the document names none for
  // them beyond the consultant of record.
  const noteSignedBy = note
    ? documentSignedByText(
        noteMode(template, note.payload) === "round" ? "Ward round note" : "Consultation note",
        signerOf(await signersById([note.authoredBy]), note.authoredBy),
        note.createdAt
      )
    : undefined;

  const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, id))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id));

  // Laboratory tests and imaging studies, each study once.
  const labs = await encounterInvestigations(id);

  const latestVitals = latestByEncounter(
    (await db.select().from(vitals).where(eq(vitals.encounterId, id)))
  ).get(id);

  const allergies = pt.allergies?.trim();
  const issuedAt = note?.createdAt ?? enc.startedAt;

  return (
    <PrintLayout
      docTitle="PRESCRIPTION"
      meta={[
        { label: "OP No", value: opNo(enc.id, enc.startedAt) },
        { label: "Date", value: fmtDate(issuedAt) },
        { label: "UHID", value: pt.uhid },
      ]}
      footerNote="Please carry this prescription on your review visit."
    >
      <DocFieldRow
        cols={3}
        fields={[
          { label: "Patient Name", value: pt.name },
          { label: "Age / Sex", value: ageSex(pt.age, pt.sex) },
          { label: "UHID", value: <span className="tnum">{pt.uhid}</span> },
          { label: "Consultant", value: doc.name },
          { label: "Department", value: enc.department },
          { label: "Date & Time", value: fmtDateTime(issuedAt) },
        ]}
      />

      {allergies && (
        <p className="avoid-break mt-2.5 border border-critical-border bg-critical-soft px-2 py-1 text-[11px] font-semibold text-critical">
          KNOWN ALLERGIES: {allergies}
        </p>
      )}

      {latestVitals && (
        <p className="avoid-break mt-2.5 text-[10px] text-ink-2">
          <span className="uppercase tracking-wide text-ink-3">Vitals at visit: </span>
          {vitalsParts(latestVitals)
            .map((p) => `${p.label} ${p.value}`)
            .join("  ·  ")}
        </p>
      )}

      {diagnosis && (
        <DocBlock title={diagnosis.label} whole={diagnosis.value.length < 480}>
          {diagnosis.value}
        </DocBlock>
      )}

      {/* ── Rx ──────────────────────────────────────────────────────────── */}
      <section className="mt-4">
        <div className="mb-1 flex items-baseline gap-2 border-b border-line pb-0.5">
          <span className="text-[17px] font-bold leading-none text-ink">℞</span>
          <h3 className="doc-section-title text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Medication Advised
          </h3>
        </div>

        {rxs.length > 0 && (
          <p className="mb-1 text-[9.5px] leading-snug text-ink-3">
            Medicines on this visit, issued under the consultant of record. The prescribing
            doctor is not recorded for each medicine.
          </p>
        )}
        {rxs.length > 0 ? (
          <Table>
            <THead>
              <TR>
                <TH className="w-[34px]">Sl.</TH>
                <TH>Drug</TH>
                <TH className="w-[84px]">Dose</TH>
                <TH className="w-[76px]">Frequency</TH>
                <TH className="w-[74px]">Duration</TH>
                <TH className="w-[48px]" numeric>
                  Qty
                </TH>
              </TR>
            </THead>
            <TBody>
              {rxs.map((r, i) => (
                <TR key={r.id}>
                  <TD className="tnum text-ink-3">{i + 1}</TD>
                  <TD className="font-medium">{r.drugName}</TD>
                  <TD className="whitespace-nowrap">{r.dose}</TD>
                  <TD className="tnum">{r.frequency}</TD>
                  <TD>{r.duration}</TD>
                  <TD numeric>{r.quantity}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <p className="pt-1 text-[11px] italic text-ink-2">
            No medication advised at this visit.
          </p>
        )}
      </section>

      {labs.length > 0 && (
        <DocBlock title="Investigations Advised">
          <ol className="list-inside list-decimal">
            {labs.map((l) => (
              <li key={l.key}>{l.name}</li>
            ))}
          </ol>
        </DocBlock>
      )}

      {advice && (
        <DocBlock title={advice.label} whole={advice.value.length < 480}>
          {advice.value}
        </DocBlock>
      )}

      <SignatureBlock consultant={doc} signedBy={noteSignedBy} />
    </PrintLayout>
  );
}
