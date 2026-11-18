"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import {
  db,
  auditLog,
  consultant,
  drug,
  medicineRequest,
  ward,
  wardIndent,
  wardStock,
  wardStockUse,
  first,
  one,
} from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { parseId } from "@/lib/ids";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { drugLabel } from "@/lib/drug-identity";
import { getBillingContext, lockChargeableEncounter } from "@/lib/billing";
import { BatchMoved, chargePharmacyLine, issueFromBatch, pharmacyShares } from "@/lib/pharmacy-issue";
import { getDrugStock } from "@/app/(app)/pharmacy/_lib/data";
import { requestContext, wardPatients } from "@/lib/medicine-request-data";
import {
  NOT_AVAILABLE_REASONS,
  NOTES_MAX,
  REASON_MAX,
  REQUEST_MESSAGES,
  SOURCE_LABEL,
  URGENCY_LABEL,
  isOpenRequest,
  isUrgency,
  parseLevel,
  parseQty,
  wholeQtyBatch,
} from "@/lib/medicine-request";

/**
 * Medicine requests from the ward and Casualty to Pharmacy, and ward stock
 * (hospital feedback step 4, owner decisions of 18 Nov 2026; migration 0024).
 *
 *  - raiseMedicineRequest: a nurse or a doctor asks Pharmacy for a medicine
 *    for one patient, on a doctor's order (a nurse names the doctor; a doctor
 *    raising it is the ordering doctor). The administrator is refused.
 *  - markMedicineRequestReady, issueMedicineRequest,
 *    markMedicineRequestNotAvailable: Pharmacy's three moves. The issue is
 *    exactly the quantity asked (no partial issue), from one in-date batch,
 *    first expiry first, and is charged to the patient's bill as a counter
 *    issue is (@/lib/pharmacy-issue: the batch decrement, a dispense row with
 *    no prescription, the Pharmacy bill line and its posting). Not available
 *    closes the request with the reason; nothing is charged.
 *  - giveFromWardStock: a dose from the ward's own stock, charged to the
 *    patient at the drug's unit rate (owner decision 1).
 *  - saveWardStockItem: Pharmacy or the administrator add an item to a
 *    ward's stock list or change its minimum (owner decision 3).
 *  - raiseTopUpIndent: the ward asks the store for more of an item it keeps;
 *    the store issues it on Ward Indents (issueIndent), which adds it to the
 *    ward's stock in the same transaction.
 *
 * Every write follows the shape of the other clinical actions: the role
 * check first; the form read and checked; then one transaction that takes the
 * encounter lock where a charge is involved (lockChargeableEncounter, the lock
 * every charge takes), locks the row it changes, claims the form's one-time
 * token, writes, and writes its audit_log row in the same transaction.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A refusal inside a transaction: nothing is written, the message is shown. */
class Refused extends Error {}

const WORKLIST = "/pharmacy/requests";
const patientPath = (encounterId: number) => `/medicine-requests/${encounterId}`;
const wardStockPath = (wardId: number | null) => (wardId ? `/ward-stock?ward=${wardId}` : "/ward-stock");

function refreshRequests(encounterId?: number) {
  revalidatePath(WORKLIST);
  revalidatePath("/medicine-requests");
  if (encounterId) {
    revalidatePath(patientPath(encounterId));
    revalidatePath(`/billing/${encounterId}`);
    revalidatePath(`/pharmacy/${encounterId}`);
  }
}

function refreshWardStock() {
  revalidatePath("/ward-stock");
  revalidatePath("/pharmacy/indents");
}

/** Run `work`; a Refused becomes the message on `back`. */
async function refusing(back: string, work: () => Promise<void>): Promise<void> {
  try {
    await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }
}

/* ── Raising a request ──────────────────────────────────────────────────── */

export async function raiseMedicineRequest(fd: FormData) {
  const user = await authorize(["nurse", "doctor"], "raiseMedicineRequest");
  const encounterId = parseId(str(fd, "encounterId"));
  if (!encounterId) redirect("/medicine-requests");
  const back = patientPath(encounterId);
  const sent = submissionOf(fd, "raiseMedicineRequest", user.id);

  const drugId = parseId(str(fd, "drugId"));
  const qty = parseQty(str(fd, "qty"));
  const urgency = str(fd, "urgency");
  const notes = oneLine(str(fd, "notes"));
  // A doctor raising a request is its ordering doctor; a nurse names the doctor whose order it follows.
  const orderingId = user.role === "doctor" ? user.consultantId : parseId(str(fd, "orderingConsultantId"));

  const refuse = async (why: string): Promise<never> => {
    await flash(`Not sent. ${why}`, "error");
    redirect(back);
  };
  if (!drugId) return refuse("Choose the medicine from the drug list.");
  if (!qty) return refuse("Enter the quantity, a whole number from 1 to 10,000.");
  if (!isUrgency(urgency)) return refuse("Choose the urgency: Routine, Urgent or STAT.");
  if (!orderingId) {
    return refuse(
      user.role === "doctor"
        ? "Your login is not linked to a consultant, so it cannot order a medicine. Ask the administrator to link it."
        : "Choose the doctor whose order this follows."
    );
  }
  if (notes.length > NOTES_MAX) return refuse(`Keep the notes to ${NOTES_MAX} characters.`);

  let label = "";
  await refusing(back, () =>
    db.transaction(async (tx) => {
      // The encounter lock every charge takes: no request on a visit that is billed or closed.
      const lock = await lockChargeableEncounter(tx, encounterId);
      if (lock !== "ok") throw new Refused(REQUEST_MESSAGES.notChargeable);
      const ctx = await requestContext(encounterId, tx);
      if (!ctx) throw new Refused("Medicine requests are raised for an inpatient or a casualty patient only. Nothing was sent.");
      if (ctx.stayEnded) throw new Refused(`${REQUEST_MESSAGES.stayEnded} Nothing was sent.`);
      const item = await tx.select().from(drug).where(eq(drug.id, drugId)).then(first);
      if (!item) throw new Refused("That medicine is not in the drug master. Choose one from the list. Nothing was sent.");
      const doctor = await tx
        .select({ id: consultant.id, name: consultant.name, active: consultant.active })
        .from(consultant)
        .where(eq(consultant.id, orderingId))
        .then(first);
      if (!doctor || !doctor.active) throw new Refused("Choose the ordering doctor from the list. Nothing was sent.");

      await claimSubmission(tx, sent);
      const now = new Date();
      const row = await tx
        .insert(medicineRequest)
        .values({
          encounterId,
          admissionId: ctx.admissionId,
          wardId: ctx.source === "ward" ? ctx.wardId : null,
          source: ctx.source,
          drugId: item.id,
          qty,
          urgency,
          orderingConsultantId: doctor.id,
          notes: notes || null,
          status: "requested",
          requestedBy: user.id,
          requestedAt: now,
        })
        .returning({ id: medicineRequest.id })
        .then(one);
      label = drugLabel(item);
      const from = ctx.source === "ward" ? (ctx.wardName ?? SOURCE_LABEL.ward) : SOURCE_LABEL.casualty;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medicine_request",
        entityId: row.id,
        patientId: ctx.patientId,
        action: "requested",
        summary: `Medicine requested from ${from}: ${label} × ${qty} (${URGENCY_LABEL[urgency]})`,
        changes: [
          { field: "Medicine", from: null, to: `${label} · ${item.form}` },
          { field: "Quantity", from: null, to: String(qty) },
          { field: "Urgency", from: null, to: URGENCY_LABEL[urgency] },
          { field: "Ordering doctor", from: null, to: doctor.name },
          ...(notes ? [{ field: "Notes", from: null, to: notes }] : []),
        ],
        reason: null,
      });
    })
  );

  refreshRequests(encounterId);
  await flash(`Request sent to Pharmacy: ${label} × ${qty} (${URGENCY_LABEL[urgency]}).`);
  redirect(back);
}

/* ── Pharmacy: ready, issue, not available ───────────────────────────────── */

/** The open request, locked for this transaction; refused once it is closed. */
async function lockOpenRequest(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], requestId: number) {
  const req = await tx.select().from(medicineRequest).where(eq(medicineRequest.id, requestId)).for("update").then(first);
  if (!req) throw new Refused("That request is not on record.");
  if (!isOpenRequest(req.status)) throw new Refused(REQUEST_MESSAGES.closed);
  return req;
}

async function patientOf(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], encounterId: number) {
  const ctx = await requestContext(encounterId, tx);
  return ctx?.patientId ?? null;
}

export async function markMedicineRequestReady(fd: FormData) {
  const user = await authorize(["pharmacy"], "markMedicineRequestReady");
  const requestId = parseId(str(fd, "requestId"));
  if (!requestId) redirect(WORKLIST);
  const sent = submissionOf(fd, "markMedicineRequestReady", user.id);

  let encounterId = 0;
  await refusing(WORKLIST, () =>
    db.transaction(async (tx) => {
      const req = await lockOpenRequest(tx, requestId);
      if (req.status !== "requested") throw new Refused("This request is already marked Ready. Nothing was changed.");
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx
        .update(medicineRequest)
        .set({ status: "ready", readyBy: user.id, readyAt: now })
        .where(and(eq(medicineRequest.id, req.id), eq(medicineRequest.status, "requested")));
      const item = await tx.select().from(drug).where(eq(drug.id, req.drugId)).then(one);
      encounterId = req.encounterId;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medicine_request",
        entityId: req.id,
        patientId: await patientOf(tx, req.encounterId),
        action: "ready",
        summary: `Medicine request ready at Pharmacy: ${drugLabel(item)} × ${req.qty}`,
        changes: [{ field: "Status", from: "Requested", to: "Ready" }],
        reason: null,
      });
    })
  );

  refreshRequests(encounterId);
  await flash("Marked Ready. The ward sees it is ready to collect.");
  redirect(WORKLIST);
}

/**
 * Issue a request: exactly its quantity, from the first in-date batch (first
 * expiry first) that holds all of it, charged to the patient. The batch is
 * chosen here, as the store chooses an indent's: the request is picked off
 * the shelf. Issued from Requested too (a STAT need not wait for Ready); the
 * Ready stamp is then the issue's.
 */
export async function issueMedicineRequest(fd: FormData) {
  const user = await authorize(["pharmacy"], "issueMedicineRequest");
  const requestId = parseId(str(fd, "requestId"));
  if (!requestId) redirect(WORKLIST);
  const sent = submissionOf(fd, "issueMedicineRequest", user.id);

  const req = await db.select().from(medicineRequest).where(eq(medicineRequest.id, requestId)).then(first);
  if (!req || !isOpenRequest(req.status)) {
    refreshRequests(req?.encounterId);
    await flash(REQUEST_MESSAGES.closed, "error");
    redirect(WORKLIST);
  }
  const now = new Date();
  const shelf = await getDrugStock(req.drugId, now);
  const batch = shelf ? wholeQtyBatch(shelf.batches, req.qty) : null;
  if (!shelf || !batch) {
    refreshRequests(req.encounterId);
    await flash(
      `No in-date batch of ${shelf ? drugLabel(shelf.drug) : "this medicine"} holds ${req.qty}. Nothing was issued and nothing was charged. Receive stock, or mark the request Not available.`,
      "error"
    );
    redirect(WORKLIST);
  }

  let label = "";
  try {
    await refusing(WORKLIST, () =>
      db.transaction(async (tx) => {
        const lock = await lockChargeableEncounter(tx, req.encounterId);
        if (lock !== "ok") throw new Refused(REQUEST_MESSAGES.notChargeable);
        await claimSubmission(tx, sent);
        const current = await lockOpenRequest(tx, requestId);
        // The item as it stands now, held against a master edit until this commits.
        const item = await tx.select().from(drug).where(eq(drug.id, current.drugId)).for("share").then(first);
        if (!item || batch.drugId !== item.id) throw new Refused(REQUEST_MESSAGES.stale);
        const ctx = await getBillingContext(current.encounterId, tx);
        if (!ctx) throw new Refused(REQUEST_MESSAGES.stale);

        const rate = item.unitRate;
        const shares = pharmacyShares(current.qty, rate, ctx.payer);
        const dispenseId = await issueFromBatch(tx, {
          encounterId: current.encounterId,
          prescriptionId: null,
          item,
          batch,
          qty: current.qty,
          rate,
          shares,
          now,
          userId: user.id,
        });
        const closed = await tx
          .update(medicineRequest)
          .set({
            status: "issued",
            issuedBy: user.id,
            issuedAt: now,
            dispenseId,
            readyBy: current.readyBy ?? user.id,
            readyAt: current.readyAt ?? now,
          })
          .where(and(eq(medicineRequest.id, current.id), eq(medicineRequest.status, current.status)));
        if (closed.rowCount !== 1) throw new Refused(REQUEST_MESSAGES.stale);
        label = drugLabel(item);
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "medicine_request",
          entityId: current.id,
          patientId: ctx.patient.id,
          action: "issued",
          summary: `Medicine issued by Pharmacy and charged: ${label} × ${current.qty}, batch ${batch.batchNo}`,
          changes: [
            { field: "Status", from: current.status === "ready" ? "Ready" : "Requested", to: "Issued" },
            { field: "Batch", from: null, to: batch.batchNo },
            { field: "Charged", from: null, to: `₹${shares.amount}` },
          ],
          reason: null,
        });
      })
    );
  } catch (e) {
    if (e instanceof BatchMoved) {
      refreshRequests(req.encounterId);
      await flash(
        `Batch ${batch.batchNo} was drawn down while this screen was open. Nothing was issued and nothing was charged. Issue again.`,
        "error"
      );
      redirect(WORKLIST);
    }
    throw e;
  }

  refreshRequests(req.encounterId);
  revalidatePath("/pharmacy/stock");
  revalidatePath("/pharmacy");
  await flash(`Issued and charged to the patient: ${label} × ${req.qty} from batch ${batch.batchNo}.`);
  redirect(WORKLIST);
}

export async function markMedicineRequestNotAvailable(fd: FormData) {
  const user = await authorize(["pharmacy"], "markMedicineRequestNotAvailable");
  const requestId = parseId(str(fd, "requestId"));
  if (!requestId) redirect(WORKLIST);
  const sent = submissionOf(fd, "markMedicineRequestNotAvailable", user.id);
  const picked = str(fd, "reason");
  const detail = oneLine(str(fd, "detail"));

  if (!(NOT_AVAILABLE_REASONS as readonly string[]).includes(picked)) {
    await flash("Not closed. Choose why the medicine is not available.", "error");
    redirect(WORKLIST);
  }
  if (picked === "Other" && !detail) {
    await flash("Not closed. Say why the medicine is not available.", "error");
    redirect(WORKLIST);
  }
  const reason = picked === "Other" ? detail : detail ? `${picked}: ${detail}` : picked;
  if (reason.length > REASON_MAX) {
    await flash(`Not closed. Keep the reason to ${REASON_MAX} characters.`, "error");
    redirect(WORKLIST);
  }

  let encounterId = 0;
  await refusing(WORKLIST, () =>
    db.transaction(async (tx) => {
      const req = await lockOpenRequest(tx, requestId);
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx
        .update(medicineRequest)
        .set({ status: "not_available", notAvailableReason: reason, notAvailableBy: user.id, notAvailableAt: now })
        .where(and(eq(medicineRequest.id, req.id), eq(medicineRequest.status, req.status)));
      const item = await tx.select().from(drug).where(eq(drug.id, req.drugId)).then(one);
      encounterId = req.encounterId;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medicine_request",
        entityId: req.id,
        patientId: await patientOf(tx, req.encounterId),
        action: "not_available",
        summary: `Medicine request closed as not available: ${drugLabel(item)} × ${req.qty}`,
        changes: [{ field: "Status", from: req.status === "ready" ? "Ready" : "Requested", to: "Not available" }],
        reason,
      });
    })
  );

  refreshRequests(encounterId);
  await flash("Closed as not available. The ward sees the reason; nothing was charged.");
  redirect(WORKLIST);
}

/* ── Ward stock ─────────────────────────────────────────────────────────── */

/**
 * A dose given to a patient in this ward from the ward's stock: the ward
 * stock falls by the quantity and a Pharmacy line at the drug's unit rate
 * lands on the patient's bill, with its `ward_stock_use` row and posting, in
 * one transaction (owner decision 1). Only for a patient in a bed of this
 * ward now, on a visit not yet billed.
 */
export async function giveFromWardStock(fd: FormData) {
  const user = await authorize(["nurse", "doctor"], "giveFromWardStock");
  const wardId = parseId(str(fd, "wardId"));
  const back = wardStockPath(wardId);
  if (!wardId) redirect(back);
  const sent = submissionOf(fd, "giveFromWardStock", user.id);
  const drugId = parseId(str(fd, "drugId"));
  const admissionId = parseId(str(fd, "admissionId"));
  const qty = parseQty(str(fd, "qty"));

  const refuse = async (why: string): Promise<never> => {
    await flash(`Not recorded. ${why}`, "error");
    redirect(back);
  };
  if (!drugId) return refuse("Choose the ward stock item.");
  if (!admissionId) return refuse("Choose the patient it was given to.");
  if (!qty) return refuse("Enter the quantity given, a whole number from 1 to 10,000.");

  // Which visit to charge: the patient's stay, found among this ward's patients (re-read under the lock below).
  const patients = await wardPatients(wardId);
  const chosen = patients.find((p) => p.admissionId === admissionId);
  if (!chosen) return refuse("That patient is not in a bed on this ward now.");

  let label = "";
  await refusing(back, () =>
    db.transaction(async (tx) => {
      const lock = await lockChargeableEncounter(tx, chosen.encounterId);
      if (lock !== "ok") throw new Refused(REQUEST_MESSAGES.notChargeable);
      const here = (await wardPatients(wardId, tx)).find((p) => p.admissionId === admissionId);
      if (!here) throw new Refused("That patient is no longer in a bed on this ward. Nothing was recorded or charged.");
      await claimSubmission(tx, sent);

      const stock = await tx
        .select()
        .from(wardStock)
        .where(and(eq(wardStock.wardId, wardId), eq(wardStock.drugId, drugId)))
        .for("update")
        .then(first);
      if (!stock) throw new Refused("This ward does not keep that item. Nothing was recorded or charged.");
      if (stock.qtyOnHand < qty) {
        throw new Refused(
          `The ward holds only ${stock.qtyOnHand} of it. Nothing was recorded or charged. Raise a medicine request to Pharmacy instead.`
        );
      }
      const item = await tx.select().from(drug).where(eq(drug.id, drugId)).for("share").then(one);
      const w = await tx.select({ name: ward.name }).from(ward).where(eq(ward.id, wardId)).then(one);
      const ctx = await getBillingContext(here.encounterId, tx);
      if (!ctx) throw new Refused(REQUEST_MESSAGES.stale);
      const now = new Date();
      const rate = item.unitRate;
      const shares = pharmacyShares(qty, rate, ctx.payer);

      await tx
        .update(wardStock)
        .set({ qtyOnHand: stock.qtyOnHand - qty, updatedBy: user.id, updatedAt: now })
        .where(and(eq(wardStock.id, stock.id), eq(wardStock.qtyOnHand, stock.qtyOnHand)));
      label = drugLabel(item);
      const { sourceId } = await chargePharmacyLine(tx, {
        encounterId: here.encounterId,
        description: `${label} · Ward stock, ${w.name}`,
        qty,
        rate,
        shares,
        now,
        sourceKind: "ward_stock_use",
        source: async (billLineId) =>
          (
            await tx
              .insert(wardStockUse)
              .values({
                wardId,
                drugId,
                encounterId: here.encounterId,
                admissionId: here.admissionId,
                qty,
                rate,
                amount: shares.amount,
                givenBy: user.id,
                givenAt: now,
                billLineId,
              })
              .returning({ id: wardStockUse.id })
              .then(one)
          ).id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "ward_stock_use",
        entityId: sourceId,
        patientId: here.patientId,
        action: "given",
        summary: `Given from ${w.name} ward stock and charged: ${label} × ${qty}`,
        changes: [
          { field: "Ward stock", from: String(stock.qtyOnHand), to: String(stock.qtyOnHand - qty) },
          { field: "Charged", from: null, to: `₹${shares.amount}` },
        ],
        reason: null,
      });
    })
  );

  refreshWardStock();
  revalidatePath(`/billing/${chosen.encounterId}`);
  await flash(`Recorded and charged to ${chosen.patientName}: ${label} × ${qty} from ward stock.`);
  redirect(back);
}

/**
 * Pharmacy or the administrator add an item to a ward's stock list (with the
 * count the ward holds now, and its minimum) or change an item's minimum.
 * The level itself changes only by a top-up issued from the store or a dose
 * given, so an item already on the list keeps its count here.
 */
export async function saveWardStockItem(fd: FormData) {
  const user = await authorize(["pharmacy"], "saveWardStockItem");
  const wardId = parseId(str(fd, "wardId"));
  const back = wardStockPath(wardId);
  if (!wardId) redirect(back);
  const sent = submissionOf(fd, "saveWardStockItem", user.id);
  const drugId = parseId(str(fd, "drugId"));
  const minLevel = parseLevel(str(fd, "minLevel"));
  const openingRaw = str(fd, "qtyOnHand");
  const opening = openingRaw.trim() === "" ? 0 : parseLevel(openingRaw);

  const refuse = async (why: string): Promise<never> => {
    await flash(`Not saved. ${why}`, "error");
    redirect(back);
  };
  if (!drugId) return refuse("Choose the item from the drug list.");
  if (minLevel === null) return refuse("Enter the minimum level, a whole number from 0 to 10,000.");
  if (opening === null) return refuse("Enter the count the ward holds now, a whole number from 0 to 10,000.");

  let added = false;
  await refusing(back, () =>
    db.transaction(async (tx) => {
      const w = await tx.select({ id: ward.id, name: ward.name }).from(ward).where(eq(ward.id, wardId)).then(first);
      if (!w) throw new Refused("That ward is not on record.");
      const item = await tx.select().from(drug).where(eq(drug.id, drugId)).then(first);
      if (!item) throw new Refused("That item is not in the drug master.");
      const current = await tx
        .select()
        .from(wardStock)
        .where(and(eq(wardStock.wardId, wardId), eq(wardStock.drugId, drugId)))
        .for("update")
        .then(first);
      await claimSubmission(tx, sent);
      const now = new Date();
      const label = drugLabel(item);
      if (current) {
        if (current.minLevel === minLevel) throw new Refused("The minimum is unchanged. Nothing was saved.");
        await tx.update(wardStock).set({ minLevel, updatedBy: user.id, updatedAt: now }).where(eq(wardStock.id, current.id));
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "ward_stock",
          entityId: current.id,
          patientId: null,
          action: "updated",
          summary: `${w.name} ward stock: minimum for ${label} changed`,
          changes: [{ field: "Minimum level", from: String(current.minLevel), to: String(minLevel) }],
          reason: null,
        });
        return;
      }
      const row = await tx
        .insert(wardStock)
        .values({ wardId, drugId, qtyOnHand: opening, minLevel, updatedBy: user.id, updatedAt: now })
        .returning({ id: wardStock.id })
        .then(one);
      added = true;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "ward_stock",
        entityId: row.id,
        patientId: null,
        action: "created",
        summary: `${w.name} ward stock: ${label} added`,
        changes: [
          { field: "Count on the ward", from: null, to: String(opening) },
          { field: "Minimum level", from: null, to: String(minLevel) },
        ],
        reason: null,
      });
    })
  );

  refreshWardStock();
  await flash(added ? "Item added to the ward's stock." : "Minimum level saved.");
  redirect(back);
}

/**
 * The ward asks the store for more of an item it keeps: an ordinary ward
 * indent (requested -> issued on Ward Indents). One open top-up per ward and
 * item: a second is refused while the first waits on the store.
 */
export async function raiseTopUpIndent(fd: FormData) {
  const user = await authorize(["nurse", "pharmacy"], "raiseTopUpIndent");
  const wardId = parseId(str(fd, "wardId"));
  const back = wardStockPath(wardId);
  if (!wardId) redirect(back);
  const sent = submissionOf(fd, "raiseTopUpIndent", user.id);
  const drugId = parseId(str(fd, "drugId"));
  const qty = parseQty(str(fd, "qty"));
  if (!drugId || !qty) {
    await flash("Not raised. Enter the quantity to ask the store for, a whole number from 1 to 10,000.", "error");
    redirect(back);
  }

  await refusing(back, () =>
    db.transaction(async (tx) => {
      const stock = await tx
        .select()
        .from(wardStock)
        .where(and(eq(wardStock.wardId, wardId), eq(wardStock.drugId, drugId)))
        .for("update")
        .then(first);
      if (!stock) throw new Refused("This ward does not keep that item. Ask Pharmacy to add it to the ward's stock first.");
      const open = await tx
        .select({ id: wardIndent.id })
        .from(wardIndent)
        .where(and(eq(wardIndent.wardId, wardId), eq(wardIndent.drugId, drugId), eq(wardIndent.status, "requested")))
        .then(first);
      if (open) throw new Refused("A top-up of this item is already waiting on the store. Nothing new was raised.");
      await claimSubmission(tx, sent);
      await tx.insert(wardIndent).values({ wardId, drugId, qtyRequested: qty, status: "requested", requestedAt: new Date() });
    })
  );

  refreshWardStock();
  await flash("Top-up indent raised. The store issues it on Ward Indents.");
  redirect(back);
}
