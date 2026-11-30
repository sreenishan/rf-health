import { asc, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db,
  appUser,
  consultant,
  encounter,
  patient,
  radiologyAddendum,
  radiologyOrder,
  radiologyReport,
  type Consultant,
  type Encounter,
  type Patient,
  type RadiologyAddendum,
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
/** The doctor's login that ordered the study (radiology_order.ordered_by, from 0018). */
const orderer = alias(appUser, "orderer");

export type RadiologyRow = {
  order: RadiologyOrder;
  patient: Patient;
  encounter: Encounter;
  /**
   * The visit's consultant now. A screen that names who asked uses
   * `orderedByName`, or the consultant as of the order's time
   * (consultantAsOf; radiologyContext already resolves it).
   */
  orderedBy: Consultant;
  report: RadiologyReport | null;
  reportedBy: Consultant | null;
  /** The ordering doctor's login (from 0018); null on an older order and on a study the desk raised. */
  orderedByName: string | null;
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
      orderedByName: orderer.name,
    })
    .from(radiologyOrder)
    .innerJoin(encounter, eq(radiologyOrder.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
    .leftJoin(radiologyReport, eq(radiologyReport.radiologyOrderId, radiologyOrder.id))
    .leftJoin(radiologist, eq(radiologyReport.reportedBy, radiologist.id))
    .leftJoin(orderer, eq(orderer.id, radiologyOrder.orderedBy));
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

/** Oldest first — the worklist is worked from the top. With a patient, only that patient's studies are read (1.2e). */
export async function radiologyRows(opts: { patientId?: number } = {}): Promise<RadiologyRow[]> {
  return await selectRows()
    .where(opts.patientId ? eq(patient.id, opts.patientId) : undefined)
    .orderBy(asc(radiologyOrder.orderedAt), asc(radiologyOrder.id));
}

/** Newest first — a reported study is looked up, not worked through. */
export async function reportedRows(): Promise<RadiologyRow[]> {
  return await selectRows()
      .where(eq(radiologyOrder.status, "reported" satisfies RadiologyStage))
      .orderBy(desc(radiologyReport.reportedAt), desc(radiologyOrder.id));
}

export type RadiologyContext = RadiologyRow & { addenda: AddendumView[] };

/**
 * One study with its report and every addendum to it, oldest first, for its
 * screen and its printed report. `orderedBy` is the referring consultant: the
 * one treating the patient when the study was ordered (`consultantAsOf`), so a
 * later change of treating consultant on the stay never re-attributes a report
 * already issued.
 */
export async function radiologyContext(orderId: number): Promise<RadiologyContext | null> {
  const [row] = await selectRows().where(eq(radiologyOrder.id, orderId)).limit(1);
  if (!row) return null;
  return {
    ...row,
    orderedBy: await consultantAsOf(row.encounter, row.order.orderedAt, row.orderedBy),
    addenda: (await addendaFor([orderId])).get(orderId) ?? [],
  };
}
/** An addendum with the radiologist who signed it and the login that entered it. */
export type AddendumView = RadiologyAddendum & { signer: Consultant | null; recordedByName: string | null };

/**
 * The addenda to each of these studies' signed reports (GAP-008), oldest first,
 * each with its signer. A study with none is absent.
 */
export async function addendaFor(orderIds: number[]): Promise<Map<number, AddendumView[]>> {
  const out = new Map<number, AddendumView[]>();
  if (orderIds.length === 0) return out;
  const rows = await db
      .select({ addendum: radiologyAddendum, signer: consultant, recordedByName: appUser.name })
      .from(radiologyAddendum)
      .leftJoin(consultant, eq(consultant.id, radiologyAddendum.signedBy))
      .leftJoin(appUser, eq(appUser.id, radiologyAddendum.recordedBy))
      .where(inArray(radiologyAddendum.radiologyOrderId, orderIds))
      .orderBy(asc(radiologyAddendum.signedAt), asc(radiologyAddendum.id));
  for (const r of rows) {
    const id = r.addendum.radiologyOrderId;
    out.set(id, [...(out.get(id) ?? []), { ...r.addendum, signer: r.signer, recordedByName: r.recordedByName }]);
  }
  return out;
}

/** A study given an addendum, for the doctor's alerts. */
export type AddendumNotice = {
  orderId: number;
  studyName: string;
  patientId: number;
  patientName: string;
  uhid: string;
  /** The consultant of the visit the study was ordered on: the doctor alerted. */
  consultantId: number;
  /** The latest addendum, and how many were added since `since`. */
  at: Date;
  count: number;
  reason: string;
  signerName: string | null;
};

/** Every study given an addendum since `since`, one per study, the latest first. */
export async function addendumNotices(since: Date): Promise<AddendumNotice[]> {
  const rows = await db
      .select({
        orderId: radiologyOrder.id,
        studyName: radiologyOrder.studyName,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        consultantId: encounter.consultantId,
        at: radiologyAddendum.signedAt,
        reason: radiologyAddendum.reason,
        signerName: consultant.name,
      })
      .from(radiologyAddendum)
      .innerJoin(radiologyOrder, eq(radiologyOrder.id, radiologyAddendum.radiologyOrderId))
      .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(consultant, eq(consultant.id, radiologyAddendum.signedBy))
      .where(gte(radiologyAddendum.signedAt, since))
      .orderBy(desc(radiologyAddendum.signedAt), desc(radiologyAddendum.id));
  const byOrder = new Map<number, AddendumNotice>();
  for (const r of rows) {
    const seen = byOrder.get(r.orderId);
    if (seen) seen.count += 1;
    else byOrder.set(r.orderId, { ...r, count: 1 });
  }
  return [...byOrder.values()];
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
