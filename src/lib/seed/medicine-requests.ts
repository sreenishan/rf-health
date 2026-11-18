import { and, asc, desc, eq, isNull, notInArray } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { one } from "@/lib/db";
import { splitShare } from "@/lib/money";
import { drugLabel } from "@/lib/drug-identity";
import { toStockBatch } from "@/app/(app)/pharmacy/_lib/batches";
import { wholeQtyBatch, type RequestStatus, type Urgency } from "@/lib/medicine-request";
import { addMinutes } from "./clock";
import type { Db } from "./index";

/**
 * Demo medicine requests and ward stock (hospital feedback step 4, migration
 * 0024). Runs after the demo data (the stays, the casualty board, the drug
 * master and its batches exist).
 *
 *  - Ward stock: each ward keeps a few common items with their minimums, some
 *    below it (Inj. Ceftriaxone and Inj. Pantoprazole on the General Ward), so
 *    the Ward Stock screen shows the flag and a top-up to raise.
 *  - One dose given from the General Ward's stock to a patient there,
 *    charged exactly as giveFromWardStock charges it.
 *  - Requests on current inpatients and casualty patients in every status: a
 *    STAT and an Urgent still with Pharmacy, one Ready, one Issued (a
 *    dispense, its batch decrement and its Pharmacy bill line, as
 *    issueMedicineRequest writes them) and one Not available with its reason.
 *
 * Every figure is written as the actions write it; nothing is invented for a
 * stay that does not exist (a missing patient or item is skipped).
 */

type Item = { name: string; strength: string };

const WARD_STOCK: { ward: string; items: (Item & { qty: number; min: number })[] }[] = [
  {
    ward: "General Ward",
    items: [
      { name: "Tab. Paracetamol", strength: "650mg", qty: 80, min: 50 },
      { name: "IV Fluid, Normal Saline", strength: "500ml", qty: 24, min: 20 },
      { name: "Inj. Ceftriaxone", strength: "1g", qty: 4, min: 10 },
      { name: "Inj. Pantoprazole", strength: "40mg", qty: 6, min: 10 },
      { name: "Inj. Ondansetron", strength: "4mg", qty: 12, min: 10 },
    ],
  },
  {
    ward: "Semi-Private",
    items: [
      { name: "Tab. Paracetamol", strength: "650mg", qty: 40, min: 30 },
      { name: "IV Fluid, Ringer Lactate", strength: "500ml", qty: 12, min: 10 },
      { name: "Inj. Pantoprazole", strength: "40mg", qty: 10, min: 8 },
    ],
  },
  {
    ward: "Private",
    items: [
      { name: "Tab. Paracetamol", strength: "650mg", qty: 30, min: 20 },
      { name: "IV Fluid, Normal Saline", strength: "500ml", qty: 10, min: 8 },
    ],
  },
  {
    ward: "ICU",
    items: [
      { name: "IV Fluid, Normal Saline", strength: "500ml", qty: 30, min: 20 },
      { name: "IV Fluid, Dextrose 5%", strength: "500ml", qty: 8, min: 10 },
      { name: "Inj. Hydrocortisone", strength: "100mg", qty: 6, min: 4 },
      { name: "Inj. Insulin, Human Regular", strength: "40 IU/ml", qty: 3, min: 2 },
    ],
  },
];

type RequestSeed = Item & {
  qty: number;
  urgency: Urgency;
  status: RequestStatus;
  minutesAgo: number;
  notes?: string;
  reason?: string;
};

/** Ward requests, one per inpatient in a bed (in ward and bed order), while there are inpatients. */
const WARD_REQUESTS: RequestSeed[] = [
  { name: "Inj. Ceftriaxone", strength: "1g", qty: 2, urgency: "stat", status: "requested", minutesAgo: 12, notes: "First dose due now; ward stock is low." },
  { name: "IV Fluid, Normal Saline", strength: "500ml", qty: 3, urgency: "urgent", status: "ready", minutesAgo: 55 },
  { name: "Inj. Pantoprazole", strength: "40mg", qty: 5, urgency: "routine", status: "issued", minutesAgo: 6 * 60 },
  { name: "Inj. Tramadol", strength: "50mg", qty: 2, urgency: "routine", status: "not_available", minutesAgo: 3 * 60, reason: "Out of stock: next delivery tomorrow morning" },
  { name: "Tab. Ondansetron", strength: "4mg", qty: 6, urgency: "routine", status: "requested", minutesAgo: 35 },
];

/** Casualty requests, one per casualty patient on today's board. */
const CASUALTY_REQUESTS: RequestSeed[] = [
  { name: "Inj. Ondansetron", strength: "4mg", qty: 1, urgency: "stat", status: "requested", minutesAgo: 8 },
  { name: "IV Fluid, Ringer Lactate", strength: "500ml", qty: 2, urgency: "urgent", status: "issued", minutesAgo: 90 },
];

export async function seedMedicineRequests(db: Db, now: Date): Promise<void> {
  const users = await db.select().from(s.appUser).orderBy(asc(s.appUser.id));
  const nurse = users.find((u) => u.role === "nurse");
  const pharmacist = users.find((u) => u.role === "pharmacy");
  if (!nurse || !pharmacist) return;

  const drugs = await db.select().from(s.drug);
  const drugOf = (i: Item) => drugs.find((d) => d.name === i.name && d.strength === i.strength);
  const wards = await db.select().from(s.ward);

  /* ── Ward stock ── */
  for (const w of WARD_STOCK) {
    const ward = wards.find((x) => x.name === w.ward);
    if (!ward) continue;
    for (const i of w.items) {
      const d = drugOf(i);
      if (!d) continue;
      await db.insert(s.wardStock).values({
        wardId: ward.id,
        drugId: d.id,
        qtyOnHand: i.qty,
        minLevel: i.min,
        updatedBy: pharmacist.id,
        updatedAt: addMinutes(now, -24 * 60),
      });
    }
  }

  /* ── Who the requests are for ── */
  const inpatients = await db
    .select({
      admissionId: s.admission.id,
      encounterId: s.encounter.id,
      consultantId: s.encounter.consultantId,
      wardId: s.ward.id,
      wardName: s.ward.name,
    })
    .from(s.bedOccupancy)
    .innerJoin(s.bed, eq(s.bed.id, s.bedOccupancy.bedId))
    .innerJoin(s.ward, eq(s.ward.id, s.bed.wardId))
    .innerJoin(s.admission, eq(s.admission.id, s.bedOccupancy.admissionId))
    .innerJoin(s.encounter, eq(s.encounter.id, s.admission.encounterId))
    .where(and(isNull(s.bedOccupancy.toTs), isNull(s.admission.dischargedAt), eq(s.encounter.status, "admitted")))
    .orderBy(asc(s.ward.id), asc(s.bed.bedNumber));

  const casualty = await db
    .select({ encounterId: s.encounter.id, consultantId: s.encounter.consultantId })
    .from(s.triage)
    .innerJoin(s.encounter, eq(s.encounter.id, s.triage.encounterId))
    .leftJoin(s.admission, eq(s.admission.encounterId, s.encounter.id))
    .where(
      and(
        isNull(s.admission.id),
        notInArray(s.encounter.status, ["billed", "entered_in_error", "left_unseen"]),
        eq(s.encounter.type, "opd")
      )
    )
    .orderBy(desc(s.triage.arrivedAt))
    .limit(CASUALTY_REQUESTS.length);

  const payerOf = async (encounterId: number) =>
    (
      await db
        .select({ copay: s.payer.copayPercent })
        .from(s.encounterPayer)
        .innerJoin(s.payer, eq(s.payer.id, s.encounterPayer.payerId))
        .where(eq(s.encounterPayer.encounterId, encounterId))
    )[0]?.copay ?? 100;

  /** A Pharmacy line and its posting, as chargePharmacyLine writes them. */
  const charge = async (
    encounterId: number,
    description: string,
    qty: number,
    rate: number,
    at: Date,
    sourceKind: "dispense" | "ward_stock_use",
    source: (lineId: number) => Promise<number>
  ) => {
    const amount = qty * rate;
    const shares = splitShare(amount, await payerOf(encounterId));
    const line = await db
      .insert(s.billLine)
      .values({ encounterId, category: "Pharmacy", description, qty, rate, amount, ...shares, createdAt: at })
      .returning({ id: s.billLine.id })
      .then(one);
    const sourceId = await source(line.id);
    await db.insert(s.billPosting).values({ encounterId, sourceKind, sourceId: String(sourceId), billLineId: line.id });
    return amount;
  };

  const place = async (
    seed: RequestSeed,
    who: { encounterId: number; consultantId: number; admissionId: number | null; wardId: number | null }
  ) => {
    const d = drugOf(seed);
    if (!d) return;
    const requestedAt = addMinutes(now, -seed.minutesAgo);
    const readyAt = addMinutes(requestedAt, Math.min(20, Math.floor(seed.minutesAgo / 2)));
    const base = {
      encounterId: who.encounterId,
      admissionId: who.admissionId,
      wardId: who.wardId,
      source: who.admissionId ? ("ward" as const) : ("casualty" as const),
      drugId: d.id,
      qty: seed.qty,
      urgency: seed.urgency,
      orderingConsultantId: who.consultantId,
      notes: seed.notes ?? null,
      requestedBy: nurse.id,
      requestedAt,
    };
    if (seed.status === "requested") {
      await db.insert(s.medicineRequest).values({ ...base, status: "requested" });
      return;
    }
    if (seed.status === "ready") {
      await db.insert(s.medicineRequest).values({ ...base, status: "ready", readyBy: pharmacist.id, readyAt });
      return;
    }
    if (seed.status === "not_available") {
      await db.insert(s.medicineRequest).values({
        ...base,
        status: "not_available",
        notAvailableReason: seed.reason ?? "Out of stock",
        notAvailableBy: pharmacist.id,
        notAvailableAt: readyAt,
      });
      return;
    }
    // Issued: from the first in-date batch holding the whole quantity, as the worklist issues it.
    const batches = (await db.select().from(s.drugBatch).where(eq(s.drugBatch.drugId, d.id))).map((b) => toStockBatch(b, now));
    const batch = wholeQtyBatch(batches, seed.qty);
    if (!batch) {
      await db.insert(s.medicineRequest).values({ ...base, status: "requested" });
      return;
    }
    const issuedAt = addMinutes(readyAt, 5);
    await db.update(s.drugBatch).set({ qtyOnHand: batch.qtyOnHand - seed.qty }).where(eq(s.drugBatch.id, batch.id));
    let dispenseId = 0;
    await charge(who.encounterId, `${drugLabel(d)} · Batch ${batch.batchNo}`, seed.qty, d.unitRate, issuedAt, "dispense", async () => {
      dispenseId = (
        await db
          .insert(s.dispense)
          .values({
            encounterId: who.encounterId,
            prescriptionId: null,
            drugId: d.id,
            batchId: batch.id,
            qty: seed.qty,
            rate: d.unitRate,
            amount: seed.qty * d.unitRate,
            dispensedAt: issuedAt,
            dispensedBy: pharmacist.id,
          })
          .returning({ id: s.dispense.id })
          .then(one)
      ).id;
      return dispenseId;
    });
    await db.insert(s.medicineRequest).values({
      ...base,
      status: "issued",
      readyBy: pharmacist.id,
      readyAt,
      issuedBy: pharmacist.id,
      issuedAt,
      dispenseId,
    });
  };

  for (const [i, seed] of WARD_REQUESTS.entries()) {
    const p = inpatients[i];
    if (!p) break;
    await place(seed, { encounterId: p.encounterId, consultantId: p.consultantId, admissionId: p.admissionId, wardId: p.wardId });
  }
  for (const [i, seed] of CASUALTY_REQUESTS.entries()) {
    const c = casualty[i];
    if (!c) break;
    await place(seed, { encounterId: c.encounterId, consultantId: c.consultantId, admissionId: null, wardId: null });
  }

  /* ── A dose given from the General Ward's stock, charged ── */
  const general = inpatients.find((p) => p.wardName === "General Ward");
  const para = drugOf({ name: "Tab. Paracetamol", strength: "650mg" });
  if (general && para) {
    const stock = await db
      .select()
      .from(s.wardStock)
      .where(and(eq(s.wardStock.wardId, general.wardId), eq(s.wardStock.drugId, para.id)))
      .then((r) => r[0]);
    const qty = 2;
    if (stock && stock.qtyOnHand >= qty) {
      const givenAt = addMinutes(now, -150);
      await db
        .update(s.wardStock)
        .set({ qtyOnHand: stock.qtyOnHand - qty, updatedBy: nurse.id, updatedAt: givenAt })
        .where(eq(s.wardStock.id, stock.id));
      await charge(general.encounterId, `${drugLabel(para)} · Ward stock, General Ward`, qty, para.unitRate, givenAt, "ward_stock_use", async (billLineId) =>
        (
          await db
            .insert(s.wardStockUse)
            .values({
              wardId: general.wardId,
              drugId: para.id,
              encounterId: general.encounterId,
              admissionId: general.admissionId,
              qty,
              rate: para.unitRate,
              amount: qty * para.unitRate,
              givenBy: nurse.id,
              givenAt,
              billLineId,
            })
            .returning({ id: s.wardStockUse.id })
            .then(one)
        ).id
      );
    }
  }
}
