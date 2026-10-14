import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, patient, consultant, encounter } from "@/lib/db";

/**
 * Everyone booked into OPD today, in booking order (then id): the one read
 * behind the OPD queue screen and the dashboard's "OPD today", so the two can
 * never disagree about who is booked or how many are still waiting.
 */
export async function todaysOpdVisits(now: Date) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  return await db
      .select({
        id: encounter.id,
        patientId: encounter.patientId,
        department: encounter.department,
        startedAt: encounter.startedAt,
        status: encounter.status,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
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
}

export type OpdVisit = Awaited<ReturnType<typeof todaysOpdVisits>>[number];
