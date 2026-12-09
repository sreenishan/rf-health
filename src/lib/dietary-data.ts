import { and, asc, desc, eq, isNull } from "drizzle-orm";
import {
  db,
  appUser,
  admission,
  bed,
  bedOccupancy,
  encounter,
  patient,
  ward,
  dietOrder,
  first,
} from "@/lib/db";
import { alias } from "drizzle-orm/pg-core";

const orderedByUser = alias(appUser, "ordered_by_user");
const discontinuedByUser = alias(appUser, "discontinued_by_user");

/** Current active diet order for a single admission, with orderer name. */
export async function currentDietOrder(admissionId: number) {
  return db
    .select({
      id: dietOrder.id,
      dietType: dietOrder.dietType,
      notes: dietOrder.notes,
      orderedAt: dietOrder.orderedAt,
      orderedByName: orderedByUser.name,
    })
    .from(dietOrder)
    .leftJoin(orderedByUser, eq(dietOrder.orderedBy, orderedByUser.id))
    .where(and(eq(dietOrder.admissionId, admissionId), eq(dietOrder.status, "active")))
    .orderBy(desc(dietOrder.orderedAt))
    .limit(1)
    .then(first);
}

/** Full diet order history for one admission (newest first). */
export async function dietOrderHistory(admissionId: number) {
  return db
    .select({
      id: dietOrder.id,
      dietType: dietOrder.dietType,
      notes: dietOrder.notes,
      status: dietOrder.status,
      orderedAt: dietOrder.orderedAt,
      orderedByName: orderedByUser.name,
      discontinuedAt: dietOrder.discontinuedAt,
      discontinuedByName: discontinuedByUser.name,
    })
    .from(dietOrder)
    .leftJoin(orderedByUser, eq(dietOrder.orderedBy, orderedByUser.id))
    .leftJoin(discontinuedByUser, eq(dietOrder.discontinuedBy, discontinuedByUser.id))
    .where(eq(dietOrder.admissionId, admissionId))
    .orderBy(desc(dietOrder.orderedAt));
}

/** Kitchen view: all current inpatients with their active diet order (or null). */
export async function kitchenDietList() {
  const inpatients = await db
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

  if (inpatients.length === 0) return [];

  const admissionIds = inpatients.map((r) => r.admissionId);

  // Active diet orders for all current admissions
  const diets = await db
    .select({
      admissionId: dietOrder.admissionId,
      dietType: dietOrder.dietType,
      notes: dietOrder.notes,
      orderedAt: dietOrder.orderedAt,
      orderedByName: orderedByUser.name,
    })
    .from(dietOrder)
    .leftJoin(orderedByUser, eq(dietOrder.orderedBy, orderedByUser.id))
    .where(and(eq(dietOrder.status, "active")));

  const dietMap = new Map(
    diets
      .filter((d) => admissionIds.includes(d.admissionId))
      .map((d) => [d.admissionId, d])
  );

  return inpatients.map((ip) => ({
    ...ip,
    diet: dietMap.get(ip.admissionId) ?? null,
  }));
}

export type KitchenDietRow = Awaited<ReturnType<typeof kitchenDietList>>[number];
export type DietOrderHistoryRow = Awaited<ReturnType<typeof dietOrderHistory>>[number];
