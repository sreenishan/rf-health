"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  auditLog,
  billDiscount,
  billLine,
  discountRequest,
  documentCounter,
  encounter,
  first,
  receipt,
  refund,
} from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { inr } from "@/lib/money";
import { getBillSummary } from "@/lib/billing";
import { isClosedVisit } from "@/lib/visit-closure";
import { isUniqueViolation } from "@/lib/db/errors";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import {
  DISCOUNT_CATEGORY,
  KIND_LABEL,
  MODE_LABEL,
  TEXT_MAX,
  creditOf,
  discountAsked,
  discountLineDescription,
  discountNeedsApproval,
  discountOpen,
  discountRefusal,
  formatDocNo,
  isDiscountReason,
  moneyEntryRefusal,
  paymentCapRefusal,
  receiptKindFor,
  receiptKindRefusal,
  refundOpen,
  refundRefusal,
  rupeesOf,
  type DocumentSeries,
  type PaymentMode,
  type ReceiptKind,
} from "@/lib/payments";

/**
 * Billing: payments, receipts, refunds and discounts (owner approval, 24 Nov
 * 2026; migration 0030). Every action here changes what the patient owes, so
 * each one:
 *
 *  - is refused to the administrator (ADMIN_REFUSED in @/lib/action-roles,
 *    the way void and reversal are, D-09), except deciding an over-limit
 *    discount, which only the administrator does (and cannot apply);
 *  - locks the visit's encounter row first (the lock posting a charge,
 *    generating the final bill and voiding it take), then reads the bill,
 *    the receipts and the refunds inside the same transaction, decides, and
 *    writes the record and its audit row in that transaction, so two desks
 *    acting at once queue and the second decides on what the first wrote;
 *  - guards each change of a stored state on the state it leaves (a receipt
 *    cancelled only while not cancelled; a request approved only while
 *    pending, applied only while approved);
 *  - claims the form's one-time token (@/lib/submission) where a second
 *    press would write a second record.
 *
 * Nothing is edited or deleted: a receipt entered in error is cancelled with
 * a reason, a discount is a new negative line on the bill, a refund a new
 * row. Amounts are whole rupees, read from the form and checked here, never
 * computed in the browser.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Thrown inside a transaction to roll it back, carrying the sentence to show. */
class Refused extends Error {}

/** The screens a payment form is posted from; anything else goes back to the visit's billing page. */
function backOf(formData: FormData, encounterId: number): string {
  const asked = String(formData.get("back") ?? "");
  const allowed = [`/billing/${encounterId}`, `/billing/payments/${encounterId}`, "/billing/discounts"];
  return allowed.includes(asked) ? asked : `/billing/${encounterId}`;
}

function refresh(encounterId: number) {
  revalidatePath("/billing");
  revalidatePath("/billing/history");
  revalidatePath("/billing/payments");
  revalidatePath("/billing/collections");
  revalidatePath("/billing/discounts");
  revalidatePath(`/billing/${encounterId}`);
  revalidatePath(`/billing/payments/${encounterId}`);
  revalidatePath(`/print/bill/${encounterId}`);
}

function idOf(raw: FormDataEntryValue | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Optional text from a form: trimmed, null when blank. */
function textOf(raw: FormDataEntryValue | null): string | null {
  const s = String(raw ?? "").trim();
  return s ? s : null;
}

/**
 * Inside a transaction: lock the visit's encounter row for the rest of it and
 * read what the money rules need. Throws Refused when there is no such visit.
 */
async function lockVisit(tx: Tx, encounterId: number): Promise<{ status: string; patientId: number; closed: boolean }> {
  const enc = await tx
    .select({ status: encounter.status, patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .for("update")
    .then(first);
  if (!enc) throw new Refused("This visit was not found.");
  return { ...enc, closed: isClosedVisit(enc.status) };
}

/**
 * The next number of `series` in the IST year of `at`, taken inside the
 * transaction that writes the document: the counter row is created at 1 or
 * moved on by one, and stays locked until the transaction ends, so a second
 * receipt waits and takes the next number, and a rolled-back one gives its
 * number back. Never reused.
 */
async function nextDocNo(tx: Tx, series: DocumentSeries, at: Date): Promise<string> {
  const year = Number(formatDocNo(series, at, 1).slice(4, 8));
  const [row] = await tx
    .insert(documentCounter)
    .values({ series, year, lastNo: 1 })
    .onConflictDoUpdate({
      target: [documentCounter.series, documentCounter.year],
      set: { lastNo: sql`${documentCounter.lastNo} + 1` },
    })
    .returning({ n: documentCounter.lastNo });
  return formatDocNo(series, at, row.n);
}

/** Write the audit row inside the transaction; the row matches what recordAudit() writes. */
async function audit(
  tx: Tx,
  row: { at: Date; userId: number; encounterId: number; patientId: number; action: string; summary: string; field: string; from: string | null; to: string; reason?: string | null }
) {
  await tx.insert(auditLog).values({
    at: row.at,
    userId: row.userId,
    entity: "bill",
    entityId: row.encounterId,
    patientId: row.patientId,
    action: row.action,
    summary: row.summary,
    changes: [{ field: row.field, from: row.from, to: row.to }],
    reason: row.reason ?? null,
  });
}

/** Run a money transaction; a refusal is flashed on `back`, a unique clash said as `clash`. */
async function decide<T>(back: string, encounterId: number, clash: string, work: () => Promise<T>): Promise<T> {
  try {
    return await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      refresh(encounterId);
      await flash(e.message, "error");
      redirect(back);
    }
    if (isUniqueViolation(e)) {
      refresh(encounterId);
      await flash(clash, "error");
      redirect(back);
    }
    throw e;
  }
}

/* ── Receipts ────────────────────────────────────────────────────────────── */

/**
 * Take money against a visit: a Deposit while it is open, a Payment against
 * its final bill (`receiptKindFor`; the form says which it offered, and a
 * visit billed or voided since the screen opened is refused rather than
 * recorded as the other kind). A payment never exceeds the balance due; a
 * deposit has no cap. Every mode but cash needs its reference. The receipt
 * gets the next RCP number of the year. Billing and the front desk.
 */
export async function takeReceipt(formData: FormData): Promise<void> {
  const user = await authorize(["billing", "front_desk"], "takeReceipt");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing/payments");
  const back = backOf(formData, encounterId);
  const kind = String(formData.get("kind") ?? "");
  const amount = rupeesOf(formData.get("amount"));
  const mode = String(formData.get("mode") ?? "");
  const reference = String(formData.get("reference") ?? "").trim();
  const paidBy = textOf(formData.get("paidBy"));
  const sent = submissionOf(formData, "takeReceipt", user.id);

  const refused =
    moneyEntryRefusal(amount, mode, reference) ??
    (paidBy && paidBy.length > TEXT_MAX ? `Keep the name of who paid to ${TEXT_MAX} characters.` : null);
  if (refused) {
    await flash(`Nothing was recorded. ${refused}`, "error");
    redirect(back);
  }

  const now = new Date();
  const done = await decide(back, encounterId, "That receipt number was just taken. Take the receipt again.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      const kindRefused = receiptKindRefusal(visit.status, visit.closed, kind);
      if (kindRefused) throw new Refused(`Nothing was recorded. ${kindRefused}`);
      const taken = receiptKindFor(visit.status, visit.closed) as ReceiptKind;
      const bill = await getBillSummary(encounterId, tx);
      const capped = paymentCapRefusal(taken, amount!, bill.balance);
      if (capped) throw new Refused(`Nothing was recorded. ${capped}`);

      await claimSubmission(tx, sent);
      const receiptNo = await nextDocNo(tx, "RCP", now);
      await tx.insert(receipt).values({
        receiptNo,
        encounterId,
        kind: taken,
        mode: mode as PaymentMode,
        reference: reference || null,
        amount: amount!,
        paidBy,
        receivedBy: user.id,
        receivedAt: now,
      });
      const what = `${KIND_LABEL[taken]} ${receiptNo}: ${inr(amount!)} by ${MODE_LABEL[mode as PaymentMode].toLowerCase()}${reference ? ` (ref ${reference})` : ""}`;
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "received",
        summary: `${what} received`,
        field: "Receipt",
        from: null,
        to: what,
      });
      return { receiptNo, kind: taken };
    })
  );

  refresh(encounterId);
  await flash(`${KIND_LABEL[done.kind]} of ${inr(amount!)} recorded as receipt ${done.receiptNo}.`);
  redirect(back);
}

/**
 * Cancel a receipt entered in error, with a reason. It stays on record,
 * marked cancelled, and its amount no longer counts. Billing only. Refused
 * for a receipt already cancelled (two presses, or two desks).
 */
export async function cancelReceipt(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "cancelReceipt");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing/payments");
  const back = backOf(formData, encounterId);
  const receiptId = idOf(formData.get("receiptId"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!receiptId) {
    await flash("Choose the receipt to cancel.", "error");
    redirect(back);
  }
  if (!reason || reason.length > TEXT_MAX) {
    await flash(
      reason ? `Nothing was cancelled. Keep the reason to ${TEXT_MAX} characters.` : "Nothing was cancelled. Say why the receipt is cancelled.",
      "error"
    );
    redirect(back);
  }

  const now = new Date();
  const done = await decide(back, encounterId, "That receipt has already been cancelled.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      const r = await tx
        .select()
        .from(receipt)
        .where(and(eq(receipt.id, receiptId), eq(receipt.encounterId, encounterId)))
        .then(first);
      if (!r) throw new Refused("That receipt is not on this visit.");
      if (r.cancelledAt) throw new Refused(`Receipt ${r.receiptNo} has already been cancelled.`);
      const cancelled = await tx
        .update(receipt)
        .set({ cancelledBy: user.id, cancelledAt: now, cancelReason: reason })
        .where(and(eq(receipt.id, receiptId), isNull(receipt.cancelledAt)));
      if (cancelled.rowCount !== 1) throw new Refused(`Receipt ${r.receiptNo} has already been cancelled.`);
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "cancelled",
        summary: `Receipt ${r.receiptNo} (${inr(r.amount)}) cancelled; its amount no longer counts`,
        field: "Receipt",
        from: `${r.receiptNo} · ${inr(r.amount)}`,
        to: "Cancelled",
        reason,
      });
      return r;
    })
  );

  refresh(encounterId);
  await flash(`Receipt ${done.receiptNo} cancelled. ${inr(done.amount)} no longer counts towards the balance.`);
  redirect(back);
}

/* ── Discounts ───────────────────────────────────────────────────────────── */

/** Write a discount on the bill: its negative line (patient share only) and its bill_discount row. */
async function writeDiscount(
  tx: Tx,
  d: { encounterId: number; amount: number; percent: number | null; reason: string; note: string | null; requestId: number | null; userId: number; at: Date }
) {
  const reason = d.reason as Parameters<typeof discountLineDescription>[0];
  const [line] = await tx
    .insert(billLine)
    .values({
      encounterId: d.encounterId,
      category: DISCOUNT_CATEGORY,
      description: discountLineDescription(reason, d.percent),
      qty: 1,
      rate: -d.amount,
      amount: -d.amount,
      payerShare: 0,
      patientShare: -d.amount,
      createdAt: d.at,
    })
    .returning({ id: billLine.id });
  await tx.insert(billDiscount).values({
    encounterId: d.encounterId,
    billLineId: line.id,
    amount: d.amount,
    percent: d.percent,
    reason,
    note: d.note,
    requestId: d.requestId,
    givenBy: d.userId,
    givenAt: d.at,
  });
}

/**
 * Give a discount on the patient's share, before the final bill, with a
 * reason from the fixed list and an optional note; an amount or a
 * percentage of the patient share. Never more than the patient share left.
 * Within the limit (the visit's discounts, with this one, at most ₹5,000 and
 * at most 20% of the patient share) it is applied at once: a negative line in
 * category Discount. Above it, nothing reaches the bill: a discount request
 * waits for the administrator's approval, and billing applies it once
 * approved. One open request per visit. Billing only.
 */
export async function applyDiscount(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "applyDiscount");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing");
  const back = backOf(formData, encounterId);
  const reason = String(formData.get("reason") ?? "");
  const note = textOf(formData.get("note"));
  const sent = submissionOf(formData, "applyDiscount", user.id);
  if (!isDiscountReason(reason)) {
    await flash("Nothing was given. Choose the reason for the discount.", "error");
    redirect(back);
  }
  if (note && note.length > TEXT_MAX) {
    await flash(`Nothing was given. Keep the note to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }

  const now = new Date();
  const done = await decide(back, encounterId, "A discount request is already open on this visit.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      if (!discountOpen(visit.status, visit.closed)) {
        throw new Refused("Nothing was given. A discount is given before the final bill; void the bill first to correct it.");
      }
      const bill = await getBillSummary(encounterId, tx);
      const chargesShare = bill.patientTotal + bill.discounts;
      const asked = discountAsked(formData.get("amount"), formData.get("percent"), chargesShare);
      if ("refusal" in asked) throw new Refused(`Nothing was given. ${asked.refusal}`);
      const over = discountRefusal(asked.amount, bill.patientTotal);
      if (over) throw new Refused(`Nothing was given. ${over}`);
      const open = await tx
        .select({ id: discountRequest.id })
        .from(discountRequest)
        .where(and(eq(discountRequest.encounterId, encounterId), inArray(discountRequest.status, ["pending", "approved"])))
        .then(first);
      if (open) throw new Refused("Nothing was given. A discount request is already open on this visit: apply or withdraw it first.");

      await claimSubmission(tx, sent);
      const what = `${inr(asked.amount)}${asked.percent ? ` (${asked.percent}% of the patient share)` : ""}, ${reason}`;
      if (discountNeedsApproval(asked.amount, bill.discounts, chargesShare)) {
        await tx.insert(discountRequest).values({
          encounterId,
          amount: asked.amount,
          percent: asked.percent,
          reason,
          note,
          status: "pending",
          requestedBy: user.id,
          requestedAt: now,
        });
        await audit(tx, {
          at: now,
          userId: user.id,
          encounterId,
          patientId: visit.patientId,
          action: "requested",
          summary: `Discount of ${what} sent for the administrator's approval`,
          field: "Discount",
          from: null,
          to: `Awaiting approval: ${inr(asked.amount)}`,
          reason: note ? `${reason}. ${note}` : reason,
        });
        return { requested: true, amount: asked.amount };
      }
      await writeDiscount(tx, { encounterId, amount: asked.amount, percent: asked.percent, reason, note, requestId: null, userId: user.id, at: now });
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "applied",
        summary: `Discount of ${what} applied to the patient share`,
        field: "Discount",
        from: null,
        to: `− ${inr(asked.amount)}`,
        reason: note ? `${reason}. ${note}` : reason,
      });
      return { requested: false, amount: asked.amount };
    })
  );

  refresh(encounterId);
  await flash(
    done.requested
      ? `The discount of ${inr(done.amount)} is above the approval limit, so it was sent to the administrator. Apply it here once it is approved.`
      : `Discount of ${inr(done.amount)} applied to the patient share.`
  );
  redirect(back);
}

/**
 * Apply a discount the administrator approved: the same negative line, with
 * its bill_discount row naming the request, and the request moved from
 * approved to applied. Still before the final bill, and still never more than
 * the patient share left (it may have fallen since the request). Billing only.
 */
export async function applyApprovedDiscount(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "applyApprovedDiscount");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing");
  const back = backOf(formData, encounterId);
  const requestId = idOf(formData.get("requestId"));
  if (!requestId) redirect(back);

  const now = new Date();
  const done = await decide(back, encounterId, "That discount has already been applied.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      if (!discountOpen(visit.status, visit.closed)) {
        throw new Refused("Nothing was applied. A discount is applied before the final bill; void the bill first to correct it.");
      }
      const req = await tx
        .select()
        .from(discountRequest)
        .where(and(eq(discountRequest.id, requestId), eq(discountRequest.encounterId, encounterId)))
        .then(first);
      if (!req) throw new Refused("That discount request is not on this visit.");
      if (req.status !== "approved") {
        throw new Refused(
          req.status === "applied" ? "That discount has already been applied." : "Nothing was applied. That discount has not been approved."
        );
      }
      const bill = await getBillSummary(encounterId, tx);
      const over = discountRefusal(req.amount, bill.patientTotal);
      if (over) throw new Refused(`Nothing was applied. ${over} Withdraw the request and give a new discount.`);
      const moved = await tx
        .update(discountRequest)
        .set({ status: "applied" })
        .where(and(eq(discountRequest.id, requestId), eq(discountRequest.status, "approved")));
      if (moved.rowCount !== 1) throw new Refused("That discount has already been applied.");
      await writeDiscount(tx, {
        encounterId,
        amount: req.amount,
        percent: req.percent,
        reason: req.reason,
        note: req.note,
        requestId: req.id,
        userId: user.id,
        at: now,
      });
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "applied",
        summary: `Approved discount of ${inr(req.amount)} (${req.reason}) applied to the patient share`,
        field: "Discount",
        from: `Approved: ${inr(req.amount)}`,
        to: `− ${inr(req.amount)}`,
        reason: req.note ? `${req.reason}. ${req.note}` : req.reason,
      });
      return req;
    })
  );

  refresh(encounterId);
  await flash(`Approved discount of ${inr(done.amount)} applied to the patient share.`);
  redirect(back);
}

/** Withdraw an open discount request (pending or approved, not yet applied). Billing only. */
export async function withdrawDiscountRequest(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "withdrawDiscountRequest");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing");
  const back = backOf(formData, encounterId);
  const requestId = idOf(formData.get("requestId"));
  if (!requestId) redirect(back);

  const now = new Date();
  const done = await decide(back, encounterId, "That discount request is no longer open.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      const req = await tx
        .select()
        .from(discountRequest)
        .where(and(eq(discountRequest.id, requestId), eq(discountRequest.encounterId, encounterId)))
        .then(first);
      if (!req) throw new Refused("That discount request is not on this visit.");
      // Out of pending, decided_by and decided_at record who took it out (the
      // migration's CHECK); an approved request keeps its approver and time.
      const moved = await tx
        .update(discountRequest)
        .set({
          status: "withdrawn",
          decidedBy: sql`coalesce(${discountRequest.decidedBy}, ${user.id})`,
          decidedAt: sql`coalesce(${discountRequest.decidedAt}, ${now})`,
        })
        .where(and(eq(discountRequest.id, requestId), inArray(discountRequest.status, ["pending", "approved"])));
      if (moved.rowCount !== 1) throw new Refused("That discount request is no longer open.");
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "withdrawn",
        summary: `Discount request of ${inr(req.amount)} (${req.reason}) withdrawn`,
        field: "Discount",
        from: req.status === "approved" ? `Approved: ${inr(req.amount)}` : `Awaiting approval: ${inr(req.amount)}`,
        to: "Withdrawn",
      });
      return req;
    })
  );

  refresh(encounterId);
  await flash(`Discount request of ${inr(done.amount)} withdrawn.`);
  redirect(back);
}

/**
 * The administrator approves or rejects a discount above the approval limit
 * (a rejection says why). Approving does not apply it: billing does. Only a
 * pending request is decided, and approval only while the visit is open for
 * a discount. Not refused to the administrator: this is the administrator's
 * own decision, no other role makes it.
 */
export async function decideDiscountRequest(formData: FormData): Promise<void> {
  const user = await authorize(["admin"]);
  const requestId = idOf(formData.get("requestId"));
  const decision = String(formData.get("decision") ?? "");
  const note = textOf(formData.get("decisionNote"));
  const req = requestId
    ? await db.select().from(discountRequest).where(eq(discountRequest.id, requestId)).then(first)
    : undefined;
  if (!req) redirect("/billing/discounts");
  const encounterId = req.encounterId;
  const back = backOf(formData, encounterId);
  if (decision !== "approve" && decision !== "reject") {
    await flash("Choose to approve or reject the discount.", "error");
    redirect(back);
  }
  if (decision === "reject" && !note) {
    await flash("Nothing was decided. Say why the discount is rejected.", "error");
    redirect(back);
  }
  if (note && note.length > TEXT_MAX) {
    await flash(`Nothing was decided. Keep the note to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }

  const now = new Date();
  const approve = decision === "approve";
  await decide(back, encounterId, "That discount request has already been decided.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      if (approve && !discountOpen(visit.status, visit.closed)) {
        throw new Refused("This visit's final bill has been raised, so the discount can no longer be applied. Reject the request instead.");
      }
      const moved = await tx
        .update(discountRequest)
        .set({ status: approve ? "approved" : "rejected", decidedBy: user.id, decidedAt: now, decisionNote: note })
        .where(and(eq(discountRequest.id, req.id), eq(discountRequest.status, "pending")));
      if (moved.rowCount !== 1) throw new Refused("That discount request has already been decided.");
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: approve ? "approved" : "rejected",
        summary: `Discount request of ${inr(req.amount)} (${req.reason}) ${approve ? "approved; billing applies it" : "rejected"}`,
        field: "Discount",
        from: `Awaiting approval: ${inr(req.amount)}`,
        to: approve ? "Approved" : "Rejected",
        reason: note,
      });
    })
  );

  refresh(encounterId);
  await flash(
    approve
      ? `Discount of ${inr(req.amount)} approved. Billing applies it to the bill.`
      : `Discount of ${inr(req.amount)} rejected.`
  );
  redirect(back);
}

/* ── Refunds ─────────────────────────────────────────────────────────────── */

/**
 * Pay money back from the visit's credit: after the final bill (or on a visit
 * closed without a consultation), never more than the credit (receipts and
 * the advance, less the patient share and earlier refunds), with a reason.
 * The voucher gets the next RFD number of the year. Billing only.
 */
export async function refundCredit(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "refundCredit");
  const encounterId = idOf(formData.get("encounterId"));
  if (!encounterId) redirect("/billing");
  const back = backOf(formData, encounterId);
  const amount = rupeesOf(formData.get("amount"));
  const mode = String(formData.get("mode") ?? "");
  const reference = String(formData.get("reference") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  const sent = submissionOf(formData, "refundCredit", user.id);

  const refused =
    moneyEntryRefusal(amount, mode, reference) ??
    (!reason ? "Say why the money is refunded." : reason.length > TEXT_MAX ? `Keep the reason to ${TEXT_MAX} characters.` : null);
  if (refused) {
    await flash(`Nothing was refunded. ${refused}`, "error");
    redirect(back);
  }

  const now = new Date();
  const done = await decide(back, encounterId, "That refund number was just taken. Refund again.", () =>
    db.transaction(async (tx) => {
      const visit = await lockVisit(tx, encounterId);
      if (!refundOpen(visit.status, visit.closed)) {
        throw new Refused("Nothing was refunded. Credit is refunded once the final bill is raised, when the patient share is final.");
      }
      const bill = await getBillSummary(encounterId, tx);
      const over = refundRefusal(amount!, creditOf(bill));
      if (over) throw new Refused(`Nothing was refunded. ${over}`);

      await claimSubmission(tx, sent);
      const refundNo = await nextDocNo(tx, "RFD", now);
      await tx.insert(refund).values({
        refundNo,
        encounterId,
        mode: mode as PaymentMode,
        reference: reference || null,
        amount: amount!,
        reason,
        refundedBy: user.id,
        refundedAt: now,
      });
      const what = `Refund ${refundNo}: ${inr(amount!)} by ${MODE_LABEL[mode as PaymentMode].toLowerCase()}${reference ? ` (ref ${reference})` : ""}`;
      await audit(tx, {
        at: now,
        userId: user.id,
        encounterId,
        patientId: visit.patientId,
        action: "issued",
        summary: `${what} paid from the visit's credit`,
        field: "Refund",
        from: null,
        to: what,
        reason,
      });
      return { refundNo };
    })
  );

  refresh(encounterId);
  await flash(`Refund of ${inr(amount!)} paid as voucher ${done.refundNo}.`);
  redirect(back);
}
