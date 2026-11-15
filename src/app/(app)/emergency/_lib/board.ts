import { and, eq, gte, inArray, lt, notInArray, or } from "drizzle-orm";
import { consultant, db, encounter, patient, triage } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { STILL_TO_BE_SEEN, boardOrder, carriedOver, onCasualtyBoard } from "@/lib/casualty";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { dayBounds, minutesSince } from "../../appointments/_lib/scheduling";

/**
 * The casualty board's arrivals, ordered by acuity before arrival time: the one
 * read behind the casualty board, the dashboard's casualty figures and the
 * casualty-red header alerts, so all three agree on who is still waiting.
 *
 * Today's arrivals, plus every earlier arrival whose consultation is not
 * finished (HMIS-005): a red case that arrived at 23:50 is still here after
 * midnight, with its real wait, until a doctor has seen it. An arrival whose
 * visit was closed (Entered in Error, Left Without Being Seen) is not: it
 * leaves the board, the counts and the alerts.
 */

/** Anything before the consulting room has called the patient in. */
const IN_CONSULTATION: EncounterStatus = "in_consultation";
const CONSULTING_STAGE = ENCOUNTER_STATUS_ORDER.indexOf(IN_CONSULTATION);

function isWaiting(status: string): boolean {
  const i = ENCOUNTER_STATUS_ORDER.indexOf(status as EncounterStatus);
  return i !== -1 && i < CONSULTING_STAGE;
}

export async function casualtyBoard(now: Date, { consultantId }: { consultantId?: number | null } = {}) {
  const { start, end } = dayBounds(now);

  const rows = await db
      .select({
        id: triage.id,
        level: triage.level,
        complaint: triage.complaint,
        arrivalMode: triage.arrivalMode,
        arrivedAt: triage.arrivedAt,
        encounterId: triage.encounterId,
        encounterStatus: encounter.status,
        encounterType: encounter.type,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(triage)
      .innerJoin(encounter, eq(triage.encounterId, encounter.id))
      .innerJoin(patient, eq(encounter.patientId, patient.id))
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .where(
        and(
          // The doctor's dashboard: one consultant's arrivals only, read in SQL.
          consultantId ? eq(encounter.consultantId, consultantId) : undefined,
          or(
            and(
              gte(triage.arrivedAt, start),
              lt(triage.arrivedAt, end),
              notInArray(encounter.status, CLOSED_VISIT_STATUSES)
            ),
            and(lt(triage.arrivedAt, start), inArray(encounter.status, STILL_TO_BE_SEEN))
          )
        )
      );

  // Acuity first, arrival time second. The whole board hangs off this line.
  return rows
    .filter((r) => onCasualtyBoard(r.arrivedAt, r.encounterStatus, now))
    .map((r) => ({
      ...r,
      waiting: isWaiting(r.encounterStatus),
      /** Arrived before today's midnight and still to be seen. */
      carriedOver: carriedOver(r.arrivedAt, r.encounterStatus, now),
      minutes: minutesSince(r.arrivedAt, now),
    }))
    .sort(boardOrder);
}

export type CasualtyRow = Awaited<ReturnType<typeof casualtyBoard>>[number];
