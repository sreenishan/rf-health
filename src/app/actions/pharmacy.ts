"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  auditLog,
  billLine,
  billPosting,
  db,
  dispense,
  drug,
  drugBatch,
  encounter,
  prescription,
  wardIndent,
  first,
} from "@/lib/db";
import { computeLineShares, getBillingContext, lockChargeableEncounter, STATUS_BILLED } from "@/lib/billing";
import { CLOSED_VISIT_NO_CHARGES, isClosedVisit } from "@/lib/visit-closure";
import { authorize, getCurrentUser } from "@/lib/auth";
import {
  batchState,
  checkReceiptExpiry,
  dispensingDrugId,
  drugLabel,
  getDrugStock,
  identityChanged,
  INDENT_ISSUED,
  INDENT_REQUESTED,
  PHARMACY,
  pickBatch,
  type RefusalCode,
} from "@/app/(app)/pharmacy/_lib/data";
import { flash } from "@/lib/flash";
import { mappedQuantityError } from "@/lib/prescribing";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { ALLERGY_WARNING, OVERRIDE_REASON_MAX, allergyAck, matchAllergies, matchList, type AllergyMatch } from "@/lib/allergy-match";
import { allergySourceOf } from "@/lib/patient-allergies";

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

/** Why nothing can be issued on this visit: billed, or closed without a consultation. */
const notIssuable = (why: "billed" | "closed") => (why === "closed" ? CLOSED_VISIT_NO_CHARGES : BILL_IS_FINAL);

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
 * Ahead of both, and again inside the transaction, the batch must be of the
 * line's own drug (`dispensingDrugId`: the prescriber's drug-master item, or the
 * stock item a pharmacist chose for the line); a line with neither issues
 * nothing. Inside the transaction the issue is also refused when the visit has
 * been billed, when the prescription belongs to another visit, or when it would
 * take the total issued past the quantity prescribed.
 *
 * On success three rows are written beside the decrement: the `dispense` itself,
 * a Pharmacy `bill_line` on the patient's bill, and the `bill_posting` ledger row
 * that ties the two together so the same issue can never be billed twice.
 *
 * The same issue form sent twice (a part quantity included, which the
 * prescription total alone would let through) issues, charges and deducts
 * once: its one-time token is claimed under the encounter lock before
 * anything else, and a second submission is told "Already recorded"
 * (@/lib/submission). The next issue on the line is a new form.
 */
export async function dispenseLine(formData: FormData): Promise<void> {
  const pharmacist = await authorize(["pharmacy"], "dispenseLine");
  const encounterId = Number(formData.get("encounterId"));
  const prescriptionId = Number(formData.get("prescriptionId"));
  const batchId = Number(formData.get("batchId"));
  const qty = qtyFrom(formData);
  const back = `/pharmacy/${encounterId}`;
  const sent = submissionOf(formData, "dispenseLine", pharmacist.id);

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

  // Drug identity: never a batch of another drug, never a line nobody has
  // matched to a stock item (re-checked under the encounter lock below).
  const lineDrugId = dispensingDrugId(rx);
  if (lineDrugId == null || batch.drugId !== lineDrugId) {
    refreshEncounter(encounterId);
    await flash(
      lineDrugId == null
        ? "Choose the stock item for this line first. Nothing was issued and nothing was charged."
        : `Batch ${batch.batchNo} is ${drugLabel(d)}, not the drug on this line. Nothing was issued and nothing was charged.`,
      "error"
    );
    redirect(back);
  }

  const now = new Date();
  const where = { rx: prescriptionId, batch: batchId, qty };

  // Guard 1 — an expired batch is not stock, it is waste awaiting destruction.
  if (batchState(batch.expiryAt, now) === "expired") {
    refreshEncounter(encounterId);
    redirect(refusal(back, "expired", where));
  }

  // Guard 2 — nothing leaves a box that was not in it. (Unless this very form
  // took the last of it a moment ago: then it is told so.)
  if (qty > batch.qtyOnHand) {
    refreshEncounter(encounterId);
    if (await alreadySubmitted(sent)) await alreadySent(back);
    redirect(refusal(back, "stock", where));
  }

  const ctx = await getBillingContext(encounterId);
  if (!ctx) {
    refreshEncounter(encounterId);
    redirect(back);
  }
  if (ctx.encounter.status === STATUS_BILLED || isClosedVisit(ctx.encounter.status)) {
    refreshEncounter(encounterId);
    await flash(notIssuable(ctx.encounter.status === STATUS_BILLED ? "billed" : "closed"), "error");
    redirect(back);
  }

  const user = await getCurrentUser();
  const rate = d.unitRate;
  const shares = computeLineShares(PHARMACY, qty, rate, ctx.payer);

  try {
    await sentOnce(back, () => db.transaction(async (tx) => {
            // The issue is a charge, so it takes the same encounter lock as every
            // other charge: refused once the visit is billed, and two counters
            // dispensing on one visit queue behind each other, which keeps the
            // prescription total below exact. A visit closed without a
            // consultation is refused the same way, with its own sentence.
            const lock = await lockChargeableEncounter(tx, encounterId);
            if (lock !== "ok") throw new DispenseRefused(notIssuable(lock));
            // The same form sent twice stops here, behind the first. Every
            // refusal below throws, so it rolls this claim back with it.
            await claimSubmission(tx, sent);

            // Re-read inside the transaction: the prescription must belong to this
            // visit, and what has been issued against it plus this issue may not
            // exceed what the doctor prescribed.
            const [script] = await tx
                    .select({
                      encounterId: prescription.encounterId,
                      quantity: prescription.quantity,
                      drugName: prescription.drugName,
                      drugId: prescription.drugId,
                      mappedDrugId: prescription.mappedDrugId,
                    })
                    .from(prescription)
                    .where(eq(prescription.id, prescriptionId))
                    .limit(1);
            if (!script || script.encounterId !== encounterId) {
              throw new DispenseRefused("That prescription does not belong to this visit.");
            }

            // Drug identity (HMIS-002, HMIS-023): the batch must be of the very
            // drug the line is for, the prescriber's drug-master item or the
            // stock item a pharmacist chose for it. The batch arrives from the
            // form, so a stale or altered form naming another drug's batch is
            // refused here, under the encounter lock that a mapping change takes
            // too. A line with no stock item chosen issues nothing.
            const lineDrugId = dispensingDrugId(script);
            if (lineDrugId == null) {
              throw new DispenseRefused(
                "Choose the stock item for this line first. Nothing was issued and nothing was charged."
              );
            }
            if (batch.drugId !== lineDrugId) {
              throw new DispenseRefused(
                `Batch ${batch.batchNo} is ${drugLabel(d)}, not the drug on this line. Nothing was issued and nothing was charged.`
              );
            }
            // A line prescribed from the drug master is issued only while its
            // item still reads exactly as prescribed. The master refuses to
            // rename, re-form or re-strength an item any line or batch uses
            // (saveDrug), so this holds; were it ever broken, nothing is issued
            // as a product nobody prescribed. Held FOR SHARE against such an edit.
            const [item] = await tx.select().from(drug).where(eq(drug.id, lineDrugId)).for("share");
            if (!item) throw new DispenseRefused("That stock item is no longer in the drug master. Nothing was issued.");
            if (script.drugId != null && drugLabel(item) !== script.drugName) {
              throw new DispenseRefused(identityChanged(script.drugName, drugLabel(item)));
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
                      description: `${drugLabel(item)} · Batch ${batch.batchNo}`,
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
          }));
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
 * Choosing a line's stock item
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The pharmacist chooses the stock item for a prescription line that has none:
 * a line written before prescriptions recorded their drug-master item, or a
 * drug the prescriber wrote as not stocked here. Nothing chooses it for them,
 * and nothing is issued against the line until they have (`dispenseLine`
 * refuses). The choice is stored on the line with who made it and when, and is
 * shown at the counter.
 *
 * A choice can be changed only while nothing has been issued against the line,
 * with a reason, and the change is written to the audit trail in the same
 * transaction. A line the prescriber chose from the drug master is never
 * mapped: its drug is the prescriber's.
 *
 * Takes the encounter lock that `dispenseLine` takes, so a choice and an issue
 * on the same visit never interleave.
 *
 * A second route to an allergen (OD-5c): the chosen item is matched against the
 * patient's allergies in the same transaction, as the prescription pad does. A
 * match is mapped only with the pharmacist's reason, posted against exactly the
 * matches the warning showed (`allergyAck`), and the reason goes to the audit
 * trail in the same transaction, where the doctor's pad shows it. Without it
 * nothing is recorded and the counter shows the warning for that line.
 */
export async function mapPrescriptionDrug(formData: FormData): Promise<void> {
  const user = await authorize(["pharmacy"], "mapPrescriptionDrug");
  const encounterId = Number(formData.get("encounterId"));
  const prescriptionId = Number(formData.get("prescriptionId"));
  const drugId = Number(formData.get("drugId"));
  const reason = String(formData.get("reason") ?? "").trim();
  const postedAck = String(formData.get("allergyAck") ?? "").trim();
  const allergyReason = String(formData.get("allergyReason") ?? "").replace(/\s+/g, " ").trim();
  const back = `/pharmacy/${encounterId}`;

  if (!Number.isInteger(encounterId) || encounterId <= 0 || !Number.isInteger(prescriptionId) || prescriptionId <= 0) {
    redirect("/pharmacy");
  }
  if (!Number.isInteger(drugId) || drugId <= 0) {
    await flash("Choose the stock item from the list.", "error");
    redirect(back);
  }

  const chosen = await db.select().from(drug).where(eq(drug.id, drugId)).then(first);
  if (!chosen) {
    await flash("That stock item is not in the drug master. Choose one from the list.", "error");
    redirect(back);
  }

  if (allergyReason.length > OVERRIDE_REASON_MAX) {
    await flash(`Not mapped. Keep the reason to ${OVERRIDE_REASON_MAX} characters.`, "error");
    redirect(back);
  }

  const moved = "This line changed while you were looking at it. Check it and choose again.";
  type Outcome = { ok: boolean; message: string; allergy?: boolean };
  const outcome = await db.transaction(async (tx): Promise<Outcome> => {
    const lock = await lockChargeableEncounter(tx, encounterId);
    if (lock !== "ok") return { ok: false, message: notIssuable(lock) };

    // The item as it stands now, held against a master edit until this commits
    // (saveDrug takes the row FOR UPDATE): what is recorded is what was read.
    const item = await tx.select().from(drug).where(eq(drug.id, chosen.id)).for("share").then(first);
    if (!item || drugLabel(item) !== drugLabel(chosen) || item.form !== chosen.form) {
      return { ok: false, message: "That stock item changed in the drug master. Check it and choose again." };
    }

    const line = await tx
      .select({
        encounterId: prescription.encounterId,
        drugName: prescription.drugName,
        drugId: prescription.drugId,
        mappedDrugId: prescription.mappedDrugId,
        quantity: prescription.quantity,
        patientId: encounter.patientId,
      })
      .from(prescription)
      .innerJoin(encounter, eq(encounter.id, prescription.encounterId))
      .where(eq(prescription.id, prescriptionId))
      .then(first);
    if (!line || line.encounterId !== encounterId) {
      return { ok: false, message: "That prescription does not belong to this visit." };
    }
    if (line.drugId != null) {
      return {
        ok: false,
        message: "This line was prescribed from the drug master. It is issued as prescribed and is not mapped.",
      };
    }
    // The line's quantity was written in no stated unit: the chosen item's form
    // does not get to say it means that many bottles or tubes (HMIS-033).
    const tooMany = mappedQuantityError(line.quantity, { form: chosen.form, label: drugLabel(chosen) });
    if (tooMany) return { ok: false, message: tooMany };

    // The allergy check (OD-5c), read in this transaction, before anything is written.
    const rxLine = { drugId: chosen.id, drugName: drugLabel(chosen) };
    const matches: AllergyMatch[] = matchAllergies(rxLine, await allergySourceOf(line.patientId, tx));
    if (matches.length > 0) {
      const ack = allergyAck(rxLine, matches);
      if (postedAck !== ack) {
        return {
          ok: false,
          allergy: true,
          message: (postedAck ? ALLERGY_WARNING.mapChanged : ALLERGY_WARNING.mapRefused)(drugLabel(chosen), matches),
        };
      }
      if (!allergyReason) {
        return { ok: false, allergy: true, message: ALLERGY_WARNING.mapRefused(drugLabel(chosen), matches) };
      }
    }
    const now = new Date();
    const auditOverride = async () => {
      if (matches.length === 0) return;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "prescription",
        entityId: prescriptionId,
        patientId: line.patientId,
        action: "allergy_override",
        summary: `Stock item ${drugLabel(chosen)} chosen for ${line.drugName} despite the allergy warning: ${matchList(matches)}`,
        changes: matches.map((m) => ({ field: "Allergy matched", from: null, to: m.substance })),
        reason: allergyReason,
      });
    };

    if (line.mappedDrugId == null) {
      const set = await tx
        .update(prescription)
        .set({ mappedDrugId: chosen.id, mappedBy: user.id, mappedAt: now })
        .where(
          and(eq(prescription.id, prescriptionId), isNull(prescription.drugId), isNull(prescription.mappedDrugId))
        );
      if (set.rowCount !== 1) return { ok: false, message: moved };
      await auditOverride();
      return { ok: true, message: `Stock item recorded: ${drugLabel(chosen)}.` };
    }

    // Changing an earlier choice: only before anything is issued, and with a reason.
    if (line.mappedDrugId === chosen.id) {
      return { ok: false, message: `This line is already mapped to ${drugLabel(chosen)}.` };
    }
    if (!reason) return { ok: false, message: "Give the reason for changing the stock item." };
    const [issued] = await tx
      .select({ qty: sql<number>`coalesce(sum(${dispense.qty}), 0)::int` })
      .from(dispense)
      .where(eq(dispense.prescriptionId, prescriptionId));
    if (Number(issued?.qty ?? 0) > 0) {
      return {
        ok: false,
        message: "Medicine has already been issued against this line, so its stock item can no longer be changed.",
      };
    }
    const before = await tx.select().from(drug).where(eq(drug.id, line.mappedDrugId)).then(first);
    const changed = await tx
      .update(prescription)
      .set({ mappedDrugId: chosen.id, mappedBy: user.id, mappedAt: now })
      .where(and(eq(prescription.id, prescriptionId), eq(prescription.mappedDrugId, line.mappedDrugId)));
    if (changed.rowCount !== 1) return { ok: false, message: moved };
    await tx.insert(auditLog).values({
      at: now,
      userId: user.id,
      entity: "prescription",
      entityId: prescriptionId,
      patientId: line.patientId,
      action: "updated",
      summary: `Stock item for ${line.drugName} changed`,
      changes: [
        {
          field: "Stock item",
          from: before ? drugLabel(before) : `Drug #${line.mappedDrugId}`,
          to: drugLabel(chosen),
        },
      ],
      reason,
    });
    await auditOverride();
    return { ok: true, message: `Stock item changed to ${drugLabel(chosen)}.` };
  });

  refreshStock();
  refreshEncounter(encounterId);
  await flash(outcome.message, outcome.ok ? "success" : "error");
  // The counter shows the warning on that line, for that item (ids only in the URL).
  redirect(outcome.allergy ? `${back}?allergyRx=${prescriptionId}&allergyItem=${chosen.id}` : back);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Goods inward
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Receive a batch into the store. Stock only ever arrives this way and only
 * ever leaves through an issue, which is what keeps `qty_on_hand` a number the
 * store can stand behind.
 *
 * The issuing order, the expiring flag and the counter's refusal of an expired
 * batch all trust the expiry recorded here, so nothing about the batch is
 * assumed: the drug must be one chosen from the master, and the expiry must be
 * a real date after today (`checkReceiptExpiry`). Anything else is refused
 * with the reason, and nothing is written.
 *
 * The same goods-inward form sent twice receives the batch once (its one-time
 * token, @/lib/submission). Two receipts entered separately, from two forms,
 * are two receipts: whether the same batch number may arrive twice is not
 * decided here.
 */
export async function receiveBatch(formData: FormData): Promise<void> {
  const user = await authorize(["pharmacy"]);
  const back = "/pharmacy/stock";
  const sent = submissionOf(formData, "receiveBatch", user.id);
  const drugRaw = String(formData.get("drugId") ?? "").trim();
  const batchNo = String(formData.get("batchNo") ?? "").trim();
  const qty = qtyFrom(formData);

  const refuse = async (reason: string): Promise<never> => {
    refreshStock();
    await flash(`${reason} Nothing was received.`, "error");
    redirect(back);
  };

  if (!drugRaw) return refuse("Choose the drug this batch is of.");
  const drugId = Number(drugRaw);
  const d = /^\d+$/.test(drugRaw) && drugId <= 2_147_483_647
    ? await db.select().from(drug).where(eq(drug.id, drugId)).then(first)
    : undefined;
  if (!d) return refuse("That drug is not in the drug master. Choose one from the list.");
  if (!batchNo) return refuse("Enter the batch number printed on the pack.");
  // `qty_on_hand` is an int4: past its range (or Infinity) the insert would fail.
  if (qty < 1 || qty > 2_147_483_647) {
    return refuse("Enter the quantity received, a whole number from 1 to 2,147,483,647.");
  }
  const expiry = checkReceiptExpiry(String(formData.get("expiryAt") ?? ""), new Date());
  if (!expiry.ok) return refuse(expiry.error);

  await sentOnce(back, () =>
    db.transaction(async (tx) => {
      await claimSubmission(tx, sent);
      await tx.insert(drugBatch).values({ drugId: d.id, batchNo, expiryAt: expiry.expiryAt, qtyOnHand: qty });
    })
  );

  refreshStock();
  await flash("Stock batch received.");
  redirect(back);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Ward indents
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A ward asks for stock. requested → issued, and never the other way. The
 * same indent form sent twice raises one indent (@/lib/submission).
 */
export async function raiseIndent(formData: FormData): Promise<void> {
  const user = await authorize(["nurse", "pharmacy"]);
  const wardId = Number(formData.get("wardId"));
  const drugId = Number(formData.get("drugId"));
  const qty = qtyFrom(formData, "qtyRequested");
  const back = "/pharmacy/indents";
  const sent = submissionOf(formData, "raiseIndent", user.id);

  if (wardId && drugId && qty > 0) {
    await sentOnce(back, () =>
      db.transaction(async (tx) => {
        await claimSubmission(tx, sent);
        await tx.insert(wardIndent)
                .values({
                  wardId,
                  drugId,
                  qtyRequested: qty,
                  status: INDENT_REQUESTED,
                  requestedAt: new Date(),
                });
      })
    );
  }

  refreshStock();
  await flash("Ward indent raised.");
  redirect(back);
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
