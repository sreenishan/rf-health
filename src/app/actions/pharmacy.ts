"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import {
  billLine,
  billPosting,
  db,
  dispense,
  drug,
  drugBatch,
  prescription,
  wardIndent,
} from "@/lib/db";
import { computeLineShares, getBillingContext, lockUnbilledEncounter, STATUS_BILLED } from "@/lib/billing";
import { authorize, getCurrentUser } from "@/lib/auth";
import {
  batchState,
  drugLabel,
  getDrugStock,
  INDENT_ISSUED,
  INDENT_REQUESTED,
  PHARMACY,
  pickBatch,
  type RefusalCode,
} from "@/app/(app)/pharmacy/_lib/data";
import { flash } from "@/lib/flash";

/**
 * Pharmacy and stores mutations.
 *
 * Forward-only, like everything else here: stock is received and issued, and
 * nothing is edited, returned, reversed or deleted. There is no credit note in
 * this system and no way to put a strip back in the box.
 *
 * THE INVARIANT: a decrement of `drug_batch.qty_on_hand` and the row that
 * explains it — a `dispense`, or an issued `ward_indent` — are written in ONE
 * transaction. Stock that left the shelf with no record of where it went is a
 * discrepancy the store would have to count its way out of, so the two writes
 * either both land or neither does.
 *
 * Quantities arrive from the browser; money never does. A dispensed unit is
 * charged at `drug.unit_rate` re-read here on the server, and the payer split
 * comes from `computeLineShares` in @/lib/billing, exactly as the billing desk
 * computes it for every other line on the bill.
 */

/** Thrown inside a transaction to roll it back when the shelf moved under us. */
class BatchMoved extends Error {}

/** Thrown inside a transaction to roll it back, carrying the sentence to show. */
class DispenseRefused extends Error {}

const BILL_IS_FINAL = "This visit has been billed. Nothing more can be dispensed against it.";

function refreshStock() {
  revalidatePath("/pharmacy");
  revalidatePath("/pharmacy/stock");
  revalidatePath("/pharmacy/indents");
}

function refreshEncounter(encounterId: number) {
  revalidatePath(`/pharmacy/${encounterId}`);
  revalidatePath(`/billing/${encounterId}`);
  revalidatePath("/billing");
  revalidatePath(`/print/bill/${encounterId}`);
}

/** Refusals travel back on the query string; the screen renders the sentence. */
function refusal(path: string, code: RefusalCode, params: Record<string, string | number>): string {
  const q = new URLSearchParams({ refused: code });
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  return `${path}?${q.toString()}`;
}

function qtyFrom(formData: FormData, field = "qty"): number {
  return Math.max(0, Math.trunc(Number(formData.get(field))) || 0);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Dispensing against a prescription
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Issue one line of a prescription from one batch.
 *
 * The two guards worth having stand in front of the transaction, because both
 * are facts about the shelf that a screen a few seconds stale cannot know:
 *   1. a batch cannot issue more than it holds;
 *   2. an expired batch cannot issue at all.
 * A third check — the optimistic `qty_on_hand` match inside the update — catches
 * the batch being drawn down by another counter between the read and the write.
 * Inside the transaction the issue is also refused when the visit has been
 * billed, when the prescription belongs to another visit, or when it would take
 * the total issued past the quantity prescribed.
 *
 * On success three rows are written beside the decrement: the `dispense` itself,
 * a Pharmacy `bill_line` on the patient's bill, and the `bill_posting` ledger row
 * that ties the two together so the same issue can never be billed twice.
 */
export async function dispenseLine(formData: FormData): Promise<void> {
  await authorize(["pharmacy"]);
  const encounterId = Number(formData.get("encounterId"));
  const prescriptionId = Number(formData.get("prescriptionId"));
  const batchId = Number(formData.get("batchId"));
  const qty = qtyFrom(formData);
  const back = `/pharmacy/${encounterId}`;

  const [rx] = await db
      .select()
      .from(prescription)
      .where(eq(prescription.id, prescriptionId))
      .limit(1);
  const [batch] = await db.select().from(drugBatch).where(eq(drugBatch.id, batchId)).limit(1);
  // A prescription is dispensed only against the visit it was written on.
  if (!rx || rx.encounterId !== encounterId || !batch || qty < 1) {
    refreshEncounter(encounterId);
    redirect(back);
  }

  const [d] = await db.select().from(drug).where(eq(drug.id, batch.drugId)).limit(1);
  if (!d) {
    refreshEncounter(encounterId);
    redirect(back);
  }

  const now = new Date();
  const where = { rx: prescriptionId, batch: batchId, qty };

  // Guard 1 — an expired batch is not stock, it is waste awaiting destruction.
  if (batchState(batch.expiryAt, now) === "expired") {
    refreshEncounter(encounterId);
    redirect(refusal(back, "expired", where));
  }

  // Guard 2 — nothing leaves a box that was not in it.
  if (qty > batch.qtyOnHand) {
    refreshEncounter(encounterId);
    redirect(refusal(back, "stock", where));
  }

  const ctx = await getBillingContext(encounterId);
  if (!ctx) {
    refreshEncounter(encounterId);
    redirect(back);
  }
  if (ctx.encounter.status === STATUS_BILLED) {
    refreshEncounter(encounterId);
    await flash(BILL_IS_FINAL, "error");
    redirect(back);
  }

  const user = await getCurrentUser();
  const rate = d.unitRate;
  const shares = computeLineShares(PHARMACY, qty, rate, ctx.payer);

  try {
    await db.transaction(async (tx) => {
            // The issue is a charge, so it takes the same encounter lock as every
            // other charge: refused once the visit is billed, and two counters
            // dispensing on one visit queue behind each other, which keeps the
            // prescription total below exact.
            if (!(await lockUnbilledEncounter(tx, encounterId))) throw new DispenseRefused(BILL_IS_FINAL);

            // Re-read inside the transaction: the prescription must belong to this
            // visit, and what has been issued against it plus this issue may not
            // exceed what the doctor prescribed.
            const [script] = await tx
                    .select({ encounterId: prescription.encounterId, quantity: prescription.quantity })
                    .from(prescription)
                    .where(eq(prescription.id, prescriptionId))
                    .limit(1);
            if (!script || script.encounterId !== encounterId) {
              throw new DispenseRefused("That prescription does not belong to this visit.");
            }
            const [issuedSoFar] = await tx
                    .select({ qty: sql<number>`coalesce(sum(${dispense.qty}), 0)::int` })
                    .from(dispense)
                    .where(eq(dispense.prescriptionId, prescriptionId));
            const already = Number(issuedSoFar?.qty ?? 0);
            if (already + qty > script.quantity) {
              const left = Math.max(0, script.quantity - already);
              throw new DispenseRefused(
                left > 0
                  ? `Only ${left} more can be issued against this prescription (${script.quantity} prescribed, ${already} already issued).`
                  : `This prescription has already been dispensed in full (${script.quantity} prescribed).`
              );
            }

            // Optimistic decrement: the WHERE pins the quantity we validated against,
            // so a batch drawn down elsewhere in the meantime changes nothing.
            const moved = await tx
                    .update(drugBatch)
                    .set({ qtyOnHand: batch.qtyOnHand - qty })
                    .where(and(eq(drugBatch.id, batch.id), eq(drugBatch.qtyOnHand, batch.qtyOnHand)));
            if (moved.rowCount !== 1) throw new BatchMoved();

            const [issued] = await tx
                    .insert(dispense)
                    .values({
                      encounterId,
                      prescriptionId,
                      drugId: d.id,
                      batchId: batch.id,
                      qty,
                      rate,
                      amount: shares.amount,
                      dispensedAt: now,
                      dispensedBy: user?.id ?? null,
                    })
                    .returning({ id: dispense.id });

            // The issue is the charge. A Pharmacy line lands on the bill the moment
            // the medicine leaves the counter, split by the payer's co-pay exactly as
            // the billing desk splits a consultation or a bed-day.
            const [line] = await tx
                    .insert(billLine)
                    .values({
                      encounterId,
                      category: PHARMACY,
                      description: `${drugLabel(d)} · Batch ${batch.batchNo}`,
                      qty,
                      rate,
                      amount: shares.amount,
                      payerShare: shares.payerShare,
                      patientShare: shares.patientShare,
                      createdAt: now,
                    })
                    .returning({ id: billLine.id });

            await tx.insert(billPosting)
                      .values({
                        encounterId,
                        sourceKind: "dispense",
                        sourceId: String(issued.id),
                        billLineId: line.id,
                      });
          });
  } catch (e) {
    if (e instanceof BatchMoved) {
      refreshStock();
      refreshEncounter(encounterId);
      redirect(refusal(back, "gone", where));
    }
    if (e instanceof DispenseRefused) {
      refreshStock();
      refreshEncounter(encounterId);
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }

  refreshStock();
  refreshEncounter(encounterId);
  await flash("Medicine dispensed.");
  redirect(back);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Goods inward
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Receive a batch into the store. Stock only ever arrives this way and only
 * ever leaves through an issue, which is what keeps `qty_on_hand` a number the
 * store can stand behind.
 */
export async function receiveBatch(formData: FormData): Promise<void> {
  await authorize(["pharmacy"]);
  const drugId = Number(formData.get("drugId"));
  const batchNo = String(formData.get("batchNo") ?? "").trim();
  const expiry = String(formData.get("expiryAt") ?? "").trim();
  const qty = qtyFrom(formData);

  const [d] = await db.select().from(drug).where(eq(drug.id, drugId)).limit(1);
  const expiryAt = parseExpiry(expiry);

  if (d && batchNo && expiryAt && qty > 0) {
    await db.insert(drugBatch).values({ drugId, batchNo, expiryAt, qtyOnHand: qty });
  }

  refreshStock();
  await flash("Stock batch received.");
  redirect("/pharmacy/stock");
}

/**
 * `<input type="date">` hands back `YYYY-MM-DD`. Parsed field by field into the
 * machine's own timezone and set to the last minute of the day — a batch marked
 * "expires 31 Mar" is good for the whole of the 31st. `new Date(string)` would
 * read it as UTC and retire the batch five and a half hours early on an IST
 * laptop.
 */
function parseExpiry(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Ward indents
 * ──────────────────────────────────────────────────────────────────────────── */

/** A ward asks for stock. requested → issued, and never the other way. */
export async function raiseIndent(formData: FormData): Promise<void> {
  await authorize(["nurse", "pharmacy"]);
  const wardId = Number(formData.get("wardId"));
  const drugId = Number(formData.get("drugId"));
  const qty = qtyFrom(formData, "qtyRequested");

  if (wardId && drugId && qty > 0) {
    await db.insert(wardIndent)
            .values({
              wardId,
              drugId,
              qtyRequested: qty,
              status: INDENT_REQUESTED,
              requestedAt: new Date(),
            });
  }

  refreshStock();
  await flash("Ward indent raised.");
  redirect("/pharmacy/indents");
}

/**
 * Pharmacy fulfils an indent. The same two guards as the counter — a batch
 * issues what it holds and an expired batch issues nothing — and the same
 * one-transaction rule: the decrement and the indent closing out are written
 * together or not at all.
 *
 * The batch is chosen here rather than on the screen: a ward indent is picked
 * off the shelf by the storekeeper, first expiry first out, and `ward_indent`
 * has nowhere to record a batch the way a `dispense` row does.
 */
export async function issueIndent(formData: FormData): Promise<void> {
  await authorize(["pharmacy"]);
  const indentId = Number(formData.get("indentId"));
  const qty = qtyFrom(formData);
  const back = "/pharmacy/indents";

  const [indent] = await db.select().from(wardIndent).where(eq(wardIndent.id, indentId)).limit(1);
  if (!indent || indent.status !== INDENT_REQUESTED || qty < 1) {
    refreshStock();
    redirect(back);
  }

  const shelf = await getDrugStock(indent.drugId);
  const chosen = shelf ? pickBatch(shelf.batches, qty) : null;
  if (!chosen) {
    refreshStock();
    redirect(refusal(back, "nostock", { indent: indentId, qty }));
  }

  const batch = chosen.batch;
  if (qty > batch.qtyOnHand) {
    refreshStock();
    redirect(refusal(back, "stock", { indent: indentId, batch: batch.id, qty }));
  }

  const now = new Date();

  try {
    await db.transaction(async (tx) => {
            const moved = await tx
                    .update(drugBatch)
                    .set({ qtyOnHand: batch.qtyOnHand - qty })
                    .where(and(eq(drugBatch.id, batch.id), eq(drugBatch.qtyOnHand, batch.qtyOnHand)));
            if (moved.rowCount !== 1) throw new BatchMoved();

            const closed = await tx
                    .update(wardIndent)
                    .set({ status: INDENT_ISSUED, qtyIssued: qty, issuedAt: now })
                    .where(and(eq(wardIndent.id, indent.id), eq(wardIndent.status, INDENT_REQUESTED)));
            if (closed.rowCount !== 1) throw new BatchMoved();
          });
  } catch (e) {
    if (e instanceof BatchMoved) {
      refreshStock();
      redirect(refusal(back, "gone", { indent: indentId, batch: batch.id, qty }));
    }
    throw e;
  }

  refreshStock();
  await flash("Indent issued to the ward.");
  redirect(back);
}
