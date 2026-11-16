import { inArray } from "drizzle-orm";
import { db, vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { acuityFirst, fromEarlierDay, nextToCallIn } from "@/lib/casualty";
import { latestByEncounter } from "./_lib/vitals";
import { PENDING, doctorQueueRows } from "./_lib/queue";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { QueueHeading } from "./_components/queue-heading";
import { QueueSummary } from "./_components/queue-summary";
import { QueueTable } from "./_components/queue-table";

export const dynamic = "force-dynamic";

/**
 * Today's OPD visits, plus casualty arrivals from an earlier day the doctor
 * has not yet seen (HMIS-005). A casualty patient carries the triage acuity:
 * red, then amber, cases still to be seen head the queue and "Next up"
 * (HMIS-004). Booked OPD visits keep their order below them.
 *
 * A patient who left before being called in is closed from the row as Left
 * Without Being Seen (the one closure a doctor records) and leaves the queue.
 *
 * This page reads and counts; the look lives in ./_components (heading,
 * summary, table, and the queue-local badges and row actions).
 */
export default async function DoctorQueuePage() {
  const user = await requirePageAccess();
  const now = new Date();
  // The read is shared with the doctor's dashboard (./_lib/queue), so both count the same visits.
  const { dayStart, rows } = await doctorQueueRows(now);

  const ids = rows.map((r) => r.id);
  const latestVitals = latestByEncounter(
    ids.length ? (await db.select().from(vitals).where(inArray(vitals.encounterId, ids))) : []
  );

  // Opening a consultation is the doctor's (D-09): anyone else reads the visit.
  const consults = canAct(user.role, "openConsultation");
  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  const recordedOn = closes ? await recordedOnVisits(ids) : new Map();
  const offeredFor = (r: (typeof rows)[number]) =>
    closes ? closuresOffered(user.role, { type: "opd", status: r.status, recorded: recordedOn.get(r.id) ?? [] }) : [];

  // Red, then amber, casualty patients still to be seen; then waiting first,
  // then by the time the visit was booked — the order a doctor actually works
  // a clinic in.
  const queue = [...rows].sort(
    acuityFirst((a, b) => {
      const sa = ENCOUNTER_STATUS_ORDER.indexOf(a.status as EncounterStatus);
      const sb = ENCOUNTER_STATUS_ORDER.indexOf(b.status as EncounterStatus);
      if (sa !== sb) return sa - sb;
      return a.startedAt.getTime() - b.startedAt.getTime();
    })
  );
  const carried = queue.filter((r) => fromEarlierDay(r.startedAt, now)).length;
  const bookedToday = queue.length - carried;

  const pending = queue.filter((r) => PENDING.includes(r.status as EncounterStatus)).length;
  const seen = queue.length - pending;
  const readyToSee = queue.filter((r) => r.status === "vitals_done").length;
  const awaitingVitals = queue.filter((r) => r.status === "waiting").length;
  // A patient not yet called in; one already in consultation only when nobody
  // else is waiting, so a red case being seen never hides the next one.
  const next = nextToCallIn(queue);
  // D-42 (owner decision A): the signed-in doctor's own patients say "You".
  // Display only: the queue still lists every consultant's patients.
  const mine = (r: (typeof rows)[number]) => user.consultantId !== null && r.consultantId === user.consultantId;

  return (
    <>
      <QueueHeading day={dayStart} bookedToday={bookedToday} carried={carried} />

      {queue.length > 0 && (
        <QueueSummary
          bookedToday={bookedToday}
          readyToSee={readyToSee}
          awaitingVitals={awaitingVitals}
          seen={seen}
          next={next}
          now={now}
        />
      )}

      <QueueTable
        rows={queue.map((r) => ({ ...r, vitals: latestVitals.get(r.id), offered: offeredFor(r), mine: mine(r) }))}
        now={now}
        consults={consults}
      />
    </>
  );
}
