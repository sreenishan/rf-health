import "server-only";
import { and, eq } from "drizzle-orm";
import { billLine, billPosting, db, dispense, drugBatch, one } from "@/lib/db";
import { computeLineShares, type LineShares } from "@/lib/billing";
import { drugLabel } from "@/lib/drug-identity";
import { PHARMACY } from "@/app/(app)/pharmacy/_lib/data";

/**
 * The writes behind every medicine that is charged to a patient, shared by
 * the dispensing counter (`dispenseLine`), the Pharmacy issue of a ward or
 * casualty medicine request (`issueMedicineRequest`) and a dose given from
 * ward stock (`giveFromWardStock`). Each runs inside its caller's transaction,
 * after the caller has taken the encounter lock (`lockChargeableEncounter`)
 * and claimed its form's token, so a charge is written once, on a visit that
 * is not yet billed.
 *
 * Money never arrives from the browser: the rate is the drug's own unit rate,
 * read by the caller on the server, and the payer split is
 * `computeLineShares`, exactly as the billing desk splits every other line.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Thrown inside a transaction to roll it back when the shelf moved under us. */
export class BatchMoved extends Error {}

/** The payer split of `qty` units of a medicine at `rate`, billed under Pharmacy. */
export function pharmacyShares(qty: number, rate: number, payer: Parameters<typeof computeLineShares>[3]): LineShares {
  return computeLineShares(PHARMACY, qty, rate, payer);
}

/**
 * A Pharmacy line on the patient's bill and its `bill_posting` ledger row,
 * keyed by what it charges (`sourceKind`, `sourceId`), so the same issue or
 * ward stock use can never be billed twice (bill_posting_source_uniq).
 * Returns the bill line's id.
 */
export async function chargePharmacyLine(
  tx: Tx,
  c: {
    encounterId: number;
    description: string;
    qty: number;
    rate: number;
    shares: LineShares;
    now: Date;
    sourceKind: "dispense" | "ward_stock_use";
    /** Called with the new line's id; returns the id of the row the line charges. */
    source: (billLineId: number) => Promise<number>;
  }
): Promise<{ billLineId: number; sourceId: number }> {
  const line = await tx
    .insert(billLine)
    .values({
      encounterId: c.encounterId,
      category: PHARMACY,
      description: c.description,
      qty: c.qty,
      rate: c.rate,
      amount: c.shares.amount,
      payerShare: c.shares.payerShare,
      patientShare: c.shares.patientShare,
      createdAt: c.now,
    })
    .returning({ id: billLine.id })
    .then(one);
  const sourceId = await c.source(line.id);
  await tx.insert(billPosting).values({
    encounterId: c.encounterId,
    sourceKind: c.sourceKind,
    sourceId: String(sourceId),
    billLineId: line.id,
  });
  return { billLineId: line.id, sourceId };
}

/**
 * Issue `qty` of a drug from one batch and charge it: the optimistic
 * decrement of `drug_batch.qty_on_hand` (the WHERE pins the quantity the
 * caller validated against, so a batch drawn down elsewhere meanwhile changes
 * nothing and BatchMoved rolls the transaction back), the `dispense` row that
 * explains it (with its prescription line, or none for a medicine request),
 * and its Pharmacy bill line and posting. One transaction, the caller's: the
 * decrement and the row that explains it land together or not at all.
 * Returns the dispense id.
 */
export async function issueFromBatch(
  tx: Tx,
  i: {
    encounterId: number;
    prescriptionId: number | null;
    item: { id: number; name: string; strength: string | null };
    batch: { id: number; batchNo: string; qtyOnHand: number };
    qty: number;
    rate: number;
    shares: LineShares;
    now: Date;
    userId: number | null;
  }
): Promise<number> {
  const moved = await tx
    .update(drugBatch)
    .set({ qtyOnHand: i.batch.qtyOnHand - i.qty })
    .where(and(eq(drugBatch.id, i.batch.id), eq(drugBatch.qtyOnHand, i.batch.qtyOnHand)));
  if (moved.rowCount !== 1) throw new BatchMoved();

  // The issue is the charge. A Pharmacy line lands on the bill the moment the
  // medicine leaves the counter, split by the payer's co-pay exactly as the
  // billing desk splits a consultation or a bed-day.
  const { sourceId } = await chargePharmacyLine(tx, {
    encounterId: i.encounterId,
    description: `${drugLabel(i.item)} · Batch ${i.batch.batchNo}`,
    qty: i.qty,
    rate: i.rate,
    shares: i.shares,
    now: i.now,
    sourceKind: "dispense",
    source: async () =>
      (
        await tx
          .insert(dispense)
          .values({
            encounterId: i.encounterId,
            prescriptionId: i.prescriptionId,
            drugId: i.item.id,
            batchId: i.batch.id,
            qty: i.qty,
            rate: i.rate,
            amount: i.shares.amount,
            dispensedAt: i.now,
            dispensedBy: i.userId,
          })
          .returning({ id: dispense.id })
          .then(one)
      ).id,
  });
  return sourceId;
}
