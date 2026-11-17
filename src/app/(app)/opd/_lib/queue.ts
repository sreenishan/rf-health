import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, patient, consultant, encounter } from "@/lib/db";
import { isClosedVisit } from "@/lib/visit-closure";

/**
 * Everyone booked into OPD today, in booking order (then id): the one read
 * behind the OPD queue screen and the dashboard's "OPD today", so the two can
 * never disagree about who is booked or how many are still waiting.
 *
 * A visit closed as Entered in Error or Left Without Being Seen is left out.
 * `token` is the serial handed out at the counter, counted over every visit
 * booked today, closed ones included, so closing a visit never renumbers the
 * patients booked after it.
 */
export async function todaysOpdVisits(now: Date) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const rows = await db
      .select({
        id: encounter.id,
        patientId: encounter.patientId,
        type: encounter.type,
        department: encounter.department,
        startedAt: encounter.startedAt,
        status: encounter.status,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantId: encounter.consultantId,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(encounter.patientId, patient.id))
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .where(
        and(
          eq(encounter.type, "opd"),
          gte(encounter.startedAt, dayStart),
          lt(encounter.startedAt, dayEnd)
        )
      )
      .orderBy(asc(encounter.startedAt), asc(encounter.id));

  return rows.map((row, i) => ({ ...row, token: i + 1 })).filter((row) => !isClosedVisit(row.status));
}

export type OpdVisit = Awaited<ReturnType<typeof todaysOpdVisits>>[number];
