import { notFound } from "next/navigation";
import { Activity, Building2, CalendarClock, Stethoscope } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { db, consultant, encounter, patient, vitals, first } from "@/lib/db";
import { cn } from "@/lib/utils";
import { cueTime } from "@/lib/casualty";
import { PageHeader, Panel } from "@/components/ui/panel";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { vitalsOverdue } from "@/lib/vitals-due";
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
 *
 * The look is the design system's (Wave 3): the visit's facts under the title
 * (no page breadcrumb: the app header carries the one breadcrumb), panels with
 * their basis beside the title (Panel `note`), one 16px rhythm between them.
 * The booked stamp names its date when the visit is from an earlier day
 * (UI-08, `cueTime`, as the queues do). Presentation only.
 *
 * Test hooks to keep: the panels titled exactly "Last reading this visit"
 * (its header names the recorder), "Observations" (the form, or the note in
 * its place, as one paragraph) and "Earlier readings this visit" (one row
 * per reading); the form's `input[name="bp"]` and Save Vitals; the status
 * word in the patient header.
 */
export default async function RecordVitalsPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const user = await requirePageAccess();
  const now = new Date();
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
  // D-44 (the existing 8-hour rule, as on the queue): the last reading of a
  // visit still in clinic and still taking readings is more than 8 hours old.
  const stillInClinic =
    ENCOUNTER_STATUS_ORDER.indexOf(row.enc.status as EncounterStatus) <
    ENCOUNTER_STATUS_ORDER.indexOf("consulted");
  const overdue = last !== undefined && !closed && !ended && stillInClinic && vitalsOverdue(last.recordedAt, now);

  return (
    <>
      <PageHeader
        title="Record Vitals"
        subtitle={
          // The visit's facts on one muted line that wraps on a phone (the OPD Queue's heading).
          <ul className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
            {[
              { key: "department", Icon: Building2, text: row.enc.department },
              { key: "consultant", Icon: Stethoscope, text: row.doc.name },
              { key: "booked", Icon: CalendarClock, text: `booked ${cueTime(row.enc.startedAt, now)}` },
            ].map(({ key, Icon, text }, i) => (
              <li key={key} className="inline-flex min-w-0 items-center gap-[10px]">
                {/* A separator between items on one line only: a wrapped line never starts with one. */}
                {i > 0 && (
                  <span aria-hidden className="hidden text-line-2 sm:inline">
                    ·
                  </span>
                )}
                <span className={cn("inline-flex min-w-0 items-center gap-[6px]", i === 0 && "font-medium text-ink-2")}>
                  <Icon size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
                  <span className="min-w-0 tnum">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        }
      />

      <PatientHeader patient={row.pat} right={<StatusBadge status={row.enc.status} />} />

      <ReadOnlyNotice show={!records} />

      <div className="flex flex-col gap-stack">
        {/* The reading being replaced, in the same gauge layout the doctor sees. */}
        {last && (
          <Panel
            title="Last reading this visit"
            note={vitalsTakenAt(last, recorders)}
            actions={overdue ? <StatusPill tone="warn">Vitals overdue</StatusPill> : undefined}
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
          <Panel title="Observations" bodyClassName="px-gutter py-[14px]">
            <p className="text-body text-ink">{endedNote}</p>
          </Panel>
        ) : !records ? (
          <Panel title="Observations" bodyClassName="px-gutter py-[14px]">
            <p className="text-body text-ink-2">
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
              <div className="px-gutter-sm py-[16px] sm:px-gutter">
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
            note={`${earlier.length} ${earlier.length === 1 ? "reading" : "readings"}`}
            bodyClassName="p-0"
          >
            <VitalsTable rows={earlier} recorders={recorders} />
          </Panel>
        )}
      </div>
    </>
  );
}
