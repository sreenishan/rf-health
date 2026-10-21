import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Activity } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { db, consultant, encounter, patient, vitals, first } from "@/lib/db";
import { fmtTime } from "@/lib/utils";
import { PageHeader, Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { PatientHeader } from "@/components/patient-header";
import { recordOpdVitals } from "@/app/actions/nursing";
import { VitalsFields, VitalsTable } from "../../_components/vitals";
import { VitalsInstrument, vitalsTakenAt } from "../../../doctor/_lib/vitals";
import { NoteActionBar } from "../../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { recorderNames } from "@/lib/signers";
import { isClosedVisit } from "@/lib/visit-closure";
import { VisitClosedPanel } from "@/components/visit-closure";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { canAct } from "@/lib/action-roles";
import { VOIDED_VISIT_NOTE, canRecordOpdVitals, reopenedForBilling } from "@/lib/void-reopen";
import { voidCount } from "@/lib/billing";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * §5.4 — vitals entry. One screen, one form, and the patient's own identity strip
 * above it so the nurse is never guessing whose cuff reading they are typing.
 * Saving files the reading and moves the encounter on to the doctor's queue.
 * A visit closed without a consultation takes no readings: its closure is
 * shown in place of the form. Nor does a visit that has ended (billed, or its
 * bill voided): a note says so in place of the form.
 */
export default async function RecordVitalsPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId } = await params;
  const id = parseId(encounterId);
  if (!id) notFound();

  const row = await db
      .select({ enc: encounter, pat: patient, doc: consultant })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, id)).then(first);

  if (!row) notFound();

  // Earlier readings for this visit stay on screen — a repeat BP after fifteen
  // minutes only means something next to the one before it.
  const earlier = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, id))
      .orderBy(desc(vitals.recordedAt));
  const last = earlier[0];
  // Who recorded each reading, and who closed the visit if it is closed, by name.
  const closed = isClosedVisit(row.enc.status);
  const recorders = await recorderNames([...earlier.map((v) => v.recordedBy), closed ? row.enc.closedBy : null]);
  // A visit that has ended (billed, or its bill voided: reopened for billing
  // only, D-06, owner 20 Oct 2026) takes no reading either; recordOpdVitals
  // refuses it too. Said as the doctor's pads say it.
  const ended = !closed && !canRecordOpdVitals(row.enc);
  const voids = ended && row.enc.status !== "billed" ? await voidCount(id) : 0;
  // Vitals are the nurses' to record: anyone else (the administrator, D-09)
  // reads the readings with no form.
  const records = canAct(user.role, "recordOpdVitals");
  const endedNote = reopenedForBilling(row.enc, voids)
    ? VOIDED_VISIT_NOTE
    : "This visit is closed: it has been billed or has ended, so nothing more can be added to it.";

  return (
    <>
      <PageHeader
        title="Record Vitals"
        subtitle={`${row.enc.department} · ${row.doc.name} · booked ${fmtTime(row.enc.startedAt)}`}
        breadcrumb={
          <Link href="/nurse" className="inline-flex items-center gap-1 hover:text-accent">
            <ArrowLeft size={12} />
            OPD Queue
          </Link>
        }
      />

      <PatientHeader patient={row.pat} right={<StatusBadge status={row.enc.status} />} />

      <ReadOnlyNotice show={!records} />

      {/* The reading being replaced, in the same gauge layout the doctor sees. */}
      {last && (
        <Panel
          title="Last reading this visit"
          actions={<span className="text-[11px] tnum text-ink-3">{vitalsTakenAt(last, recorders)}</span>}
          className="mb-4"
          bodyClassName="p-0"
        >
          <VitalsInstrument v={last} />
        </Panel>
      )}

      {closed ? (
        <VisitClosedPanel
          c={{ ...row.enc, closedByName: row.enc.closedBy ? (recorders.get(row.enc.closedBy) ?? null) : null }}
        />
      ) : ended ? (
        <Panel title="Observations" bodyClassName="px-[20px] py-[14px]">
          <p className="text-[13px] leading-[19px] text-ink">{endedNote}</p>
        </Panel>
      ) : !records ? (
        <Panel title="Observations" bodyClassName="px-[20px] py-[14px]">
          <p className="text-[13px] leading-[19px] text-ink-2">
            {earlier.length > 0
              ? "A nurse records the next reading on this screen; those on file are shown here."
              : "No reading recorded on this visit yet. A nurse records it on this screen."}
          </p>
        </Panel>
      ) : (
        <Panel title="Observations" bodyClassName="p-0">
          <form action={recordOpdVitals}>
            <SubmissionToken />
            <input type="hidden" name="encounterId" value={row.enc.id} />
            <div className="px-3.5 py-4">
              <VitalsFields />
            </div>
            <NoteActionBar
              sticky={false}
              note={
                <>
                  <Activity size={12} className="shrink-0" />
                  Saving files the reading and sends {row.pat.name.split(" ")[0]} through to{" "}
                  {row.doc.name} as Vitals Done. Leave a box empty if it was not measured.
                </>
              }
            >
              <SubmitButton size="lg">
                Save Vitals
              </SubmitButton>
            </NoteActionBar>
          </form>
        </Panel>
      )}

      {earlier.length > 0 && (
        <Panel
          title="Earlier readings this visit"
          actions={
            <span className="text-[11px] tnum text-ink-3">
              {earlier.length} {earlier.length === 1 ? "reading" : "readings"}
            </span>
          }
          className="mt-4"
          bodyClassName="p-0"
        >
          <VitalsTable rows={earlier} recorders={recorders} />
        </Panel>
      )}
    </>
  );
}
