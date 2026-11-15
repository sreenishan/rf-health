import { and, eq, gte, inArray, isNotNull, lt, or } from "drizzle-orm";
import { db, consultant, encounter, patient, triage } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { STILL_TO_BE_SEEN, onOpdQueue, onePerVisit } from "@/lib/casualty";

/** Statuses that still need the doctor. Everything else on the queue has been seen today. */
export const PENDING: EncounterStatus[] = ["waiting", "vitals_done", "in_consultation"];

/**
 * The doctor's OPD Queue as read: today's OPD visits, plus casualty arrivals
 * from an earlier day the doctor has not yet seen (HMIS-005), one row per
 * visit. The one read behind the OPD Queue screen and the doctor's dashboard,
 * so the two count the same patients.
 *
 * `consultantId` narrows it to that consultant's visits, in SQL (the
 * dashboard's own-patients scope); the queue screen passes none and lists
 * every consultant's patients (D-42).
 */
export async function doctorQueueRows(now: Date, consultantId?: number | null) {
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const read = await db
    .select({
      id: encounter.id,
      startedAt: encounter.startedAt,
      status: encounter.status,
      department: encounter.department,
      patientId: patient.id,
      name: patient.name,
      uhid: patient.uhid,
      age: patient.age,
      sex: patient.sex,
      consultantId: encounter.consultantId,
      consultantName: consultant.name,
      level: triage.level,
    })
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .leftJoin(triage, eq(triage.encounterId, encounter.id))
    .where(
      and(
        eq(encounter.type, "opd"),
        consultantId ? eq(encounter.consultantId, consultantId) : undefined,
        or(
          and(gte(encounter.startedAt, dayStart), lt(encounter.startedAt, dayEnd)),
          and(isNotNull(triage.id), lt(encounter.startedAt, dayStart), inArray(encounter.status, STILL_TO_BE_SEEN))
        )
      )
    );
  return { dayStart, rows: onePerVisit(read, (r) => r.id).filter((r) => onOpdQueue(r, now)) };
}
