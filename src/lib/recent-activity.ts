import "server-only";
import { and, desc, eq, gte, isNotNull, sql, type SQLWrapper } from "drizzle-orm";
import {
  admission,
  db,
  encounter,
  labOrder,
  labResult,
  patient,
  radiologyOrder,
  radiologyReport,
  surgery,
} from "@/lib/db";
import { COMPLETED } from "@/lib/surgery";

/**
 * The dashboards' Recent activity (owner request, 24 Nov 2026): the latest
 * few things that happened to patients, newest first, read from the records
 * themselves (no new table, nothing written):
 *
 *   OPD visit     a visit opened (encounter.started_at), its department
 *   Admitted      a stay admitted (admission.admitted_at)
 *   Discharged    a stay discharged (admission.discharged_at)
 *   Surgery       a case marked completed (surgery.status_at)
 *   Lab           a lab report released (its results' release stamp): the
 *                 test's name only, never a value, and nothing before release
 *   Imaging       an imaging report signed (radiology_report.reported_at)
 *
 * Scope: `consultantId` narrows it to one consultant's patients by the same
 * rule as the doctor's dashboard ("mine" is the visit's or stay's consultant,
 * the surgery's surgeon); null is every patient (the administrator, or a
 * doctor's "All consultants"). Every item opens the patient's record, which
 * every signed-in role may open.
 */

export type ActivityKind = "visit" | "admitted" | "discharged" | "surgery" | "lab" | "imaging";

export type ActivityItem = {
  key: string;
  kind: ActivityKind;
  at: Date;
  /** What happened, in a few words ("Admitted", "Lipid profile released"). */
  what: string;
  patientId: number;
  patientName: string;
  uhid: string;
  /** Where, or the area it belongs to ("General Medicine", "Lab"). */
  where: string;
};

/** How far back the feed looks. */
export const ACTIVITY_WINDOW_DAYS = 7;

const mineOn = (col: SQLWrapper, consultantId: number | null) => (consultantId ? sql`${col} = ${consultantId}` : undefined);

const who = { patientId: patient.id, patientName: patient.name, uhid: patient.uhid };

export async function recentActivity(now: Date, consultantId: number | null, limit = 6): Promise<ActivityItem[]> {
  const since = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * 86_400_000);

  const [visits, admitted, discharged, surgeries, released, reported] = await Promise.all([
    db
      .select({ id: encounter.id, at: encounter.startedAt, department: encounter.department, ...who })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(eq(encounter.type, "opd"), gte(encounter.startedAt, since), mineOn(encounter.consultantId, consultantId)))
      .orderBy(desc(encounter.startedAt), desc(encounter.id))
      .limit(limit),
    db
      .select({ id: admission.id, at: admission.admittedAt, department: encounter.department, ...who })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(gte(admission.admittedAt, since), mineOn(encounter.consultantId, consultantId)))
      .orderBy(desc(admission.admittedAt), desc(admission.id))
      .limit(limit),
    db
      .select({ id: admission.id, at: admission.dischargedAt, department: encounter.department, ...who })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(
        and(isNotNull(admission.dischargedAt), gte(admission.dischargedAt, since), mineOn(encounter.consultantId, consultantId))
      )
      .orderBy(desc(admission.dischargedAt), desc(admission.id))
      .limit(limit),
    db
      .select({ id: surgery.id, at: surgery.statusAt, procedure: surgery.procedureName, theatre: surgery.theatre, ...who })
      .from(surgery)
      .innerJoin(patient, eq(patient.id, surgery.patientId))
      .where(
        and(
          eq(surgery.status, COMPLETED),
          isNotNull(surgery.statusAt),
          gte(surgery.statusAt, since),
          mineOn(surgery.surgeonId, consultantId)
        )
      )
      .orderBy(desc(surgery.statusAt), desc(surgery.id))
      .limit(limit),
    // Released lab reports: the release stamps every result of an order at once.
    db
      .select({
        id: labOrder.id,
        at: sql<Date>`max(${labResult.validatedAt})`.mapWith(labResult.validatedAt),
        test: labOrder.testName,
        ...who,
      })
      .from(labResult)
      .innerJoin(labOrder, eq(labOrder.id, labResult.labOrderId))
      .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(gte(labResult.validatedAt, since), mineOn(encounter.consultantId, consultantId)))
      .groupBy(labOrder.id, labOrder.testName, patient.id, patient.name, patient.uhid)
      .orderBy(desc(sql`max(${labResult.validatedAt})`), desc(labOrder.id))
      .limit(limit),
    db
      .select({ id: radiologyOrder.id, at: radiologyReport.reportedAt, study: radiologyOrder.studyName, ...who })
      .from(radiologyReport)
      .innerJoin(radiologyOrder, eq(radiologyOrder.id, radiologyReport.radiologyOrderId))
      .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(gte(radiologyReport.reportedAt, since), mineOn(encounter.consultantId, consultantId)))
      .orderBy(desc(radiologyReport.reportedAt), desc(radiologyOrder.id))
      .limit(limit),
  ]);

  const base = (r: { patientId: number; patientName: string; uhid: string }) => ({
    patientId: r.patientId,
    patientName: r.patientName,
    uhid: r.uhid,
  });
  const items: ActivityItem[] = [
    ...visits.map((r) => ({ key: `visit-${r.id}`, kind: "visit" as const, at: r.at, what: "OPD visit", where: r.department, ...base(r) })),
    ...admitted.map((r) => ({ key: `admitted-${r.id}`, kind: "admitted" as const, at: r.at, what: "Admitted", where: r.department, ...base(r) })),
    ...discharged.map((r) => ({
      key: `discharged-${r.id}`,
      kind: "discharged" as const,
      at: r.at as Date,
      what: "Discharged",
      where: r.department,
      ...base(r),
    })),
    ...surgeries.map((r) => ({
      key: `surgery-${r.id}`,
      kind: "surgery" as const,
      at: r.at as Date,
      what: `${r.procedure} completed`,
      where: r.theatre ?? "Theatre",
      ...base(r),
    })),
    ...released.map((r) => ({ key: `lab-${r.id}`, kind: "lab" as const, at: r.at, what: `${r.test} released`, where: "Lab", ...base(r) })),
    ...reported.map((r) => ({
      key: `imaging-${r.id}`,
      kind: "imaging" as const,
      at: r.at,
      what: `${r.study} reported`,
      where: "Imaging",
      ...base(r),
    })),
  ];
  return items
    .filter((i) => i.at instanceof Date && !Number.isNaN(i.at.getTime()) && i.at.getTime() <= now.getTime())
    .sort((a, b) => b.at.getTime() - a.at.getTime() || a.key.localeCompare(b.key))
    .slice(0, limit);
}
