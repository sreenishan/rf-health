import { asc, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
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

/** Oldest first — the worklist is worked from the top. */
export function radiologyRows(): RadiologyRow[] {
  return selectRows().orderBy(asc(radiologyOrder.orderedAt), asc(radiologyOrder.id)).all();
}

/** Newest first — a reported study is looked up, not worked through. */
export function reportedRows(): RadiologyRow[] {
  return selectRows()
    .where(eq(radiologyOrder.status, "reported" satisfies RadiologyStage))
    .orderBy(desc(radiologyReport.reportedAt))
    .all();
}

export function radiologyContext(orderId: number): RadiologyRow | null {
  const [row] = selectRows().where(eq(radiologyOrder.id, orderId)).limit(1).all();
  return row ?? null;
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
export function openEncounters(): OpenEncounter[] {
  return db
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
    .orderBy(desc(encounter.startedAt), desc(encounter.id))
    .all();
}

/**
 * Who may sign a report. Radiology consultants first where the roster has any;
 * otherwise the whole consultant list, so the field is never empty.
 */
export function reportingConsultants(): Consultant[] {
  const all = db.select().from(consultant).orderBy(asc(consultant.name)).all();
  const radiologists = all.filter((c) => /radio/i.test(c.department));
  return radiologists.length ? radiologists : all;
}
