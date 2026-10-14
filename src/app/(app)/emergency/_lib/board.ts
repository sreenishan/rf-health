import { and, eq, gte, lt } from "drizzle-orm";
import { consultant, db, encounter, patient, triage } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { acuityRank, dayBounds, minutesSince } from "../../appointments/_lib/scheduling";

/**
 * Today's casualty arrivals, ordered by acuity before arrival time: the one
 * read behind the casualty board and the dashboard's casualty figures, so the
 * two always agree on who is still waiting.
 */

/** Anything before the consulting room has called the patient in. */
const IN_CONSULTATION: EncounterStatus = "in_consultation";
const CONSULTING_STAGE = ENCOUNTER_STATUS_ORDER.indexOf(IN_CONSULTATION);

function isWaiting(status: string): boolean {
  const i = ENCOUNTER_STATUS_ORDER.indexOf(status as EncounterStatus);
  return i !== -1 && i < CONSULTING_STAGE;
}

export async function casualtyToday(now: Date) {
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
      .where(and(gte(triage.arrivedAt, start), lt(triage.arrivedAt, end)));

  // Acuity first, arrival time second. The whole board hangs off this line.
  return rows
    .map((r) => ({
      ...r,
      waiting: isWaiting(r.encounterStatus),
      minutes: minutesSince(r.arrivedAt, now),
    }))
    .sort(
      (a, b) =>
        acuityRank(a.level) - acuityRank(b.level) ||
        a.arrivedAt.getTime() - b.arrivedAt.getTime()
    );
}

export type CasualtyRow = Awaited<ReturnType<typeof casualtyToday>>[number];
