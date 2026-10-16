import { asc, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db,
  consultant,
  encounter,
  patient,
  radiologyOrder,
  radiologyReport,
  type Consultant,
  type Encounter,
  type Patient,
  type RadiologyOrder,
  type RadiologyReport,
} from "@/lib/db";
import { isClosedVisit } from "@/lib/visit-closure";
import { consultantAsOf } from "@/lib/stay-movements";
import type { RadiologyStage } from "./studies";

/**
 * Reading the radiology worklist. `radiology_order.status` is the one stored
 * lifecycle in this module — ordered → performed → reported — and every write
 * to it goes through the guards in `@/app/actions/diagnostics`.
 */

/** The consultant who signed the report, as distinct from the one who asked. */
const radiologist = alias(consultant, "radiologist");

export type RadiologyRow = {
  order: RadiologyOrder;
  patient: Patient;
  encounter: Encounter;
  /** The consultant who asked for the study. */
  orderedBy: Consultant;
  report: RadiologyReport | null;
  reportedBy: Consultant | null;
};

function selectRows() {
  return db
    .select({
      order: radiologyOrder,
      patient,
      encounter,
      orderedBy: consultant,
      report: radiologyReport,
      reportedBy: radiologist,
    })
    .from(radiologyOrder)
    .innerJoin(encounter, eq(radiologyOrder.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
    .leftJoin(radiologyReport, eq(radiologyReport.radiologyOrderId, radiologyOrder.id))
    .leftJoin(radiologist, eq(radiologyReport.reportedBy, radiologist.id));
}

/**
 * To perform (the worklist, the dashboard's work queue): still ordered. A study
 * not yet started on a visit closed without a consultation (Entered in Error,
 * Left Without Being Seen) is left out: the patient is not there to image. One
 * already performed stays on for its report, so no result is lost.
 */
export function awaitingStudy(r: Pick<RadiologyRow, "order" | "encounter">): boolean {
  return r.order.status === ("ordered" satisfies RadiologyStage) && !isClosedVisit(r.encounter.status);
}

/** Oldest first — the worklist is worked from the top. */
export async function radiologyRows(): Promise<RadiologyRow[]> {
  return await selectRows().orderBy(asc(radiologyOrder.orderedAt), asc(radiologyOrder.id));
}

/** Newest first — a reported study is looked up, not worked through. */
export async function reportedRows(): Promise<RadiologyRow[]> {
  return await selectRows()
      .where(eq(radiologyOrder.status, "reported" satisfies RadiologyStage))
      .orderBy(desc(radiologyReport.reportedAt));
}

/**
 * One study, for its screen and its printed report. `orderedBy` is the
 * referring consultant: the one treating the patient when the study was
 * ordered (`consultantAsOf`), so a later change of treating consultant on the
 * stay never re-attributes a report already issued.
 */
export async function radiologyContext(orderId: number): Promise<RadiologyRow | null> {
  const [row] = await selectRows().where(eq(radiologyOrder.id, orderId)).limit(1);
  if (!row) return null;
  return { ...row, orderedBy: await consultantAsOf(row.encounter, row.order.orderedAt, row.orderedBy) };
}

export type OpenEncounter = {
  id: number;
  type: string;
  department: string;
  status: string;
  startedAt: Date;
  patientName: string;
  uhid: string;
  age: number;
  sex: string;
  consultantName: string;
};

/**
 * Every encounter still open, newest first — who the department can raise a
 * study against. A closed encounter has been billed and its charges are final,
 * so nothing new may be ordered on it.
 */
export async function openEncounters(): Promise<OpenEncounter[]> {
  return await db
      .select({
        id: encounter.id,
        type: encounter.type,
        department: encounter.department,
        status: encounter.status,
        startedAt: encounter.startedAt,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(encounter.patientId, patient.id))
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .where(isNull(encounter.endedAt))
      .orderBy(desc(encounter.startedAt), desc(encounter.id));
}

/**
 * Who may sign a report. Radiology consultants first where the roster has any;
 * otherwise the whole consultant list, so the field is never empty.
 */
export async function reportingConsultants(): Promise<Consultant[]> {
  const all = await db.select().from(consultant).orderBy(asc(consultant.name));
  const radiologists = all.filter((c) => /radio/i.test(c.department));
  return radiologists.length ? radiologists : all;
}
