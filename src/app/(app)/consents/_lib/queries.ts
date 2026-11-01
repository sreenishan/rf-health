import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  appUser,
  consentEvent,
  consultant,
  db,
  first,
  generalConsent,
  procedureConsent,
  reportDeliveryConsent,
  surgery,
  valuablesDeclaration,
  valuablesItem,
  type GeneralConsent,
  type ProcedureConsent,
  type ReportDeliveryConsent,
  type ValuablesDeclaration,
} from "@/lib/db";
import {
  effectiveStatus,
  procedureChanged,
  procedureShownStatus,
  scopeCovers,
  type DeliveryMethod,
  type EffectiveStatus,
  type ProcedureShown,
} from "@/lib/consents";

/**
 * Reads for the consent screens (general and procedure) and the valuables
 * declarations (Phase 4) and the report delivery consents (Phase 7): the patient record's
 * Consents & History tab, each consent's own screen and its printed form, and
 * the surgery record's Consent panel. Every caller
 * has checked the role first (canViewConsents / requirePageAccess); nothing
 * here decides access.
 */

const creator = alias(appUser, "consent_creator");
const attester = alias(appUser, "consent_attester");
const decider = alias(appUser, "consent_decider");
const revoker = alias(appUser, "consent_revoker");

export type GeneralConsentView = GeneralConsent & {
  effective: EffectiveStatus;
  createdByName: string | null;
  attestedByName: string | null;
  decidedByName: string | null;
  revokedByName: string | null;
  /** The newer consent that names this one in supersedes_id, if any. */
  successorId: number | null;
};

function base() {
  return db
    .select({
      row: generalConsent,
      createdByName: creator.name,
      attestedByName: attester.name,
      decidedByName: decider.name,
      revokedByName: revoker.name,
    })
    .from(generalConsent)
    .leftJoin(creator, eq(creator.id, generalConsent.createdBy))
    .leftJoin(attester, eq(attester.id, generalConsent.attestedBy))
    .leftJoin(decider, eq(decider.id, generalConsent.decidedBy))
    .leftJoin(revoker, eq(revoker.id, generalConsent.revokedBy));
}

type BaseRow = Awaited<ReturnType<typeof base>>[number];

function view(r: BaseRow, successors: Map<number, number>, now: Date): GeneralConsentView {
  return {
    ...r.row,
    effective: effectiveStatus(r.row, now),
    createdByName: r.createdByName,
    attestedByName: r.attestedByName,
    decidedByName: r.decidedByName,
    revokedByName: r.revokedByName,
    successorId: successors.get(r.row.id) ?? null,
  };
}

/** Every general consent of a patient, newest first. */
export async function generalConsentsOf(patientId: number, now: Date = new Date()): Promise<GeneralConsentView[]> {
  const rows = await base()
    .where(eq(generalConsent.patientId, patientId))
    .orderBy(desc(generalConsent.createdAt), desc(generalConsent.id));
  const successors = new Map<number, number>();
  for (const r of rows) if (r.row.supersedesId) successors.set(r.row.supersedesId, r.row.id);
  return rows.map((r) => view(r, successors, now));
}

/** One general consent, or undefined when no row has that id. */
export async function generalConsentById(id: number, now: Date = new Date()): Promise<GeneralConsentView | undefined> {
  const r = await base().where(eq(generalConsent.id, id)).then(first);
  if (!r) return undefined;
  const next = await db
    .select({ id: generalConsent.id })
    .from(generalConsent)
    .where(eq(generalConsent.supersedesId, id))
    .then(first);
  return view(r, new Map(next ? [[id, next.id]] : []), now);
}

export type ConsentEventView = {
  id: number;
  event: string;
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  at: Date;
  byName: string | null;
};

/** A consent's history, oldest first. */
function eventsWhere(where: ReturnType<typeof eq>): Promise<ConsentEventView[]> {
  return db
    .select({
      id: consentEvent.id,
      event: consentEvent.event,
      fromStatus: consentEvent.fromStatus,
      toStatus: consentEvent.toStatus,
      reason: consentEvent.reason,
      at: consentEvent.at,
      byName: appUser.name,
    })
    .from(consentEvent)
    .leftJoin(appUser, eq(appUser.id, consentEvent.byUser))
    .where(where)
    .orderBy(asc(consentEvent.at), asc(consentEvent.id));
}

/** A general consent's history, oldest first. */
export function generalConsentEvents(id: number): Promise<ConsentEventView[]> {
  return eventsWhere(eq(consentEvent.generalConsentId, id));
}

/** A procedure consent's history, oldest first. */
export function procedureConsentEvents(id: number): Promise<ConsentEventView[]> {
  return eventsWhere(eq(consentEvent.procedureConsentId, id));
}

/* ── Procedure consents (Phase 3) ───────────────────────────────────────── */

const pcCreator = alias(appUser, "pc_creator");
const pcDoctor = alias(appUser, "pc_doctor");
const pcDoctorConsultant = alias(consultant, "pc_doctor_consultant");
const pcSurgeon = alias(consultant, "pc_surgeon");
const pcAttester = alias(appUser, "pc_attester");
const pcDecider = alias(appUser, "pc_decider");
const pcRevoker = alias(appUser, "pc_revoker");

export type ProcedureConsentView = ProcedureConsent & {
  /** What it shows now, read against its surgery (used, surgery cancelled, expired...). */
  shown: ProcedureShown;
  /** The surgery's procedure is no longer the one the consent was written for: new consent needed. */
  changed: boolean;
  surgery: {
    id: number;
    status: string;
    procedureName: string;
    surgeonId: number;
    surgeonName: string | null;
    scheduledAt: Date | null;
    statusAt: Date | null;
  };
  createdByName: string | null;
  doctorName: string | null;
  /** The doctor's consultant name, qualification and registration number, as SignatureBlock prints them. */
  doctorConsultant: { name: string; qualification: string; regNo: string; department: string } | null;
  attestedByName: string | null;
  decidedByName: string | null;
  revokedByName: string | null;
  successorId: number | null;
};

function pcBase() {
  return db
    .select({
      row: procedureConsent,
      sStatus: surgery.status,
      sProcedure: surgery.procedureName,
      sSurgeonId: surgery.surgeonId,
      sScheduledAt: surgery.scheduledAt,
      sStatusAt: surgery.statusAt,
      surgeonName: pcSurgeon.name,
      createdByName: pcCreator.name,
      doctorName: pcDoctor.name,
      dcName: pcDoctorConsultant.name,
      dcQualification: pcDoctorConsultant.qualification,
      dcRegNo: pcDoctorConsultant.regNo,
      dcDepartment: pcDoctorConsultant.department,
      attestedByName: pcAttester.name,
      decidedByName: pcDecider.name,
      revokedByName: pcRevoker.name,
    })
    .from(procedureConsent)
    .innerJoin(surgery, eq(surgery.id, procedureConsent.surgeryId))
    .leftJoin(pcSurgeon, eq(pcSurgeon.id, surgery.surgeonId))
    .leftJoin(pcCreator, eq(pcCreator.id, procedureConsent.createdBy))
    .leftJoin(pcDoctor, eq(pcDoctor.id, procedureConsent.doctorUserId))
    .leftJoin(pcDoctorConsultant, eq(pcDoctorConsultant.id, pcDoctor.consultantId))
    .leftJoin(pcAttester, eq(pcAttester.id, procedureConsent.attestedBy))
    .leftJoin(pcDecider, eq(pcDecider.id, procedureConsent.decidedBy))
    .leftJoin(pcRevoker, eq(pcRevoker.id, procedureConsent.revokedBy));
}

type PcRow = Awaited<ReturnType<typeof pcBase>>[number];

function pcView(r: PcRow, successors: Map<number, number>, now: Date): ProcedureConsentView {
  const s = { status: r.sStatus, procedureName: r.sProcedure };
  return {
    ...r.row,
    shown: procedureShownStatus(r.row, s, now),
    changed: procedureChanged(r.row, s),
    surgery: {
      id: r.row.surgeryId,
      status: r.sStatus,
      procedureName: r.sProcedure,
      surgeonId: r.sSurgeonId,
      surgeonName: r.surgeonName,
      scheduledAt: r.sScheduledAt,
      statusAt: r.sStatusAt,
    },
    createdByName: r.createdByName,
    doctorName: r.doctorName,
    doctorConsultant: r.dcName
      ? { name: r.dcName, qualification: r.dcQualification ?? "", regNo: r.dcRegNo ?? "", department: r.dcDepartment ?? "" }
      : null,
    attestedByName: r.attestedByName,
    decidedByName: r.decidedByName,
    revokedByName: r.revokedByName,
    successorId: successors.get(r.row.id) ?? null,
  };
}

function successorsOf(rows: PcRow[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of rows) if (r.row.supersedesId) m.set(r.row.supersedesId, r.row.id);
  return m;
}

/** Every procedure consent of a patient, newest first. */
export async function procedureConsentsOf(patientId: number, now: Date = new Date()): Promise<ProcedureConsentView[]> {
  const rows = await pcBase()
    .where(eq(procedureConsent.patientId, patientId))
    .orderBy(desc(procedureConsent.createdAt), desc(procedureConsent.id));
  const successors = successorsOf(rows);
  return rows.map((r) => pcView(r, successors, now));
}

/** Every procedure consent of one surgery, newest first (the latest decides what the surgery shows). */
export async function procedureConsentsForSurgery(surgeryId: number, now: Date = new Date()): Promise<ProcedureConsentView[]> {
  const rows = await pcBase()
    .where(eq(procedureConsent.surgeryId, surgeryId))
    .orderBy(desc(procedureConsent.createdAt), desc(procedureConsent.id));
  const successors = successorsOf(rows);
  return rows.map((r) => pcView(r, successors, now));
}

/** One procedure consent, or undefined when no row has that id. */
export async function procedureConsentById(id: number, now: Date = new Date()): Promise<ProcedureConsentView | undefined> {
  const r = await pcBase().where(eq(procedureConsent.id, id)).then(first);
  if (!r) return undefined;
  const next = await db
    .select({ id: procedureConsent.id })
    .from(procedureConsent)
    .where(eq(procedureConsent.supersedesId, id))
    .then(first);
  return pcView(r, new Map(next ? [[id, next.id]] : []), now);
}

/* ── Valuables declarations (Phase 4) ───────────────────────────────────── */

const vdCreator = alias(appUser, "vd_creator");
const vdAttester = alias(appUser, "vd_attester");
const vdVoider = alias(appUser, "vd_voider");
const viCustodian = alias(appUser, "vi_custodian");
const viReturner = alias(appUser, "vi_returner");

export type ValuablesItemView = {
  id: number;
  itemType: (typeof valuablesItem.$inferSelect)["itemType"];
  description: string;
  quantity: number;
  disposition: (typeof valuablesItem.$inferSelect)["disposition"];
  receiverName: string | null;
  receiverRelationship: string | null;
  receiverPhone: string | null;
  custodianName: string | null;
  returnedAt: Date | null;
  returnedTo: string | null;
  returnedByName: string | null;
};

export type ValuablesView = ValuablesDeclaration & {
  createdByName: string | null;
  attestedByName: string | null;
  voidedByName: string | null;
  items: ValuablesItemView[];
};

function vdBase() {
  return db
    .select({ row: valuablesDeclaration, createdByName: vdCreator.name, attestedByName: vdAttester.name, voidedByName: vdVoider.name })
    .from(valuablesDeclaration)
    .leftJoin(vdCreator, eq(vdCreator.id, valuablesDeclaration.createdBy))
    .leftJoin(vdAttester, eq(vdAttester.id, valuablesDeclaration.attestedBy))
    .leftJoin(vdVoider, eq(vdVoider.id, valuablesDeclaration.voidedBy));
}

/** The items of these declarations, in the order they were listed, by declaration. */
async function itemsOf(ids: number[]): Promise<Map<number, ValuablesItemView[]>> {
  const out = new Map<number, ValuablesItemView[]>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({
      declarationId: valuablesItem.declarationId,
      id: valuablesItem.id,
      itemType: valuablesItem.itemType,
      description: valuablesItem.description,
      quantity: valuablesItem.quantity,
      disposition: valuablesItem.disposition,
      receiverName: valuablesItem.receiverName,
      receiverRelationship: valuablesItem.receiverRelationship,
      receiverPhone: valuablesItem.receiverPhone,
      custodianName: viCustodian.name,
      returnedAt: valuablesItem.returnedAt,
      returnedTo: valuablesItem.returnedTo,
      returnedByName: viReturner.name,
    })
    .from(valuablesItem)
    .leftJoin(viCustodian, eq(viCustodian.id, valuablesItem.custodianUserId))
    .leftJoin(viReturner, eq(viReturner.id, valuablesItem.returnedBy))
    .where(inArray(valuablesItem.declarationId, ids))
    .orderBy(asc(valuablesItem.declarationId), asc(valuablesItem.id));
  for (const { declarationId, ...item } of rows) {
    const list = out.get(declarationId) ?? [];
    list.push(item);
    out.set(declarationId, list);
  }
  return out;
}

/** Every valuables declaration of a patient, newest first, with its items. */
export async function valuablesOf(patientId: number): Promise<ValuablesView[]> {
  const rows = await vdBase()
    .where(eq(valuablesDeclaration.patientId, patientId))
    .orderBy(desc(valuablesDeclaration.createdAt), desc(valuablesDeclaration.id));
  const items = await itemsOf(rows.map((r) => r.row.id));
  return rows.map((r) => ({
    ...r.row,
    createdByName: r.createdByName,
    attestedByName: r.attestedByName,
    voidedByName: r.voidedByName,
    items: items.get(r.row.id) ?? [],
  }));
}

/** One valuables declaration with its items, or undefined when no row has that id. */
export async function valuablesById(id: number): Promise<ValuablesView | undefined> {
  const r = await vdBase().where(eq(valuablesDeclaration.id, id)).then(first);
  if (!r) return undefined;
  const items = await itemsOf([id]);
  return { ...r.row, createdByName: r.createdByName, attestedByName: r.attestedByName, voidedByName: r.voidedByName, items: items.get(id) ?? [] };
}

/* ── Report delivery consents (Phase 7) ─────────────────────────────────── */

const rdCreator = alias(appUser, "rd_creator");
const rdAttester = alias(appUser, "rd_attester");
const rdRevoker = alias(appUser, "rd_revoker");

export type ReportDeliveryView = ReportDeliveryConsent & {
  createdByName: string | null;
  attestedByName: string | null;
  revokedByName: string | null;
};

function rdBase() {
  return db
    .select({ row: reportDeliveryConsent, createdByName: rdCreator.name, attestedByName: rdAttester.name, revokedByName: rdRevoker.name })
    .from(reportDeliveryConsent)
    .leftJoin(rdCreator, eq(rdCreator.id, reportDeliveryConsent.createdBy))
    .leftJoin(rdAttester, eq(rdAttester.id, reportDeliveryConsent.attestedBy))
    .leftJoin(rdRevoker, eq(rdRevoker.id, reportDeliveryConsent.revokedBy));
}

type RdRow = Awaited<ReturnType<typeof rdBase>>[number];

function rdView(r: RdRow): ReportDeliveryView {
  return { ...r.row, createdByName: r.createdByName, attestedByName: r.attestedByName, revokedByName: r.revokedByName };
}

/** Every report delivery consent of a patient, newest first. */
export async function reportDeliveryOf(patientId: number): Promise<ReportDeliveryView[]> {
  const rows = await rdBase()
    .where(eq(reportDeliveryConsent.patientId, patientId))
    .orderBy(desc(reportDeliveryConsent.createdAt), desc(reportDeliveryConsent.id));
  return rows.map(rdView);
}

/** One report delivery consent, or undefined when no row has that id. */
export async function reportDeliveryById(id: number): Promise<ReportDeliveryView | undefined> {
  const r = await rdBase().where(eq(reportDeliveryConsent.id, id)).then(first);
  return r ? rdView(r) : undefined;
}

/**
 * The method on record for a patient's laboratory or imaging report, from the
 * active consent covering it ("all" covers both), or null when none is: the
 * order screen shows the method only (B5: the laboratory and radiology see no
 * name, number or signature).
 */
export async function deliveryMethodFor(patientId: number, kind: "lab" | "radiology"): Promise<DeliveryMethod | null> {
  const rows = await db
    .select({ scope: reportDeliveryConsent.scope, method: reportDeliveryConsent.method })
    .from(reportDeliveryConsent)
    .where(and(eq(reportDeliveryConsent.patientId, patientId), eq(reportDeliveryConsent.status, "active")));
  return rows.find((r) => scopeCovers(r.scope, kind))?.method ?? null;
}
