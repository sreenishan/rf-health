import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { notFound } from "next/navigation";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  encounterDiagnosis,
  icdCode,
  labResult,
  patient,
  prescription,
  surgery,
  vitals,
  ward,
  first,
} from "@/lib/db";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { dayOfStay } from "@/lib/money";
import { templateSections, DISCHARGE_TEMPLATE_KEY } from "@/lib/templates";
import { encounterNoteTemplate } from "@/lib/specialties";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { signedByText, signerOf, signersById } from "@/lib/signers";
import { ipdSummaryTitle } from "@/lib/document-titles";
import { dischargeTypeLabel, frequencyLabel } from "@/lib/discharge";
import { AllergyPrintLine } from "@/components/allergy-status";
import { allergySummaryOf } from "@/lib/patient-allergies";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DocBlock } from "@/app/(app)/doctor/_lib/doc-block";
import { findNoteDiagnosis, findNoteField, ipNo, noteMode } from "@/app/(app)/doctor/_lib/notes";
import { encounterInvestigations } from "@/app/(app)/doctor/_lib/investigations";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the summary and its IP number, never the patient's name (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ admissionId: string }> }) {
  return ipdSummaryTitle((await params).admissionId);
}

const SECTION_TITLE =
  "doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2";

/** A reading as a number (a temperature, a pulse), or null when it is not one. */
const reading = (v: string | null | undefined): number | null => {
  const n = Number(String(v ?? "").trim());
  return v != null && String(v).trim() !== "" && Number.isFinite(n) ? n : null;
};

function range(values: (number | null)[]): string {
  const xs = values.filter((x): x is number => x !== null);
  if (xs.length === 0) return "–";
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  return lo === hi ? String(lo) : `${lo} – ${hi}`;
}

/**
 * The inpatient (IPD) summary (hospital feedback step 3, owner decision of 17
 * Nov 2026): a LIVE print assembled from the stay's chart when it is opened.
 * Nothing is stored or signed. Presenting complaint and diagnoses (with the
 * ICD-10 codes medical records has given, if any), the course in hospital
 * (the signed ward round notes, oldest first), procedures and surgery, the
 * investigations with RELEASED lab values and SIGNED imaging impressions only
 * (an unreleased value never prints), the medicines prescribed, the vitals
 * trend (latest and range) and the condition now. Printed for
 * CLINICAL_PRINT_ROLES (canAccess; the page starts with requirePageAccess).
 */
export default async function IpdSummaryDocument({ params }: { params: Promise<{ admissionId: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).admissionId);
  if (!id) notFound();

  const row = await db
    .select()
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(eq(admission.id, id))
    .then(first);
  if (!row) notFound();
  const adm = row.admission;
  const enc = row.encounter;
  const pt = row.patient;
  const now = new Date();

  const place = await db
    .select({ bedNumber: bed.bedNumber, wardName: ward.name })
    .from(bedOccupancy)
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .where(eq(bedOccupancy.admissionId, id))
    .orderBy(desc(bedOccupancy.fromTs), desc(bedOccupancy.id))
    .then(first);

  // The stay's signed notes (a nurse's round note awaiting a doctor's confirmation is not yet the record).
  const notes = (
    await db
      .select()
      .from(clinicalNote)
      .where(and(eq(clinicalNote.encounterId, enc.id), ne(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY)))
      .orderBy(asc(clinicalNote.createdAt), asc(clinicalNote.id))
  ).filter((n) => n.signed);
  const awaiting = (
    await db
      .select({ id: clinicalNote.id })
      .from(clinicalNote)
      .where(and(eq(clinicalNote.encounterId, enc.id), eq(clinicalNote.signed, false)))
  ).length;
  const template = await encounterNoteTemplate(enc, notes);
  const stored = await storedTemplates(notes);
  const signers = await signersById(notes.map((n) => n.authoredBy));
  const withMode = notes.map((n) => {
    const t = noteTemplateOf(n, stored, template);
    return { note: n, template: t, mode: noteMode(t, n.payload) };
  });
  const consult = withMode.find((n) => n.mode === "consult");
  const rounds = withMode.filter((n) => n.mode === "round");
  const latestRound = rounds[rounds.length - 1];

  const complaint = consult
    ? findNoteField(consult.template, consult.note.payload, "consult", /complaint/)
    : null;
  const workingDx = consult ? findNoteDiagnosis(consult.template, consult.note.payload, "consult") : null;
  const latestRoundDx = latestRound ? findNoteDiagnosis(latestRound.template, latestRound.note.payload, "round") : null;
  const conditionNow = latestRound
    ? findNoteField(latestRound.template, latestRound.note.payload, "round", /condition/)
    : null;

  const codes = await db
    .select({ code: icdCode.code, title: icdCode.title, type: encounterDiagnosis.diagnosisType })
    .from(encounterDiagnosis)
    .innerJoin(icdCode, eq(icdCode.id, encounterDiagnosis.icdCodeId))
    .where(eq(encounterDiagnosis.encounterId, enc.id))
    .orderBy(asc(encounterDiagnosis.id));

  const procedures = await db
    .select({
      name: surgery.procedureName,
      status: surgery.status,
      scheduledAt: surgery.scheduledAt,
      surgeon: consultant.name,
    })
    .from(surgery)
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId))
    .where(and(eq(surgery.encounterId, enc.id), ne(surgery.status, "cancelled")))
    // Newest first (owner, 30 Nov 2026). The Course in Hospital above stays oldest first: it is read as the stay's story.
    .orderBy(desc(surgery.createdAt), desc(surgery.id));

  // Investigations: released lab values only (validated), signed imaging impressions only.
  const investigations = await encounterInvestigations(enc.id);
  const labIds = investigations.filter((i) => i.kind === "lab").map((i) => Number(i.key.slice(4)));
  const released = labIds.length
    ? await db
        .select()
        .from(labResult)
        .where(and(inArray(labResult.labOrderId, labIds), isNotNull(labResult.validatedAt)))
        .orderBy(asc(labResult.id))
    : [];
  const releasedByOrder = new Map<number, typeof released>();
  for (const r of released) releasedByOrder.set(r.labOrderId, [...(releasedByOrder.get(r.labOrderId) ?? []), r]);

  const rxs = await db
    .select()
    .from(prescription)
    .where(eq(prescription.encounterId, enc.id))
    .orderBy(asc(prescription.orderedAt), asc(prescription.id));

  const vitalRows = await db
    .select()
    .from(vitals)
    .where(eq(vitals.encounterId, enc.id))
    .orderBy(asc(vitals.recordedAt));
  const latestVitals = vitalRows[vitalRows.length - 1];
  const bp = vitalRows.map((v) => /^(\d+)\s*\/\s*(\d+)$/.exec(String(v.bp ?? "").trim())).filter(Boolean) as RegExpExecArray[];

  const allergySummary = await allergySummaryOf(pt);
  const stay = dayOfStay(adm.admittedAt, adm.dischargedAt ?? now);

  return (
    <PrintLayout
      docTitle="INPATIENT SUMMARY"
      meta={[
        { label: "IP No", value: ipNo(adm.id, adm.admittedAt) },
        { label: "UHID", value: pt.uhid },
        { label: "As of", value: fmtDateTime(now) },
      ]}
      footerNote="A live summary assembled from the chart when printed. It is not a signed document."
    >
      <DocFieldRow
        cols={4}
        fields={[
          { label: "Patient Name", value: pt.name },
          { label: "Age / Sex", value: ageSex(pt.age, pt.sex) },
          { label: "UHID", value: <span className="tnum">{pt.uhid}</span> },
          { label: "Consultant", value: row.consultant.name },
        ]}
      />
      <div className="mt-2.5">
        <DocFieldRow
          cols={4}
          fields={[
            { label: "Department", value: enc.department },
            { label: "Ward / Bed", value: place ? `${place.wardName} · ${place.bedNumber}` : "–" },
            { label: "Date of Admission", value: fmtDateTime(adm.admittedAt) },
            {
              label: adm.dischargedAt ? "Discharged" : "Day of Stay",
              value: adm.dischargedAt
                ? `${fmtDateTime(adm.dischargedAt)}${adm.dischargeType ? ` · ${dischargeTypeLabel(adm.dischargeType)}` : ""}`
                : `Day ${stay}`,
            },
          ]}
        />
      </div>

      <AllergyPrintLine allergies={pt.allergies?.trim()} summary={allergySummary} />

      <DocBlock title="Presenting Complaint">{complaint?.value ?? "Not recorded on a signed consultation note."}</DocBlock>

      <DocBlock title="Diagnoses">
        {[
          workingDx ? `${workingDx.label} (admission): ${workingDx.value}` : null,
          latestRoundDx && latestRoundDx.value !== workingDx?.value
            ? `${latestRoundDx.label} (latest round, ${fmtDate(latestRound?.note.createdAt)}): ${latestRoundDx.value}`
            : null,
          ...codes.map((c) => `ICD-10 ${c.code} · ${c.title}${c.type === "primary" ? " (primary)" : ""}`),
          codes.length === 0 ? "ICD-10: not coded yet." : null,
        ]
          .filter(Boolean)
          .join("\n") || "Not recorded."}
      </DocBlock>

      <section className="mt-3">
        <h3 className={SECTION_TITLE}>Course in Hospital (Ward Round Notes)</h3>
        {rounds.length === 0 ? (
          <p className="text-[11px] text-ink-2">No signed ward round note yet.</p>
        ) : (
          rounds.map((r) => {
            const fields = templateSections(r.template, "round")
              .flatMap((s) => s.fields)
              .filter((f) => r.note.payload[f.key]);
            return (
              <div key={r.note.id} className="avoid-break mt-1.5 text-[11px] leading-relaxed text-ink">
                <p className="font-semibold">
                  {fmtDateTime(r.note.createdAt)} · {signedByText(signerOf(signers, r.note.authoredBy))}
                </p>
                <p className="whitespace-pre-wrap break-words">
                  {fields.map((f) => `${f.label}: ${r.note.payload[f.key]}`).join("\n") || "No entries."}
                </p>
              </div>
            );
          })
        )}
        {awaiting > 0 && (
          <p className="mt-1 text-[10px] italic text-ink-2">
            {awaiting} note{awaiting === 1 ? "" : "s"} awaiting a doctor&apos;s confirmation not shown.
          </p>
        )}
      </section>

      <DocBlock title="Procedures / Surgery">
        {procedures.length === 0
          ? "None on this stay."
          : procedures
              .map(
                (p) =>
                  `${p.name} · ${p.surgeon} · ${p.status === "completed" ? "Completed" : p.status === "scheduled" ? "Scheduled" : "Planned"}${p.scheduledAt ? ` · ${fmtDateTime(p.scheduledAt)}` : ""}`
              )
              .join("\n")}
      </DocBlock>

      <section className="mt-3">
        <h3 className={SECTION_TITLE}>Key Investigations</h3>
        {investigations.length === 0 ? (
          <p className="text-[11px] text-ink-2">None ordered.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Investigation</TH>
                <TH className="w-[120px]">Ordered</TH>
                <TH>Released result</TH>
              </TR>
            </THead>
            <TBody>
              {investigations.map((i) => {
                const values = i.kind === "lab" ? releasedByOrder.get(Number(i.key.slice(4))) ?? [] : [];
                const result =
                  i.kind === "imaging"
                    ? i.stage === "reported" && i.impression
                      ? `Impression: ${i.impression}${i.addenda.length ? " (see addendum)" : ""}`
                      : "Report pending"
                    : values.length
                      ? values
                          .map(
                            (v) =>
                              `${v.analyte} ${v.value}${v.unit ? ` ${v.unit}` : ""}${v.flag !== "normal" ? ` (${v.flag})` : ""}`
                          )
                          .join("; ") + (i.amendedAt ? " · amended" : "")
                      : "Not released yet";
                return (
                  <TR key={i.key}>
                    <TD>{i.name}</TD>
                    <TD className="tnum whitespace-nowrap">{fmtDateTime(i.orderedAt)}</TD>
                    <TD>{result}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </section>

      <section className="avoid-break mt-3">
        <h3 className={SECTION_TITLE}>Medications Prescribed</h3>
        {rxs.length === 0 ? (
          <p className="text-[11px] text-ink-2">Nothing prescribed on this stay.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Drug</TH>
                <TH>Dose</TH>
                <TH>Frequency</TH>
                <TH>Duration</TH>
                <TH className="w-[120px]">Prescribed</TH>
              </TR>
            </THead>
            <TBody>
              {rxs.map((r) => (
                <TR key={r.id}>
                  <TD>{r.drugName}</TD>
                  <TD>{r.dose}</TD>
                  <TD>{frequencyLabel(r.frequency)}</TD>
                  <TD>{r.duration}</TD>
                  <TD className="tnum whitespace-nowrap">{fmtDateTime(r.orderedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <section className="avoid-break mt-3">
        <h3 className={SECTION_TITLE}>Vitals Trend</h3>
        {vitalRows.length === 0 ? (
          <p className="text-[11px] text-ink-2">No vitals recorded on this stay.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH />
                <TH>BP (mmHg)</TH>
                <TH>Pulse (/min)</TH>
                <TH>Temp (°F)</TH>
                <TH>SpO₂ (%)</TH>
              </TR>
            </THead>
            <TBody>
              <TR>
                <TD className="font-semibold">Latest · {fmtDateTime(latestVitals?.recordedAt)}</TD>
                <TD className="tnum">{latestVitals?.bp ?? "–"}</TD>
                <TD className="tnum">{latestVitals?.pulse ?? "–"}</TD>
                <TD className="tnum">{latestVitals?.temp ?? "–"}</TD>
                <TD className="tnum">{latestVitals?.spo2 ?? "–"}</TD>
              </TR>
              <TR>
                <TD className="font-semibold">Range · {vitalRows.length} reading{vitalRows.length === 1 ? "" : "s"}</TD>
                <TD className="tnum">
                  {bp.length
                    ? `${range(bp.map((m) => Number(m[1])))} / ${range(bp.map((m) => Number(m[2])))}`
                    : "–"}
                </TD>
                <TD className="tnum">{range(vitalRows.map((v) => reading(v.pulse)))}</TD>
                <TD className="tnum">{range(vitalRows.map((v) => reading(v.temp)))}</TD>
                <TD className="tnum">{range(vitalRows.map((v) => reading(v.spo2)))}</TD>
              </TR>
            </TBody>
          </Table>
        )}
      </section>

      <DocBlock title="Condition Now">
        {conditionNow
          ? `${conditionNow.value} (ward round ${fmtDateTime(latestRound?.note.createdAt)})`
          : latestRound
            ? `Not stated on the latest ward round note (${fmtDateTime(latestRound.note.createdAt)}).`
            : "No signed ward round note yet."}
      </DocBlock>
    </PrintLayout>
  );
}
