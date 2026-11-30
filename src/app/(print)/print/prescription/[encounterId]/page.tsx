import { asc, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import {
  db,
  admission,
  clinicalNote,
  consultant,
  encounter,
  patient,
  drug,
  prescription,
  vitals, first, type Consultant, type Prescription } from "@/lib/db";
import { AllergyPrintLine } from "@/components/allergy-status";
import { allergySummaryOf } from "@/lib/patient-allergies";
import { encounterNoteTemplate } from "@/lib/specialties";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { specialtiesOf } from "@/lib/consultant-specialties";
import { documentSignedByText, recorderNames, signerOf, signersById } from "@/lib/signers";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { unitNoun } from "@/lib/drug-identity";
import { ageSex, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { findNoteDiagnosis, findNoteField, noteMode, opNo } from "@/app/(app)/doctor/_lib/notes";
import { DocBlock } from "@/app/(app)/doctor/_lib/doc-block";
import { encounterInvestigations } from "@/app/(app)/doctor/_lib/investigations";
import { latestByEncounter, vitalsParts } from "@/app/(app)/doctor/_lib/vitals";
import { requirePageAccess } from "@/lib/auth";
import { consultantsOfRecord } from "@/lib/stay-movements";
import { parseId } from "@/lib/ids";
import { awaitingConfirmation } from "@/lib/ward-notes";
import { prescriptionTitle } from "@/lib/document-titles";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the prescription and its OP number (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ encounterId: string }> }) {
  return prescriptionTitle((await params).encounterId);
}

export default async function PrescriptionDocument({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  await requirePageAccess();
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

  // A round note a nurse entered is not quoted as the doctor's until a doctor confirms it (L1).
  const notes = (await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, id))
      .orderBy(asc(clinicalNote.createdAt))).filter((n) => !awaitingConfirmation(n));
  // The template the visit's notes were written in.
  const visitTemplate = await encounterNoteTemplate(enc, notes);
  // Each note reads in the definition it was signed in (0019), else version 1
  // of its template (a note from before 0019); its mode is judged against that.
  const stored = await storedTemplates(notes);
  const note =
    notes.find(
      (n) => n.templateKey === visitTemplate.key && noteMode(noteTemplateOf(n, stored, visitTemplate), n.payload) === "consult"
    ) ?? notes.find((n) => n.templateKey === visitTemplate.key);
  const template = note ? noteTemplateOf(note, stored, visitTemplate) : visitTemplate;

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

  // An admission keeps its OPD encounter, so drugs prescribed on the ward are on
  // it too. They print in their own section with the date each was prescribed,
  // never as medicines advised at the consultation.
  const adm = await db
      .select({ admittedAt: admission.admittedAt })
      .from(admission)
      .where(eq(admission.encounterId, id))
      .orderBy(desc(admission.admittedAt)).then(first);
  const inStay = (r: Prescription) => !!adm && r.orderedAt >= adm.admittedAt;
  // Each medicine's dispensing unit, from the drug-master item the prescriber
  // chose. A line written as free text states no unit, and a stock item the
  // pharmacy chose for it later does not supply one.
  const stockIds = [...new Set(rxs.map((r) => r.drugId).filter((x): x is number => x != null))];
  const forms = new Map(
    stockIds.length
      ? (await db.select({ id: drug.id, form: drug.form }).from(drug).where(inArray(drug.id, stockIds))).map((d) => [
          d.id,
          d.form,
        ])
      : []
  );
  const unitOf = (r: Prescription): string => {
    const form = r.drugId != null ? forms.get(r.drugId) : undefined;
    return form ? unitNoun(form, r.quantity) : "";
  };
  const advisedRxs = rxs.filter((r) => !inStay(r));
  const stayRxs = rxs.filter(inStay);

  // Laboratory tests and imaging studies, each study once, in the order written: a numbered list of what
  // was advised on this visit, read as the prescription is (the chart lists them newest first).
  const labs = (await encounterInvestigations(id)).sort(
    (a, b) => a.orderedAt.getTime() - b.orderedAt.getTime() || a.key.localeCompare(b.key)
  );

  const latestVitals = latestByEncounter(
    (await db.select().from(vitals).where(eq(vitals.encounterId, id)))
  ).get(id);
  const vitalsRecorder = recorderName(await recorderNames([latestVitals?.recordedBy]), latestVitals?.recordedBy);

  const allergies = pt.allergies?.trim();
  // The allergy list merged with the registration text (consents plan B6), each with its verification words.
  const allergySummary = await allergySummaryOf(pt);
  // The document's date is the note it quotes (else the visit), not the date of
  // any one medicine; each medicine carries its own.
  const issuedAt = note?.createdAt ?? enc.startedAt;
  // The consultant of record when this was issued, not whoever treats the
  // patient now: a later change of consultant on the stay (GAP-005) never moves
  // its signature or registration number. Each medicine during the stay is
  // under the consultant treating when it was prescribed, grouped in turn.
  const consultantAt = await consultantsOfRecord([enc]);
  const doc = consultantAt(enc, issuedAt) ?? row.consultant;
  const docPractises = doc.department !== enc.department && (await specialtiesOf(doc)).includes(enc.department);
  const stayGroups: { consultant: Consultant; first: number; rxs: Prescription[] }[] = [];
  for (const r of stayRxs) {
    const c = consultantAt(enc, r.orderedAt) ?? row.consultant;
    const last = stayGroups.at(-1);
    if (last?.consultant.id === c.id) last.rxs.push(r);
    else stayGroups.push({ consultant: c, first: last ? last.first + last.rxs.length : 1, rxs: [r] });
  }
  const issuedWhat = !note
    ? "Visit"
    : noteMode(template, note.payload) === "round"
      ? "Ward Round"
      : "Consultation";

  return (
    <PrintLayout
      docTitle="PRESCRIPTION"
      meta={[
        { label: "OP No", value: opNo(enc.id, enc.startedAt) },
        { label: `${issuedWhat} Date`, value: fmtDate(issuedAt) },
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
          { label: issuedWhat, value: fmtDateTime(issuedAt) },
        ]}
      />

      {/* Red only when the text names an allergy (the shared rule in
          @/lib/allergy); "Nil known" and "Not recorded" print plainly. */}
      <AllergyPrintLine allergies={allergies} summary={allergySummary} />

      {latestVitals && (
        <p className="avoid-break mt-2.5 text-[10px] text-ink-2">
          <span className="uppercase tracking-wide text-ink-3">Vitals at visit: </span>
          {vitalsParts(latestVitals)
            .map((p) => `${p.label} ${p.value}`)
            .join("  ·  ")}
          <span className="text-ink-3">{`  ·  ${recordedByText(vitalsRecorder)}`}</span>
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
            Medicines on this visit, issued under the consultant of record, each with the date and
            time it was prescribed. The prescribing doctor is not recorded for each medicine.
          </p>
        )}
        {advisedRxs.length > 0 ? (
          <RxTable rxs={advisedRxs} unitOf={unitOf} />
        ) : (
          <p className="pt-1 text-[11px] italic text-ink-2">
            No medication advised at this visit.
          </p>
        )}
      </section>

      {adm && stayRxs.length > 0 && (
        <section className="mt-4">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Medication During the Inpatient Stay
          </h3>
          <p className="mb-1 text-[9.5px] leading-snug text-ink-3">
            Prescribed on the ward after admission on {fmtDateTime(adm.admittedAt)}, each under the
            consultant of record when it was prescribed. Medicines to continue at home are on the
            discharge summary.
          </p>
          {stayGroups.map((g) => (
            <div key={g.first} data-stay-consultant={g.consultant.name} className="mt-1.5 first-of-type:mt-0">
              <p className="mb-0.5 text-[10px] text-ink-2">
                <span className="uppercase tracking-wide text-ink-3">Consultant of record: </span>
                {g.consultant.name}
              </p>
              <RxTable rxs={g.rxs} unitOf={unitOf} first={g.first} />
            </div>
          ))}
        </section>
      )}

      {labs.length > 0 && (
        <DocBlock title="Investigations on this Visit">
          {labs.some((l) => l.kind === "imaging") && (
            <p className="mb-0.5 text-[9.5px] leading-snug text-ink-3">
              Includes any study the Radiology desk registered on this visit. Who ordered each is not
              recorded.
            </p>
          )}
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

      {/* A consultant who practises several specialties (0020) signs under the visit's one. */}
      <SignatureBlock
        consultant={docPractises ? { ...doc, department: enc.department } : doc}
        signedBy={noteSignedBy}
      />
    </PrintLayout>
  );
}

/** Medicines as a table, each with the date and time it was prescribed, numbered from `first`. */
function RxTable({
  rxs,
  unitOf,
  first = 1,
}: {
  rxs: Prescription[];
  unitOf: (r: Prescription) => string;
  first?: number;
}) {
  return (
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
          <TH className="w-[82px]">Prescribed</TH>
        </TR>
      </THead>
      <TBody>
        {rxs.map((r, i) => (
          <TR key={r.id}>
            <TD className="tnum text-ink-3">{first + i}</TD>
            <TD className="font-medium">{r.drugName}</TD>
            <TD className="whitespace-nowrap">{r.dose}</TD>
            <TD className="tnum">{r.frequency}</TD>
            <TD>{r.duration}</TD>
            <TD numeric>
              {r.quantity}
              {unitOf(r) && <span className="block text-[9px] text-ink-3">{unitOf(r)}</span>}
            </TD>
            <TD className="tnum whitespace-nowrap">
              {fmtDate(r.orderedAt)}
              <span className="block text-ink-3">{fmtTime(r.orderedAt)}</span>
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
