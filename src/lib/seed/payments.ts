import { asc, desc, eq, inArray } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { getBillSummary } from "@/lib/billing";
import { inr } from "@/lib/money";
import {
  DISCOUNT_CATEGORY,
  KIND_LABEL,
  MODE_LABEL,
  discountFromPercent,
  discountLineDescription,
  formatDocNo,
  type DiscountReason,
  type DocumentSeries,
  type PaymentMode,
  type ReceiptKind,
} from "@/lib/payments";
import { istYear } from "@/lib/numbering";
import type { Db } from "./index";

/**
 * Demo payments (billing payments, owner approval 24 Nov 2026; migration
 * 0030). Runs after every visit and bill is seeded. Every name, reference and
 * amount is fictional. Written as the payment actions write them (numbers
 * from the same series, the same discount line and audit rows), so the
 * screens read them exactly as they read the desk's own:
 *
 *  - Final bills paid in each mode: some in full (settled), one in part by
 *    UPI and some not at all (a balance due on the Billing worklist).
 *  - A UPI receipt entered for the wrong amount, cancelled with its reason,
 *    and taken again for the right one.
 *  - A refund: a bill whose admission advance (or a deposit) was more than
 *    the patient share, part of the credit paid back by bank transfer.
 *  - Deposits on stays still in hospital (card and UPI), one of them today,
 *    and one in cash on a discharged stay awaiting its bill.
 *  - A small discount (10% for a senior citizen) on an outpatient bill not
 *    yet raised, and one above the approval limit (Hardship, 30% of the
 *    patient share) pending the administrator's approval on the newest
 *    discharged stay.
 *
 * Times are after the visit and the bill, and never later than now. A
 * missing login or visit leaves its part out, never invented.
 */

const HOUR = 60 * 60 * 1000;

type Login = { id: number; name: string };

export async function seedPayments(db: Db, now: Date): Promise<void> {
  const logins = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role }).from(s.appUser).orderBy(asc(s.appUser.id));
  const billing = logins.filter((l) => l.role === "billing");
  const desk = logins.filter((l) => l.role === "front_desk");
  if (billing.length === 0 || desk.length === 0) return;
  const cashierA: Login = billing[0];
  const cashierB: Login = billing[1] ?? billing[0];
  const deskA: Login = desk[0];

  const clamp = (d: Date) => (d.getTime() > now.getTime() - 60_000 ? new Date(now.getTime() - 60_000) : d);
  const counters = new Map<string, number>();
  const nextNo = (series: DocumentSeries, at: Date) => {
    const key = `${series}:${istYear(at)}`;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    return formatDocNo(series, at, n);
  };
  const audit = (row: { at: Date; userId: number; encounterId: number; patientId: number; action: string; summary: string; field: string; from: string | null; to: string; reason?: string | null }) =>
    db.insert(s.auditLog).values({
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

  type Visit = { id: number; patientId: number; type: string; status: string; startedAt: Date };
  const receive = async (v: Visit, r: { kind: ReceiptKind; mode: PaymentMode; reference?: string; amount: number; by: Login; at: Date; paidBy?: string }) => {
    const at = clamp(r.at);
    const receiptNo = nextNo("RCP", at);
    const [row] = await db
      .insert(s.receipt)
      .values({
        receiptNo,
        encounterId: v.id,
        kind: r.kind,
        mode: r.mode,
        reference: r.reference ?? null,
        amount: r.amount,
        paidBy: r.paidBy ?? null,
        receivedBy: r.by.id,
        receivedAt: at,
      })
      .returning({ id: s.receipt.id });
    const what = `${KIND_LABEL[r.kind]} ${receiptNo}: ${inr(r.amount)} by ${MODE_LABEL[r.mode].toLowerCase()}${r.reference ? ` (ref ${r.reference})` : ""}`;
    await audit({ at, userId: r.by.id, encounterId: v.id, patientId: v.patientId, action: "received", summary: `${what} received`, field: "Receipt", from: null, to: what });
    return { id: row.id, receiptNo, at };
  };

  // ── Final bills: payments in each mode, a cancelled receipt, a refund ─────
  const billed: Visit[] = await db
    .select({ id: s.encounter.id, patientId: s.encounter.patientId, type: s.encounter.type, status: s.encounter.status, startedAt: s.encounter.startedAt })
    .from(s.encounter)
    .where(eq(s.encounter.status, "billed"))
    .orderBy(asc(s.encounter.id));

  const PLAN: { mode: PaymentMode | null; part: number; reference?: string }[] = [
    { mode: "cash", part: 1 },
    { mode: "card", part: 1, reference: "Card slip 004418" },
    { mode: "upi", part: 0.5, reference: "UPI 431902775610" },
    { mode: null, part: 0 },
    { mode: "bank_transfer", part: 1, reference: "UTR SBIN0042119087" },
  ];
  let refunded = false;
  let cancelled = false;
  let planned = 0;
  const unpaid: { v: Visit; billedAt: Date; balance: number }[] = [];
  const refund = async (v: Visit, amount: number, at: Date, reason: string) => {
    const refundNo = nextNo("RFD", at);
    await db.insert(s.refund).values({
      refundNo,
      encounterId: v.id,
      mode: "bank_transfer",
      reference: "UTR HDFC0007731904",
      amount,
      reason,
      refundedBy: cashierA.id,
      refundedAt: at,
    });
    const what = `Refund ${refundNo}: ${inr(amount)} by bank transfer (ref UTR HDFC0007731904)`;
    await audit({ at, userId: cashierA.id, encounterId: v.id, patientId: v.patientId, action: "issued", summary: `${what} paid from the visit's credit`, field: "Refund", from: null, to: what, reason });
    refunded = true;
  };
  for (const v of billed) {
    const bill = await getBillSummary(v.id, db);
    if (bill.lines.length === 0) continue;
    const billedAt = bill.billDate;

    // Credit from the admission advance: pay part of it back.
    if (bill.balance < 0 && !refunded) {
      // Half the credit back (in hundreds), or all of a small one; the rest stays as credit.
      const credit = -bill.balance;
      const amount = credit > 1000 ? Math.floor(credit / 200) * 100 : credit;
      await refund(v, amount, clamp(new Date(billedAt.getTime() + 3 * HOUR)), "Advance collected at admission was more than the patient share");
      continue;
    }
    if (bill.balance <= 0) continue;

    const plan = PLAN[planned % PLAN.length];
    planned += 1;
    if (!plan.mode) {
      unpaid.push({ v, billedAt, balance: bill.balance });
      continue;
    }
    // In full, or about half (in hundreds when it is that large).
    const half = Math.floor(bill.balance / 2);
    const amount = plan.part === 1 ? bill.balance : Math.max(1, half >= 100 ? Math.floor(half / 100) * 100 : half);
    const at = new Date(billedAt.getTime() + (1 + (planned % 4)) * HOUR);
    const by = planned % 2 ? cashierA : cashierB;

    if (plan.mode === "upi" && !cancelled) {
      // Entered for the wrong amount, cancelled, taken again for the right one.
      const amountWrong = amount > 100 ? amount - 100 : amount;
      const wrong = await receive(v, { kind: "payment", mode: "upi", reference: plan.reference, amount: amountWrong, by, at });
      const cancelAt = clamp(new Date(wrong.at.getTime() + 10 * 60_000));
      const reason = "Wrong amount entered; taken again for the right amount";
      await db.update(s.receipt).set({ cancelledBy: cashierA.id, cancelledAt: cancelAt, cancelReason: reason }).where(eq(s.receipt.id, wrong.id));
      await audit({
        at: cancelAt,
        userId: cashierA.id,
        encounterId: v.id,
        patientId: v.patientId,
        action: "cancelled",
        summary: `Receipt ${wrong.receiptNo} (${inr(amountWrong)}) cancelled; its amount no longer counts`,
        field: "Receipt",
        from: `${wrong.receiptNo} · ${inr(amountWrong)}`,
        to: "Cancelled",
        reason,
      });
      cancelled = true;
      await receive(v, { kind: "payment", mode: "upi", reference: plan.reference, amount, by, at: new Date(cancelAt.getTime() + 60_000) });
      continue;
    }
    await receive(v, { kind: "payment", mode: plan.mode, reference: plan.reference, amount, by, at, paidBy: plan.mode === "card" ? "Son of the patient" : undefined });
  }

  // No bill had credit from its admission advance: one unpaid bill instead had
  // a deposit taken before it, ₹500 more than its patient share came to, and
  // the ₹500 is refunded. (A deposit before the final bill has no cap.)
  if (!refunded && unpaid.length > 1) {
    const { v, billedAt, balance } = unpaid[0];
    const at = new Date(Math.max(v.startedAt.getTime() + 60_000, billedAt.getTime() - 30 * 60_000));
    await receive(v, { kind: "deposit", mode: "cash", amount: balance + 500, by: deskA, at });
    await refund(v, 500, clamp(new Date(billedAt.getTime() + 2 * HOUR)), "Deposit taken was more than the final patient share");
  }

  // ── Deposits on stays still in hospital (one today) ───────────────────────
  const inHouse: (Visit & { admittedAt: Date })[] = await db
    .select({ id: s.encounter.id, patientId: s.encounter.patientId, type: s.encounter.type, status: s.encounter.status, startedAt: s.encounter.startedAt, admittedAt: s.admission.admittedAt })
    .from(s.encounter)
    .innerJoin(s.admission, eq(s.admission.encounterId, s.encounter.id))
    .where(eq(s.encounter.status, "admitted"))
    .orderBy(asc(s.admission.admittedAt), asc(s.encounter.id))
    .limit(2);
  if (inHouse[0]) {
    await receive(inHouse[0], { kind: "deposit", mode: "card", reference: "Card slip 007302", amount: 10000, by: deskA, at: new Date(inHouse[0].admittedAt.getTime() + 26 * HOUR), paidBy: "Wife of the patient" });
  }
  if (inHouse[1]) {
    await receive(inHouse[1], { kind: "deposit", mode: "upi", reference: "UPI 432011458827", amount: 5000, by: deskA, at: new Date(now.getTime() - 2 * HOUR) });
  }

  // ── Visits awaiting their final bill: a deposit, a small discount, one pending approval ──
  const billable: Visit[] = await db
    .select({ id: s.encounter.id, patientId: s.encounter.patientId, type: s.encounter.type, status: s.encounter.status, startedAt: s.encounter.startedAt })
    .from(s.encounter)
    .where(inArray(s.encounter.status, ["discharged", "consulted"]))
    .orderBy(desc(s.encounter.startedAt), desc(s.encounter.id));
  const summaries = new Map<number, Awaited<ReturnType<typeof getBillSummary>>>();
  const summaryOf = async (id: number) => {
    if (!summaries.has(id)) summaries.set(id, await getBillSummary(id, db));
    return summaries.get(id)!;
  };

  // The over-limit discount: the newest discharged stay whose patient share is large enough.
  let pendingOn: number | null = null;
  for (const v of billable.filter((x) => x.type === "ipd" && x.status === "discharged")) {
    const bill = await summaryOf(v.id);
    const charges = bill.patientTotal + bill.discounts;
    if (charges < 5000 || bill.patientTotal <= 0) continue;
    const amount = Math.min(bill.patientTotal, Math.floor((charges * 30) / 100));
    const at = clamp(new Date(Math.max(bill.billDate.getTime(), v.startedAt.getTime()) + HOUR));
    const reason: DiscountReason = "Hardship";
    const note = "Daily-wage earner; family asked for help with the bill";
    await db.insert(s.discountRequest).values({ encounterId: v.id, amount, percent: 30, reason, note, status: "pending", requestedBy: cashierA.id, requestedAt: at });
    await audit({
      at,
      userId: cashierA.id,
      encounterId: v.id,
      patientId: v.patientId,
      action: "requested",
      summary: `Discount of ${inr(amount)} (30% of the patient share), ${reason} sent for the administrator's approval`,
      field: "Discount",
      from: null,
      to: `Awaiting approval: ${inr(amount)}`,
      reason: `${reason}. ${note}`,
    });
    // A cash deposit taken at discharge on the same stay.
    await receive(v, { kind: "deposit", mode: "cash", amount: Math.min(5000, Math.max(1, Math.floor(bill.patientTotal / 4 / 100) * 100)), by: deskA, at: new Date(at.getTime() - 30 * 60_000) });
    pendingOn = v.id;
    break;
  }

  // The small discount: the newest consulted outpatient visit with a patient share of ₹200 or more.
  for (const v of billable.filter((x) => x.type === "opd" && x.id !== pendingOn)) {
    const bill = await summaryOf(v.id);
    const charges = bill.patientTotal + bill.discounts;
    if (charges < 200 || bill.discounts > 0) continue;
    const amount = discountFromPercent(10, charges);
    if (amount < 1 || amount > bill.patientTotal) continue;
    const at = clamp(new Date(Math.max(bill.billDate.getTime(), v.startedAt.getTime()) + 30 * 60_000));
    const reason: DiscountReason = "Senior citizen";
    const [line] = await db
      .insert(s.billLine)
      .values({
        encounterId: v.id,
        category: DISCOUNT_CATEGORY,
        description: discountLineDescription(reason, 10),
        qty: 1,
        rate: -amount,
        amount: -amount,
        payerShare: 0,
        patientShare: -amount,
        createdAt: at,
      })
      .returning({ id: s.billLine.id });
    await db.insert(s.billDiscount).values({ encounterId: v.id, billLineId: line.id, amount, percent: 10, reason, note: null, requestId: null, givenBy: cashierB.id, givenAt: at });
    await audit({
      at,
      userId: cashierB.id,
      encounterId: v.id,
      patientId: v.patientId,
      action: "applied",
      summary: `Discount of ${inr(amount)} (10% of the patient share), ${reason} applied to the patient share`,
      field: "Discount",
      from: null,
      to: `− ${inr(amount)}`,
      reason,
    });
    break;
  }

  // ── The numbering counters, as the receipts and refunds above left them ───
  for (const [key, lastNo] of counters) {
    const [series, year] = key.split(":");
    await db
      .insert(s.documentCounter)
      .values({ series: series as DocumentSeries, year: Number(year), lastNo })
      .onConflictDoUpdate({ target: [s.documentCounter.series, s.documentCounter.year], set: { lastNo } });
  }
}
