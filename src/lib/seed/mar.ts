import { and, asc, eq, gte, isNull } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { dueTimes, lineEnd, marKind, lineStatus } from "@/lib/mar";
import type { Db } from "./index";

/**
 * Demo doses on the medication chart (MAR, owner decisions 28 Nov 2026;
 * migration 0032), for the stays still in hospital: every dose due more than
 * 90 minutes ago is recorded by the ward nurse (mostly given, a little after
 * its time; now and then held or refused, with a reason), so the chart reads
 * like a ward's. The doses due in the last 90 minutes are left for the demo:
 * some Due, one Overdue on the first stay. One long medicine on the first
 * stay is stopped by a doctor a day ago, with its reason, and the SOS lines
 * have one dose given. Nothing is charged and no stock moves, as in the app.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const LEAVE_RECENT = 90 * MIN;

export async function seedMar(db: Db, now: Date): Promise<void> {
  const users = await db.select().from(s.appUser).orderBy(asc(s.appUser.id));
  const nurse = users.find((u) => u.role === "nurse");
  const doctor = users.find((u) => u.role === "doctor");
  if (!nurse || !doctor) return;

  const stays = await db
    .select({ id: s.admission.id, encounterId: s.admission.encounterId, admittedAt: s.admission.admittedAt, patientId: s.encounter.patientId })
    .from(s.admission)
    .innerJoin(s.encounter, eq(s.encounter.id, s.admission.encounterId))
    .where(isNull(s.admission.dischargedAt))
    .orderBy(asc(s.admission.id));

  let n = 0;
  let stopped = false;
  let leftOverdue = false;
  for (const [stayIdx, adm] of stays.entries()) {
    const stay = { admittedAt: adm.admittedAt, dischargedAt: null };
    const rxs = await db
      .select()
      .from(s.prescription)
      .where(and(eq(s.prescription.encounterId, adm.encounterId), gte(s.prescription.orderedAt, adm.admittedAt)))
      .orderBy(asc(s.prescription.orderedAt), asc(s.prescription.id));

    for (const rx of rxs) {
      const kind = marKind(rx.frequency);
      let stoppedAt: Date | null = null;
      // One medicine stopped on the first stay: a scheduled line still running a day ago.
      const dayAgo = new Date(now.getTime() - 24 * HOUR);
      if (!stopped && stayIdx === 0 && kind === "scheduled" && rx.orderedAt < new Date(dayAgo.getTime() - 6 * HOUR) && lineStatus(rx, stay, null, dayAgo) === "active") {
        stoppedAt = dayAgo;
        await db.insert(s.medicationStop).values({ prescriptionId: rx.id, reason: "Reviewed on the round: no longer needed", stoppedBy: doctor.id, stoppedAt });
        await db.insert(s.auditLog).values({
          at: stoppedAt,
          userId: doctor.id,
          entity: "prescription",
          entityId: rx.id,
          patientId: adm.patientId,
          action: "discontinued",
          summary: `Inpatient medicine stopped: ${rx.drugName} ${rx.dose} ${rx.frequency}`,
          changes: [{ field: "Status", from: "Active", to: "Stopped" }],
          reason: "Reviewed on the round: no longer needed",
        });
        stopped = true;
      }

      if (kind === "prn") {
        // Within the line's course (an ended SOS line gets its dose before its end).
        const end = lineEnd(rx, stay, null);
        const at = new Date(Math.min(Math.max(rx.orderedAt.getTime() + 2 * HOUR, now.getTime() - 5 * HOUR), (end?.getTime() ?? Infinity) - HOUR));
        if (at < now && at > rx.orderedAt)
          await db.insert(s.medicationAdministration).values({
            prescriptionId: rx.id, admissionId: adm.id, dueAt: null, outcome: "given", administeredAt: at,
            note: null, recordedBy: nurse.id, recordedAt: new Date(at.getTime() + 4 * MIN),
          });
        continue;
      }

      const due = dueTimes(rx, stay, stoppedAt, adm.admittedAt, new Date(now.getTime() - LEAVE_RECENT));
      const rows = [];
      for (const dueAt of due) {
        n += 1;
        // One Overdue dose left on the first stay: the latest one due 90 minutes to 20 hours ago.
        const ago = now.getTime() - dueAt.getTime();
        if (!leftOverdue && stayIdx === 0 && ago < 20 * HOUR && dueAt === due[due.length - 1]) {
          leftOverdue = true;
          continue;
        }
        const recordedAt = new Date(Math.min(dueAt.getTime() + 25 * MIN, now.getTime() - MIN));
        if (n % 13 === 0)
          rows.push({ prescriptionId: rx.id, admissionId: adm.id, dueAt, outcome: "held" as const, administeredAt: null, reason: "Nil by mouth before a procedure", note: null, recordedBy: nurse.id, recordedAt });
        else if (n % 19 === 0)
          rows.push({ prescriptionId: rx.id, admissionId: adm.id, dueAt, outcome: "refused" as const, administeredAt: null, reason: "Patient declined: nauseous", note: "Doctor informed", recordedBy: nurse.id, recordedAt });
        else
          rows.push({ prescriptionId: rx.id, admissionId: adm.id, dueAt, outcome: "given" as const, administeredAt: new Date(dueAt.getTime() + (n % 4) * 7 * MIN), reason: null, note: null, recordedBy: nurse.id, recordedAt });
      }
      if (rows.length) await db.insert(s.medicationAdministration).values(rows);
    }
  }
}
