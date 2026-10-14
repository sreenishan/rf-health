import { desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  patient,
  ward, first } from "@/lib/db";
import { bedDays } from "@/lib/money";
import { documentSignedByText, signerOf, signersById } from "@/lib/signers";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DISCHARGE_FIELDS, DISCHARGE_TEMPLATE_KEY, ipNo } from "@/app/(app)/doctor/_lib/notes";
import { DocBlock } from "@/app/(app)/doctor/_lib/doc-block";
import { encounterInvestigations } from "@/app/(app)/doctor/_lib/investigations";
import { requireSignedIn } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function DischargeSummaryDocument({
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
      .orderBy(desc(bedOccupancy.fromTs)).then(first);

  const summaries = (await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, id))
      .orderBy(desc(clinicalNote.createdAt)))
    .filter((n) => n.templateKey === DISCHARGE_TEMPLATE_KEY);
  const summary = summaries[0];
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

  const dischargedAt = adm.dischargedAt ?? new Date();
  const stay = bedDays(adm.admittedAt, dischargedAt);
  const allergies = pt.allergies?.trim();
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
            { label: "Discharge Type", value: adm.dischargeType ?? "–" },
            { label: "Length of Stay", value: `${stay} day${stay === 1 ? "" : "s"}` },
            { label: "Blood Group", value: pt.bloodGroup ?? "Not recorded" },
          ]}
        />
      </div>

      {allergies && (
        <p className="avoid-break mt-2.5 border border-critical-border bg-critical-soft px-2 py-1 text-[11px] font-semibold text-critical">
          KNOWN ALLERGIES: {allergies}
        </p>
      )}

      {/* ── The six sections captured at discharge ──────────────────────── */}
      {DISCHARGE_FIELDS.filter((f) => payload[f.key]).map((f) => (
        <DocBlock key={f.key} title={f.label} whole={payload[f.key].length < 480}>
          {payload[f.key]}
        </DocBlock>
      ))}

      {labs.length > 0 && (
        <section className="avoid-break mt-4">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Investigations Carried Out
          </h3>
          <Table>
            <THead>
              <TR>
                <TH className="w-[34px]">Sl.</TH>
                <TH>Investigation</TH>
                <TH className="w-[132px]">Ordered On</TH>
              </TR>
            </THead>
            <TBody>
              {labs.map((l, i) => (
                <TR key={l.key}>
                  <TD className="tnum text-ink-3">{i + 1}</TD>
                  <TD>{l.name}</TD>
                  <TD className="tnum whitespace-nowrap">{fmtDateTime(l.orderedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </section>
      )}

      {!summary && (
        <p className="mt-4 text-[11px] italic text-ink-2">
          Discharge summary not yet completed for this admission.
        </p>
      )}

      <SignatureBlock consultant={doc} signedBy={signedBy} />
    </PrintLayout>
  );
}
