import "server-only";
import { and, asc, eq, gte, ilike, lt, gt, sql, type SQL } from "drizzle-orm";
import { db, drug, drugBatch, ward, wardStock } from "@/lib/db";
import { EXPIRY_WARNING_DAYS } from "@/app/(app)/pharmacy/_lib/batches";

/**
 * Reads for the Inventory Overview (hospital feedback step 5c, owner approval
 * 18 Nov 2026, design note section 2): management's read-only view of the
 * pharmacy store and the wards' stock. Nothing here writes. The sums are made
 * in SQL, one row per drug or per batch that needs attention, never every
 * batch loaded into the page.
 *
 * The rules are the pharmacy's own (pharmacy/_lib/batches, summariseDrug), so
 * this screen and Stock on Hand never disagree:
 *  - a batch is expired once its expiry is before `now`; expired quantity is
 *    not stock on hand, it can never be issued;
 *  - a batch is near expiry when it is in date and at most
 *    EXPIRY_WARNING_DAYS (90) whole days from `now` (batchState: days =
 *    floor((expiry - now) / 1 day) <= 90, so expiry < now + 91 days);
 *  - a drug is below its reorder level when its in-date stock is under
 *    `drug.reorder_level`;
 *  - value is quantity × `drug.unit_rate`, the selling rate in whole rupees
 *    (the system holds no purchase price).
 */

const DAY_MS = 86_400_000;

export type InventoryFilter = {
  /** Part of the drug's name, any case. */
  q?: string;
  /** One drug-master form ("Tablet", "Injection"...), exactly. */
  form?: string;
};

/** The near-expiry window's end: a batch expiring before it (and not before `now`) is near expiry. */
export function nearExpiryEnd(now: Date): Date {
  return new Date(now.getTime() + (EXPIRY_WARNING_DAYS + 1) * DAY_MS);
}

function drugConds(f: InventoryFilter): SQL[] {
  const conds: SQL[] = [];
  // A typed % or _ would be a wildcard; the name filter is plain text.
  const term = f.q?.trim().replace(/[%_\\]/g, "");
  if (term) conds.push(ilike(drug.name, `%${term}%`));
  if (f.form) conds.push(eq(drug.form, f.form));
  return conds;
}

export type InventoryDrugRow = {
  id: number;
  name: string;
  form: string;
  strength: string | null;
  unitRate: number;
  reorderLevel: number;
  /** In-date units (expired batches excluded). */
  onHand: number;
  /** In-date units valued at the unit rate, whole rupees. */
  value: number;
  /** In-date units within the near-expiry window (part of onHand). */
  nearExpiryQty: number;
  /** Units still on the shelf in expired batches (not part of onHand). */
  expiredQty: number;
};

/** Every drug in the master (filtered), alphabetically, with its stock summed in SQL. */
export async function inventoryByDrug(f: InventoryFilter, now: Date): Promise<InventoryDrugRow[]> {
  const inDate = gte(drugBatch.expiryAt, now);
  const expired = lt(drugBatch.expiryAt, now);
  const near = and(inDate, lt(drugBatch.expiryAt, nearExpiryEnd(now)));
  const conds = drugConds(f);
  const rows = await db
    .select({
      id: drug.id,
      name: drug.name,
      form: drug.form,
      strength: drug.strength,
      unitRate: drug.unitRate,
      reorderLevel: drug.reorderLevel,
      onHand: sql<number>`coalesce(sum(${drugBatch.qtyOnHand}) filter (where ${inDate}), 0)`.mapWith(Number),
      nearExpiryQty: sql<number>`coalesce(sum(${drugBatch.qtyOnHand}) filter (where ${near}), 0)`.mapWith(Number),
      expiredQty: sql<number>`coalesce(sum(${drugBatch.qtyOnHand}) filter (where ${expired}), 0)`.mapWith(Number),
    })
    .from(drug)
    .leftJoin(drugBatch, eq(drugBatch.drugId, drug.id))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(drug.id)
    .orderBy(asc(drug.name), asc(drug.id));
  return rows.map((r) => ({ ...r, value: r.onHand * r.unitRate }));
}

export type InventoryBatchRow = {
  batchId: number;
  batchNo: string;
  expiryAt: Date;
  qtyOnHand: number;
  drugId: number;
  name: string;
  form: string;
  strength: string | null;
  unitRate: number;
};

/**
 * The batches still holding stock that expire before the near-expiry window
 * ends: those already expired and those near expiry, nearest expiry first.
 * The page splits them at `now`.
 */
export async function batchesNeedingAttention(f: InventoryFilter, now: Date): Promise<InventoryBatchRow[]> {
  return db
    .select({
      batchId: drugBatch.id,
      batchNo: drugBatch.batchNo,
      expiryAt: drugBatch.expiryAt,
      qtyOnHand: drugBatch.qtyOnHand,
      drugId: drug.id,
      name: drug.name,
      form: drug.form,
      strength: drug.strength,
      unitRate: drug.unitRate,
    })
    .from(drugBatch)
    .innerJoin(drug, eq(drug.id, drugBatch.drugId))
    .where(and(gt(drugBatch.qtyOnHand, 0), lt(drugBatch.expiryAt, nearExpiryEnd(now)), ...drugConds(f)))
    .orderBy(asc(drugBatch.expiryAt), asc(drug.name), asc(drugBatch.id));
}

export type WardShortRow = {
  wardId: number;
  ward: string;
  drugId: number;
  name: string;
  form: string;
  strength: string | null;
  qtyOnHand: number;
  minLevel: number;
};

/** Ward stock items under their minimum (belowMinimum: qty < min), by ward then drug. */
export async function wardStockBelowMinimum(f: InventoryFilter): Promise<WardShortRow[]> {
  return db
    .select({
      wardId: ward.id,
      ward: ward.name,
      drugId: drug.id,
      name: drug.name,
      form: drug.form,
      strength: drug.strength,
      qtyOnHand: wardStock.qtyOnHand,
      minLevel: wardStock.minLevel,
    })
    .from(wardStock)
    .innerJoin(ward, eq(ward.id, wardStock.wardId))
    .innerJoin(drug, eq(drug.id, wardStock.drugId))
    .where(and(lt(wardStock.qtyOnHand, wardStock.minLevel), ...drugConds(f)))
    .orderBy(asc(ward.name), asc(drug.name));
}

/** The forms the drug master uses, for the form filter. */
export async function drugForms(): Promise<string[]> {
  const rows = await db.selectDistinct({ form: drug.form }).from(drug).orderBy(asc(drug.form));
  return rows.map((r) => r.form);
}
