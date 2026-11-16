import { notFound } from "next/navigation";
import { Building2, CalendarClock, Glasses, Stethoscope } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, consultant, encounter, patient, first } from "@/lib/db";
import { fmtDateTime, fmtWhen } from "@/lib/utils";
import { HeadingFacts } from "@/components/heading-facts";
import { BackLink } from "@/components/back-link";
import { PageHeader, Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { VisitClosedPanel } from "@/components/visit-closure";
import { RefractionFields, RefractionSummary } from "@/components/refraction";
import { recordRefraction } from "@/app/actions/refraction";
import { NoteActionBar } from "../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { recorderNames } from "@/lib/signers";
import { isClosedVisit } from "@/lib/visit-closure";
import { canAct } from "@/lib/action-roles";
import { isEyeClinic, refractionsFor } from "@/lib/refraction-data";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Record Refraction (Specialty EMR Phase 3): one eye clinic visit's
 * refraction, from the Refraction Queue, as a nurse records vitals from hers.
 * The latest refraction on the visit is shown above the form, earlier ones
 * below it; saving adds a new reading, never changes one. A visit closed,
 * ended or billed, or not in an eye clinic specialty, takes none: a note says
 * so in place of the form (recordRefraction refuses it too).
 *
 * Test hooks: the panels "Latest Refraction", "Refraction" (the form, or the
 * note in its place) and "Earlier Refractions"; the form's Save Refraction.
 */
export default async function RecordRefractionPage({ params }: { params: Promise<{ encounterId: string }> }) {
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
    .where(eq(encounter.id, id))
    .then(first);
  if (!row) notFound();

  const all = await refractionsFor(id);
  const [latest, ...earlier] = all;
  const closed = isClosedVisit(row.enc.status);
  const names = await recorderNames([...all.map((r) => r.recordedBy), closed ? row.enc.closedBy : null]);
  const ended = !closed && (!!row.enc.endedAt || row.enc.status === "billed");
  // An outpatient eye clinic visit only, as recordRefraction requires.
  const eyeClinic = row.enc.type === "opd" && (await isEyeClinic(row.enc.department));
  const records = canAct(user.role, "recordRefraction");
  const byLine = (r: (typeof all)[number]) => `${names.get(r.recordedBy) ?? "Name not recorded"} · ${fmtDateTime(r.recordedAt)}`;

  return (
    <>
      <PageHeader
        title="Record Refraction"
        subtitle={
          <HeadingFacts
            facts={[
              { text: row.enc.department, icon: Building2, strong: true },
              { text: row.doc.name, icon: Stethoscope },
              { text: `booked ${fmtWhen(row.enc.startedAt, now)}`, icon: CalendarClock },
            ]}
          />
        }
        actions={<BackLink href="/refraction">Back to Refraction Queue</BackLink>}
      />

      <PatientHeader patient={row.pat} right={<StatusBadge status={row.enc.status} />} />

      <ReadOnlyNotice show={!records} />

      <div className="flex flex-col gap-stack">
        {latest && (
          <Panel title="Latest Refraction" note={byLine(latest)} bodyClassName="p-0">
            <RefractionSummary r={latest} />
          </Panel>
        )}

        {closed ? (
          <VisitClosedPanel
            c={{ ...row.enc, closedByName: row.enc.closedBy ? (names.get(row.enc.closedBy) ?? null) : null }}
          />
        ) : ended ? (
          <Panel title="Refraction" bodyClassName="px-gutter py-[14px]">
            <p className="text-body text-ink">
              This visit is closed: it has been billed or has ended, so nothing more can be added to it.
            </p>
          </Panel>
        ) : !eyeClinic ? (
          <Panel title="Refraction" bodyClassName="px-gutter py-[14px]">
            <p className="text-body text-ink">
              {row.enc.type === "opd"
                ? `Refraction is recorded on eye clinic visits. This visit is in ${row.enc.department}.`
                : "Refraction is recorded on outpatient eye clinic visits. This is an inpatient stay."}
            </p>
          </Panel>
        ) : !records ? (
          <Panel title="Refraction" bodyClassName="px-gutter py-[14px]">
            <p className="text-body text-ink-2">
              {latest
                ? "Those on file are shown here. A refractionist records the next one from the Refraction Queue, or the doctor from the consultation."
                : "No refraction recorded on this visit yet. A refractionist records it from the Refraction Queue, or the doctor from the consultation."}
            </p>
          </Panel>
        ) : (
          <Panel title="Refraction" bodyClassName="p-0">
            <form action={recordRefraction}>
              {/* Enter never saves a refraction: only a click on Save Refraction does. */}
              <NoImplicitSubmit />
              <SubmissionToken />
              <input type="hidden" name="encounterId" value={row.enc.id} />
              <input type="hidden" name="returnTo" value={`/refraction/${row.enc.id}`} />
              <div className="px-gutter-sm py-[16px] sm:px-gutter">
                <RefractionFields />
              </div>
              <NoteActionBar
                sticky={false}
                note={
                  <>
                    <Glasses size={12} className="shrink-0" />
                    Saving adds a refraction for {row.doc.name} to read on the consultation. Leave a box empty if it was
                    not measured.
                  </>
                }
              >
                <SubmitButton size="lg">Save Refraction</SubmitButton>
              </NoteActionBar>
            </form>
          </Panel>
        )}

        {earlier.length > 0 && (
          <Panel
            title="Earlier Refractions"
            note={`${earlier.length} ${earlier.length === 1 ? "reading" : "readings"}`}
            bodyClassName="p-0"
          >
            <ul className="divide-y divide-line">
              {earlier.map((r) => (
                <li key={r.id}>
                  <p className="px-gutter-sm pt-[10px] text-caption text-ink-3 sm:px-gutter">{byLine(r)}</p>
                  <RefractionSummary r={r} />
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
