import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  admission,
  appUser,
  bed,
  bedOccupancy,
  consultant,
  db,
  drug,
  drugBatch,
  encounter,
  medicineRequest,
  patient,
  triage,
  ward,
  wardIndent,
  wardStock,
  wardStockUse,
  first,
  type Drug,
  type MedicineRequest,
} from "@/lib/db";
import { toStockBatch, type StockBatch } from "@/app/(app)/pharmacy/_lib/batches";
import { OPEN_REQUEST_STATUSES, wholeQtyBatch, worklistOrder, type RequestSource } from "@/lib/medicine-request";

/**
 * The reads behind the medicine request and ward stock screens and actions
 * (hospital feedback step 4, migration 0024). `reader`: a transaction to read
 * inside it (the actions' checks), else the database.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Tx, "select">;

/**
 * Where a request for this visit comes from, or null when none may be raised
 * on it: an inpatient stay's encounter is a ward request (with its admission
 * and the ward of the bed the patient is in now, if any), a casualty visit
 * (one with a triage) a casualty request. Any other visit (an OPD visit) is
 * not one Pharmacy takes requests for: its medicines are prescribed and
 * dispensed at the counter.
 */
export type RequestContext = {
  encounterId: number;
  encounterStatus: string;
  patientId: number;
  consultantId: number;
  source: RequestSource;
  admissionId: number | null;
  /** The stay has been discharged: nothing more is raised on it. */
  stayEnded: boolean;
  wardId: number | null;
  wardName: string | null;
  bedNumber: string | null;
};

export async function requestContext(encounterId: number, reader: Reader = db): Promise<RequestContext | null> {
  const enc = await reader
    .select({ id: encounter.id, status: encounter.status, patientId: encounter.patientId, consultantId: encounter.consultantId })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .then(first);
  if (!enc) return null;
  const stay = await reader
    .select({ id: admission.id, dischargedAt: admission.dischargedAt })
    .from(admission)
    .where(eq(admission.encounterId, encounterId))
    .orderBy(desc(admission.admittedAt), desc(admission.id))
    .then(first);
  const base = { encounterId: enc.id, encounterStatus: enc.status, patientId: enc.patientId, consultantId: enc.consultantId };
  if (stay) {
    const place = await reader
      .select({ wardId: ward.id, wardName: ward.name, bedNumber: bed.bedNumber })
      .from(bedOccupancy)
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(and(eq(bedOccupancy.admissionId, stay.id), isNull(bedOccupancy.toTs)))
      .then(first);
    return {
      ...base,
      source: "ward",
      admissionId: stay.id,
      stayEnded: !!stay.dischargedAt,
      wardId: place?.wardId ?? null,
      wardName: place?.wardName ?? null,
      bedNumber: place?.bedNumber ?? null,
    };
  }
  const tri = await reader.select({ id: triage.id }).from(triage).where(eq(triage.encounterId, encounterId)).then(first);
  if (!tri) return null;
  return { ...base, source: "casualty", admissionId: null, stayEnded: false, wardId: null, wardName: null, bedNumber: null };
}

const requestedByUser = alias(appUser, "requested_by_user");
const readyByUser = alias(appUser, "ready_by_user");
const issuedByUser = alias(appUser, "issued_by_user");
const closedByUser = alias(appUser, "not_available_by_user");

export type RequestRow = {
  request: MedicineRequest;
  drug: Drug;
  patientId: number;
  patientName: string;
  uhid: string;
  wardName: string | null;
  orderingDoctor: string;
  requestedByName: string;
  readyByName: string | null;
  issuedByName: string | null;
  notAvailableByName: string | null;
};

async function requestRows(where: ReturnType<typeof and>): Promise<RequestRow[]> {
  const rows = await db
    .select({
      request: medicineRequest,
      drug,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      wardName: ward.name,
      orderingDoctor: consultant.name,
      requestedByName: requestedByUser.name,
      readyByName: readyByUser.name,
      issuedByName: issuedByUser.name,
      notAvailableByName: closedByUser.name,
    })
    .from(medicineRequest)
    .innerJoin(drug, eq(drug.id, medicineRequest.drugId))
    .innerJoin(encounter, eq(encounter.id, medicineRequest.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, medicineRequest.orderingConsultantId))
    .innerJoin(requestedByUser, eq(requestedByUser.id, medicineRequest.requestedBy))
    .leftJoin(readyByUser, eq(readyByUser.id, medicineRequest.readyBy))
    .leftJoin(issuedByUser, eq(issuedByUser.id, medicineRequest.issuedBy))
    .leftJoin(closedByUser, eq(closedByUser.id, medicineRequest.notAvailableBy))
    .leftJoin(ward, eq(ward.id, medicineRequest.wardId))
    .where(where)
    .orderBy(desc(medicineRequest.requestedAt), desc(medicineRequest.id));
  return rows;
}

/** One visit's requests, newest first. */
export async function requestsForEncounter(encounterId: number): Promise<RequestRow[]> {
  return await requestRows(and(eq(medicineRequest.encounterId, encounterId)));
}

/** The open requests (requested or ready) and those closed since `since`, newest first. */
export async function requestsOpenOrSince(since: Date): Promise<RequestRow[]> {
  return await requestRows(
    and(or(inArray(medicineRequest.status, [...OPEN_REQUEST_STATUSES]), gte(medicineRequest.requestedAt, since)))
  );
}

export type WorklistRequest = RequestRow & {
  /** The batch it would be issued from: the first in-date batch holding the whole quantity. */
  batch: StockBatch | null;
  /** In-date units of the drug in the store. */
  onHand: number;
};

/** Pharmacy's worklist: the open requests, STAT first, then Urgent, then Routine, oldest first. */
export async function pharmacyWorklist(now: Date): Promise<WorklistRequest[]> {
  const open = await requestRows(and(inArray(medicineRequest.status, [...OPEN_REQUEST_STATUSES])));
  const drugIds = [...new Set(open.map((r) => r.drug.id))];
  const batches = drugIds.length
    ? (await db.select().from(drugBatch).where(inArray(drugBatch.drugId, drugIds)).orderBy(asc(drugBatch.expiryAt), asc(drugBatch.id))).map(
        (b) => toStockBatch(b, now)
      )
    : [];
  return open
    .map((r) => {
      const mine = batches.filter((b) => b.drugId === r.drug.id);
      return {
        ...r,
        batch: wholeQtyBatch(mine, r.request.qty),
        onHand: mine.filter((b) => b.state !== "expired").reduce((n, b) => n + b.qtyOnHand, 0),
      };
    })
    .sort((a, b) => worklistOrder({ ...a.request }, { ...b.request }));
}

/* ── Ward stock ─────────────────────────────────────────────────────────── */

export type WardStockRow = {
  id: number;
  drug: Drug;
  qtyOnHand: number;
  minLevel: number;
  updatedAt: Date;
  /** The ward's open top-up indent for this item, if one is waiting on the store. */
  openIndent: { id: number; qtyRequested: number; requestedAt: Date } | null;
};

/** A ward's stock list, by drug name, with any open top-up indent. */
export async function wardStockList(wardId: number): Promise<WardStockRow[]> {
  const rows = await db
    .select({ stock: wardStock, drug })
    .from(wardStock)
    .innerJoin(drug, eq(drug.id, wardStock.drugId))
    .where(eq(wardStock.wardId, wardId))
    .orderBy(asc(drug.name), asc(drug.id));
  const indents = await db
    .select()
    .from(wardIndent)
    .where(and(eq(wardIndent.wardId, wardId), eq(wardIndent.status, "requested")))
    .orderBy(asc(wardIndent.requestedAt));
  return rows.map((r) => {
    const open = indents.find((i) => i.drugId === r.drug.id);
    return {
      id: r.stock.id,
      drug: r.drug,
      qtyOnHand: r.stock.qtyOnHand,
      minLevel: r.stock.minLevel,
      updatedAt: r.stock.updatedAt,
      openIndent: open ? { id: open.id, qtyRequested: open.qtyRequested, requestedAt: open.requestedAt } : null,
    };
  });
}

export type WardPatient = {
  admissionId: number;
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  bedNumber: string;
};

/** The patients in a bed of this ward now (an open stay), by bed. */
export async function wardPatients(wardId: number, reader: Reader = db): Promise<WardPatient[]> {
  return await reader
    .select({
      admissionId: admission.id,
      encounterId: admission.encounterId,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      bedNumber: bed.bedNumber,
    })
    .from(bedOccupancy)
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(and(eq(bed.wardId, wardId), isNull(bedOccupancy.toTs), isNull(admission.dischargedAt)))
    .orderBy(asc(bed.bedNumber));
}

export type WardStockUseRow = {
  id: number;
  drug: Drug;
  qty: number;
  amount: number;
  givenAt: Date;
  givenByName: string;
  patientId: number;
  patientName: string;
  uhid: string;
};

/** The doses given from a ward's stock, newest first. */
export async function wardStockUses(wardId: number, limit = 25): Promise<WardStockUseRow[]> {
  return await db
    .select({
      id: wardStockUse.id,
      drug,
      qty: wardStockUse.qty,
      amount: wardStockUse.amount,
      givenAt: wardStockUse.givenAt,
      givenByName: appUser.name,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
    })
    .from(wardStockUse)
    .innerJoin(drug, eq(drug.id, wardStockUse.drugId))
    .innerJoin(appUser, eq(appUser.id, wardStockUse.givenBy))
    .innerJoin(encounter, eq(encounter.id, wardStockUse.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(wardStockUse.wardId, wardId))
    .orderBy(desc(wardStockUse.givenAt), desc(wardStockUse.id))
    .limit(limit);
}

/** Per ward, how many of its stock items are below their minimum (the ward picker's flag). */
export async function wardsBelowMinimum(): Promise<Map<number, number>> {
  const rows = await db.select({ wardId: wardStock.wardId, qty: wardStock.qtyOnHand, min: wardStock.minLevel }).from(wardStock);
  const out = new Map<number, number>();
  for (const r of rows) if (r.qty < r.min) out.set(r.wardId, (out.get(r.wardId) ?? 0) + 1);
  return out;
}

export type InpatientForRequest = WardPatient & { wardId: number; wardName: string };

/** Every patient in a bed now (an open stay), by ward then bed: who a ward request may be raised for. */
export async function inpatientsInBeds(): Promise<InpatientForRequest[]> {
  return await db
    .select({
      admissionId: admission.id,
      encounterId: admission.encounterId,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      bedNumber: bed.bedNumber,
      wardId: ward.id,
      wardName: ward.name,
    })
    .from(bedOccupancy)
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(and(isNull(bedOccupancy.toTs), isNull(admission.dischargedAt)))
    .orderBy(asc(ward.id), asc(bed.bedNumber));
}
