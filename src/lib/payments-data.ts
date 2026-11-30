import "server-only";
import { aliasedTable, and, asc, desc, eq, gte, inArray, isNotNull, lt, notInArray, or } from "drizzle-orm";
import {
  db,
  appUser,
  billDiscount,
  billLineReversal,
  discountRequest,
  encounter,
  patient,
  receipt,
  refund,
  type DiscountRequest,
  type Receipt,
  type Refund,
} from "@/lib/db";
import { STATUS_BILLED, billNos, getBillTotals, type BillTotals } from "@/lib/billing";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { PAYMENT_MODES, type PaymentMode } from "@/lib/payments";
import { parseIsoDate } from "@/lib/scheduling";

/**
 * Billing payments (migration 0030): what the Payments panel, the payments
 * worklist, the discount approvals, the collections report and the prints
 * read. Figures come from @/lib/billing (getBillSummary, getBillTotals), so
 * every screen's balance is the same sum; nothing here adds money up its own
 * way except the collections report, which totals the day's receipts and
 * refunds themselves.
 */

const cancelledBy = aliasedTable(appUser, "cancelled_by_user");
const decidedBy = aliasedTable(appUser, "decided_by_user");

export type ReceiptRow = Receipt & { receivedByName: string | null; cancelledByName: string | null };
export type RefundRow = Refund & { refundedByName: string | null };
export type DiscountRow = {
  id: number;
  lineId: number;
  amount: number;
  percent: number | null;
  reason: string;
  note: string | null;
  givenAt: Date;
  givenByName: string | null;
  /** The administrator who approved it, when it was above the approval limit. */
  approvedByName: string | null;
  /** Reversed on a voided bill (bill_line_reversal): it no longer counts. */
  reversed: boolean;
};
export type RequestRow = DiscountRequest & { requestedByName: string | null; decidedByName: string | null };

/** Every receipt, refund, discount and discount request on a visit, newest first (owner, 30 Nov 2026). */
export async function visitPayments(encounterId: number): Promise<{
  receipts: ReceiptRow[];
  refunds: RefundRow[];
  discounts: DiscountRow[];
  requests: RequestRow[];
}> {
  const [receipts, refunds, discounts, requests] = await Promise.all([
    db
      .select({ r: receipt, receivedByName: appUser.name, cancelledByName: cancelledBy.name })
      .from(receipt)
      .leftJoin(appUser, eq(appUser.id, receipt.receivedBy))
      .leftJoin(cancelledBy, eq(cancelledBy.id, receipt.cancelledBy))
      .where(eq(receipt.encounterId, encounterId))
      .orderBy(desc(receipt.receivedAt), desc(receipt.id)),
    db
      .select({ r: refund, refundedByName: appUser.name })
      .from(refund)
      .leftJoin(appUser, eq(appUser.id, refund.refundedBy))
      .where(eq(refund.encounterId, encounterId))
      .orderBy(desc(refund.refundedAt), desc(refund.id)),
    db
      .select({ d: billDiscount, givenByName: appUser.name, approvedByName: decidedBy.name })
      .from(billDiscount)
      .leftJoin(appUser, eq(appUser.id, billDiscount.givenBy))
      .leftJoin(discountRequest, eq(discountRequest.id, billDiscount.requestId))
      .leftJoin(decidedBy, eq(decidedBy.id, discountRequest.decidedBy))
      .where(eq(billDiscount.encounterId, encounterId))
      .orderBy(desc(billDiscount.givenAt), desc(billDiscount.id)),
    db
      .select({ q: discountRequest, requestedByName: appUser.name, decidedByName: decidedBy.name })
      .from(discountRequest)
      .leftJoin(appUser, eq(appUser.id, discountRequest.requestedBy))
      .leftJoin(decidedBy, eq(decidedBy.id, discountRequest.decidedBy))
      .where(eq(discountRequest.encounterId, encounterId))
      .orderBy(desc(discountRequest.requestedAt), desc(discountRequest.id)),
  ]);
  const lineIds = discounts.map((d) => d.d.billLineId);
  const reversed = lineIds.length
    ? new Set(
        (
          await db
            .select({ id: billLineReversal.billLineId })
            .from(billLineReversal)
            .where(inArray(billLineReversal.billLineId, lineIds))
        ).map((r) => r.id)
      )
    : new Set<number>();
  return {
    receipts: receipts.map((x) => ({ ...x.r, receivedByName: x.receivedByName, cancelledByName: x.cancelledByName })),
    refunds: refunds.map((x) => ({ ...x.r, refundedByName: x.refundedByName })),
    discounts: discounts.map((x) => ({
      id: x.d.id,
      lineId: x.d.billLineId,
      amount: x.d.amount,
      percent: x.d.percent,
      reason: x.d.reason,
      note: x.d.note,
      givenAt: x.d.givenAt,
      givenByName: x.givenByName,
      approvedByName: x.d.requestId ? x.approvedByName : null,
      reversed: reversed.has(x.d.billLineId),
    })),
    requests: requests.map((x) => ({ ...x.q, requestedByName: x.requestedByName, decidedByName: x.decidedByName })),
  };
}

/** One visit on the payments worklist, with its bill's figures. */
export type PaymentVisit = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  department: string;
  status: string;
  startedAt: Date;
  billNo: string | null;
  totals: BillTotals;
};

/** The statuses of a visit still in progress: neither billed nor closed without a consultation. */
const DONE_STATUSES = [STATUS_BILLED, ...CLOSED_VISIT_STATUSES];

async function visitsWithTotals(rows: Omit<PaymentVisit, "totals" | "billNo">[]): Promise<PaymentVisit[]> {
  const ids = rows.map((r) => r.encounterId);
  const [totals, numbers] = await Promise.all([getBillTotals(ids), billNos(ids)]);
  return rows.map((r) => ({
    ...r,
    billNo: r.status === STATUS_BILLED ? (numbers.get(r.encounterId) ?? null) : null,
    totals: totals.get(r.encounterId)!,
  }));
}

const VISIT_FIELDS = {
  encounterId: encounter.id,
  patientId: patient.id,
  patientName: patient.name,
  uhid: patient.uhid,
  type: encounter.type,
  department: encounter.department,
  status: encounter.status,
  startedAt: encounter.startedAt,
};

/**
 * The payments worklist:
 *  - `open`: visits in progress, where a deposit is taken: every inpatient
 *    admitted or discharged and not yet billed, every outpatient consulted
 *    and not yet billed, and today's other outpatient visits; newest first.
 *  - `due`: final bills with a balance due, oldest bill first.
 *  - `credit`: final bills (and visits closed without a consultation) with
 *    credit to refund, oldest first.
 */
export async function paymentsWorklist(now: Date = new Date()): Promise<{ open: PaymentVisit[]; due: PaymentVisit[]; credit: PaymentVisit[] }> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [openRows, doneRows] = await Promise.all([
    db
      .select(VISIT_FIELDS)
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(
        and(
          notInArray(encounter.status, DONE_STATUSES),
          or(gte(encounter.startedAt, today), inArray(encounter.status, ["admitted", "discharged", "consulted"]))
        )
      )
      .orderBy(desc(encounter.startedAt), desc(encounter.id)),
    db
      .select(VISIT_FIELDS)
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(inArray(encounter.status, DONE_STATUSES))
      .orderBy(asc(encounter.startedAt), asc(encounter.id)),
  ]);
  const [open, done] = await Promise.all([visitsWithTotals(openRows), visitsWithTotals(doneRows)]);
  const byBillDate = (a: PaymentVisit, b: PaymentVisit) =>
    a.totals.billDate.getTime() - b.totals.billDate.getTime() || a.encounterId - b.encounterId;
  return {
    open,
    due: done.filter((v) => v.status === STATUS_BILLED && v.totals.balance > 0).sort(byBillDate),
    credit: done.filter((v) => v.totals.balance < 0).sort(byBillDate),
  };
}

/** Final bills with a balance due, oldest bill first (the billing worklist's second list). */
export async function balanceDueBills(): Promise<PaymentVisit[]> {
  const rows = await db
    .select(VISIT_FIELDS)
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(encounter.status, STATUS_BILLED));
  const visits = await visitsWithTotals(rows);
  return visits
    .filter((v) => v.totals.balance > 0)
    .sort((a, b) => a.totals.billDate.getTime() - b.totals.billDate.getTime() || a.encounterId - b.encounterId);
}

/** A discount request with its visit, for the approvals list. */
export type RequestListRow = RequestRow & {
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  department: string;
  visitStatus: string;
  totals: BillTotals;
};

/** Discount requests: the pending ones (oldest first), and the 30 decided most recently. */
export async function discountRequestLists(): Promise<{ pending: RequestListRow[]; decided: RequestListRow[] }> {
  const fields = {
    q: discountRequest,
    requestedByName: appUser.name,
    decidedByName: decidedBy.name,
    patientId: patient.id,
    patientName: patient.name,
    uhid: patient.uhid,
    type: encounter.type,
    department: encounter.department,
    visitStatus: encounter.status,
  };
  const base = () =>
    db
      .select(fields)
      .from(discountRequest)
      .innerJoin(encounter, eq(encounter.id, discountRequest.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(appUser, eq(appUser.id, discountRequest.requestedBy))
      .leftJoin(decidedBy, eq(decidedBy.id, discountRequest.decidedBy));
  const [pending, decided] = await Promise.all([
    base().where(eq(discountRequest.status, "pending")).orderBy(asc(discountRequest.requestedAt), asc(discountRequest.id)),
    base()
      .where(isNotNull(discountRequest.decidedAt))
      .orderBy(desc(discountRequest.decidedAt), desc(discountRequest.id))
      .limit(30),
  ]);
  const totals = await getBillTotals([...pending, ...decided].map((r) => r.q.encounterId));
  const shape = (r: (typeof pending)[number]): RequestListRow => ({
    ...r.q,
    requestedByName: r.requestedByName,
    decidedByName: r.decidedByName,
    patientId: r.patientId,
    patientName: r.patientName,
    uhid: r.uhid,
    type: r.type,
    department: r.department,
    visitStatus: r.visitStatus,
    totals: totals.get(r.q.encounterId)!,
  });
  return { pending: pending.map(shape), decided: decided.map(shape) };
}

/* ── Collections ─────────────────────────────────────────────────────────── */

export type CollectionEntry = {
  kind: "receipt" | "cancelled" | "refund";
  id: number;
  number: string;
  at: Date;
  encounterId: number;
  patientName: string;
  uhid: string;
  mode: PaymentMode;
  reference: string | null;
  amount: number;
  /** The cashier whose takings it counts in: who received the receipt (also for its cancellation), who paid the refund. */
  cashierId: number;
  cashierName: string | null;
  /** A cancelled receipt's reason, a refund's reason. */
  note: string | null;
  receiptKind: string | null;
};

export type ModeTotals = { received: number; cancelled: number; refunded: number; net: number };

/**
 * One day's collections, optionally one cashier's:
 *  - received: receipts received that day (cancelled later or not);
 *  - cancelled: receipts cancelled that day, counted against the cashier
 *    who received them;
 *  - refunded: refunds paid that day, by who paid them;
 *  - net = received − cancelled − refunded, per mode and in all.
 * `start` and `end` bound the day (local midnight to midnight).
 */
export async function collections(
  start: Date,
  end: Date,
  cashierId: number | null
): Promise<{ entries: CollectionEntry[]; byMode: Record<PaymentMode, ModeTotals>; total: ModeTotals }> {
  const rcpCashier = cashierId ? eq(receipt.receivedBy, cashierId) : undefined;
  const [received, cancelled, refunds] = await Promise.all([
    db
      .select({ r: receipt, patientName: patient.name, uhid: patient.uhid, cashierName: appUser.name })
      .from(receipt)
      .innerJoin(encounter, eq(encounter.id, receipt.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(appUser, eq(appUser.id, receipt.receivedBy))
      .where(and(gte(receipt.receivedAt, start), lt(receipt.receivedAt, end), rcpCashier)),
    db
      .select({ r: receipt, patientName: patient.name, uhid: patient.uhid, cashierName: appUser.name })
      .from(receipt)
      .innerJoin(encounter, eq(encounter.id, receipt.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(appUser, eq(appUser.id, receipt.receivedBy))
      .where(and(isNotNull(receipt.cancelledAt), gte(receipt.cancelledAt, start), lt(receipt.cancelledAt, end), rcpCashier)),
    db
      .select({ r: refund, patientName: patient.name, uhid: patient.uhid, cashierName: appUser.name })
      .from(refund)
      .innerJoin(encounter, eq(encounter.id, refund.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(appUser, eq(appUser.id, refund.refundedBy))
      .where(and(gte(refund.refundedAt, start), lt(refund.refundedAt, end), cashierId ? eq(refund.refundedBy, cashierId) : undefined)),
  ]);

  const entries: CollectionEntry[] = [
    ...received.map((x) => ({
      kind: "receipt" as const,
      id: x.r.id,
      number: x.r.receiptNo,
      at: x.r.receivedAt,
      encounterId: x.r.encounterId,
      patientName: x.patientName,
      uhid: x.uhid,
      mode: x.r.mode,
      reference: x.r.reference,
      amount: x.r.amount,
      cashierId: x.r.receivedBy,
      cashierName: x.cashierName,
      note: null,
      receiptKind: x.r.kind,
    })),
    ...cancelled.map((x) => ({
      kind: "cancelled" as const,
      id: x.r.id,
      number: x.r.receiptNo,
      at: x.r.cancelledAt!,
      encounterId: x.r.encounterId,
      patientName: x.patientName,
      uhid: x.uhid,
      mode: x.r.mode,
      reference: x.r.reference,
      amount: x.r.amount,
      cashierId: x.r.receivedBy,
      cashierName: x.cashierName,
      note: x.r.cancelReason,
      receiptKind: x.r.kind,
    })),
    ...refunds.map((x) => ({
      kind: "refund" as const,
      id: x.r.id,
      number: x.r.refundNo,
      at: x.r.refundedAt,
      encounterId: x.r.encounterId,
      patientName: x.patientName,
      uhid: x.uhid,
      mode: x.r.mode,
      reference: x.r.reference,
      amount: x.r.amount,
      cashierId: x.r.refundedBy,
      cashierName: x.cashierName,
      note: x.r.reason,
      receiptKind: null,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || b.number.localeCompare(a.number) || b.id - a.id);

  const zero = (): ModeTotals => ({ received: 0, cancelled: 0, refunded: 0, net: 0 });
  const byMode = Object.fromEntries(PAYMENT_MODES.map((m) => [m, zero()])) as Record<PaymentMode, ModeTotals>;
  const total = zero();
  for (const e of entries) {
    const key = e.kind === "receipt" ? "received" : e.kind === "cancelled" ? "cancelled" : "refunded";
    byMode[e.mode][key] += e.amount;
    total[key] += e.amount;
  }
  for (const t of [...Object.values(byMode), total]) t.net = t.received - t.cancelled - t.refunded;
  return { entries, byMode, total };
}

/** The logins that take or pay money (billing and the front desk), for the collections' cashier filter. */
export async function cashierLogins(): Promise<{ id: number; name: string; role: string }[]> {
  return await db
    .select({ id: appUser.id, name: appUser.name, role: appUser.role })
    .from(appUser)
    .where(inArray(appUser.role, ["billing", "front_desk"]))
    .orderBy(asc(appUser.name));
}

/** The day and cashier asked for in the address (?date=YYYY-MM-DD&cashier=<login id>), read the same way by the Collections page and its print. */
export function collectionsFilter(sp: { date?: string; cashier?: string }): { day: Date; cashierId: number | null } {
  const n = Number(sp.cashier);
  return { day: parseIsoDate(sp.date), cashierId: Number.isInteger(n) && n > 0 ? n : null };
}

/** A receipt as its printed slip needs it: the row, its visit, its patient and who received and cancelled it. */
export async function receiptDocument(id: number) {
  const row = await db
    .select({
      r: receipt,
      patient,
      type: encounter.type,
      department: encounter.department,
      status: encounter.status,
      by: appUser.name,
      cancelledByName: cancelledBy.name,
    })
    .from(receipt)
    .innerJoin(encounter, eq(encounter.id, receipt.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .leftJoin(appUser, eq(appUser.id, receipt.receivedBy))
    .leftJoin(cancelledBy, eq(cancelledBy.id, receipt.cancelledBy))
    .where(eq(receipt.id, id))
    .limit(1);
  return row[0] ?? null;
}

/** A refund as its printed voucher needs it: the row, its visit, its patient and who paid it. */
export async function refundDocument(id: number) {
  const row = await db
    .select({ r: refund, patient, type: encounter.type, department: encounter.department, status: encounter.status, by: appUser.name })
    .from(refund)
    .innerJoin(encounter, eq(encounter.id, refund.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .leftJoin(appUser, eq(appUser.id, refund.refundedBy))
    .where(eq(refund.id, id))
    .limit(1);
  return row[0] ?? null;
}
