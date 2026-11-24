import { inr } from "@/lib/money";
import { istYear } from "@/lib/numbering";
import {
  DISCOUNT_REASONS,
  DISCOUNT_REQUEST_STATUSES,
  DOCUMENT_SERIES,
  PAYMENT_MODES,
  RECEIPT_KINDS,
} from "@/lib/db/schema";

/**
 * Billing: payments, receipts, refunds and discounts (owner approval, 24 Nov
 * 2026; migration 0030). The rules, as pure functions: the balance, who may
 * do what, what a receipt, a discount and a refund must satisfy, and the
 * document numbers. The server actions (src/app/actions/payments.ts) decide
 * with these under the visit's row lock, the screens ask the same functions
 * before offering a form, and the pure specs check them without a database.
 *
 * MONEY: whole rupees throughout (see schema.ts). Nothing here rounds except
 * a percentage discount, which `discountFromPercent` rounds to the nearest
 * rupee and never above the share it is a percentage of.
 *
 * THE BALANCE of a visit:
 *
 *   patient share of the charges
 *   - discounts (negative bill lines in category Discount, patient share only)
 *   - the advance typed at admission (stays admitted before receipts existed)
 *   - receipts received (deposits and payments, not cancelled)
 *   + refunds paid
 *   = balance due (positive), settled (0) or credit (negative)
 *
 * The bill's lines already net the discounts (`patientTotal` in @/lib/billing
 * is the patient share after them), so `balanceOf` takes the net figure.
 */

export { DISCOUNT_REASONS, DISCOUNT_REQUEST_STATUSES, PAYMENT_MODES, RECEIPT_KINDS };
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type ReceiptKind = (typeof RECEIPT_KINDS)[number];
export type DiscountReason = (typeof DISCOUNT_REASONS)[number];
export type DiscountRequestStatus = (typeof DISCOUNT_REQUEST_STATUSES)[number];
export type DocumentSeries = (typeof DOCUMENT_SERIES)[number];

/** The bill category a discount line is posted under (never offered by Add Charge). */
export const DISCOUNT_CATEGORY = "Discount";

/** Why the final bill waits: a discount request is open (awaiting approval, or approved and not applied). */
export const OPEN_DISCOUNT_REQUEST =
  "A discount on this visit is awaiting the administrator's approval, or approved and not yet applied. Apply or withdraw it before generating the final bill.";

/** A discount above this many rupees needs the administrator's approval first. */
export const DISCOUNT_APPROVAL_AMOUNT = 5000;
/** A discount above this percentage of the patient share needs the administrator's approval first. */
export const DISCOUNT_APPROVAL_PERCENT = 20;

/** The largest single amount a receipt, refund or discount may carry (the migration's CHECKs). */
export const MAX_AMOUNT = 10_000_000;
/** The longest reference, reason, note or name kept. A longer one is refused, never cut. */
export const TEXT_MAX = 300;

export const MODE_LABEL: Record<PaymentMode, string> = {
  cash: "Cash",
  card: "Card",
  upi: "UPI",
  bank_transfer: "Bank transfer",
};

/** What the reference of each mode is, for the form's caption and the refusal. */
export const REFERENCE_LABEL: Record<PaymentMode, string> = {
  cash: "Reference (optional)",
  card: "Card slip number",
  upi: "UPI transaction ID",
  bank_transfer: "UTR number",
};

/** A mode inside a sentence ("by UPI", "a card payment"). */
export const MODE_NOUN: Record<PaymentMode, string> = {
  cash: "cash",
  card: "card",
  upi: "UPI",
  bank_transfer: "bank transfer",
};

/** What a mode's reference is, inside a sentence. */
const REFERENCE_NOUN: Record<PaymentMode, string> = {
  cash: "reference",
  card: "card slip number",
  upi: "UPI transaction ID",
  bank_transfer: "UTR number",
};

export const KIND_LABEL: Record<ReceiptKind, string> = {
  deposit: "Deposit",
  payment: "Payment",
};

export const DISCOUNT_STATUS_LABEL: Record<DiscountRequestStatus, string> = {
  pending: "Awaiting approval",
  approved: "Approved, not yet applied",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  applied: "Applied",
};

export function isPaymentMode(v: string): v is PaymentMode {
  return (PAYMENT_MODES as readonly string[]).includes(v);
}

export function isDiscountReason(v: string): v is DiscountReason {
  return (DISCOUNT_REASONS as readonly string[]).includes(v);
}

/* ── The balance ─────────────────────────────────────────────────────────── */

export type BalanceParts = {
  /** The patient share of the bill's lines, net of discounts (`patientTotal`). */
  patientTotal: number;
  /** The advance typed at admission (0 for a stay admitted after receipts, and for an outpatient). */
  advance: number;
  /** Receipts received and not cancelled. */
  received: number;
  /** Refunds paid. */
  refunded: number;
};

/** Balance due (positive), settled (0) or credit (negative). */
export function balanceOf(p: BalanceParts): number {
  return p.patientTotal - p.advance - p.received + p.refunded;
}

/** The visit's credit: what may be refunded. Never negative. */
export function creditOf(p: BalanceParts): number {
  return Math.max(0, -balanceOf(p));
}

export type Settlement = "due" | "settled" | "credit";

export function settlementOf(balance: number): Settlement {
  return balance > 0 ? "due" : balance < 0 ? "credit" : "settled";
}

/* ── Who may do what, by the visit's state ───────────────────────────────── */

/**
 * The receipt a visit takes now: a Deposit while it is open (not billed and
 * not closed without a consultation), a Payment against its final bill
 * (billed), none on a visit closed without a consultation.
 */
export function receiptKindFor(status: string, closed: boolean): ReceiptKind | null {
  if (status === "billed") return "payment";
  if (closed) return null;
  return "deposit";
}

/** Why no receipt is taken on this visit now, or null. */
export function receiptKindRefusal(status: string, closed: boolean, asked: string): string | null {
  const kind = receiptKindFor(status, closed);
  if (!kind) return "This visit was closed without a consultation, so nothing is collected on it. Refund any credit instead.";
  if (asked !== kind) {
    return kind === "payment"
      ? "This visit's final bill has been raised since the screen was opened, so money is now taken as a payment against it. Review the balance and take it again."
      : "This visit's final bill was voided since the screen was opened, so money is now taken as a deposit. Review the balance and take it again.";
  }
  return null;
}

/** A discount is given only before the final bill: on a visit neither billed nor closed. */
export function discountOpen(status: string, closed: boolean): boolean {
  return status !== "billed" && !closed;
}

/**
 * A refund is paid only once the patient share is final: after the final
 * bill, or on a visit closed without a consultation (it has no bill).
 */
export function refundOpen(status: string, closed: boolean): boolean {
  return status === "billed" || closed;
}

/* ── Checks on what was typed ────────────────────────────────────────────── */

/** A whole number of rupees from a form field, or null when it is not one (a decimal, blank, text). */
export function rupeesOf(raw: FormDataEntryValue | null): number | null {
  const s = String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Why this amount, mode and reference are refused for a receipt or refund, or null. */
export function moneyEntryRefusal(amount: number | null, mode: string, reference: string): string | null {
  if (amount === null || amount < 1) return "Enter the amount in whole rupees, at least ₹1.";
  if (amount > MAX_AMOUNT) return `The amount cannot be more than ${inr(MAX_AMOUNT)}.`;
  if (!isPaymentMode(mode)) return "Choose how the money was paid: cash, card, UPI or bank transfer.";
  if (mode !== "cash" && !reference) return `A ${MODE_NOUN[mode]} payment needs its ${REFERENCE_NOUN[mode]}.`;
  if (reference.length > TEXT_MAX) return `Keep the reference to ${TEXT_MAX} characters.`;
  return null;
}

/** Why a payment of this amount is refused against this balance due, or null. A deposit has no cap. */
export function paymentCapRefusal(kind: ReceiptKind, amount: number, balance: number): string | null {
  if (kind !== "payment") return null;
  if (balance <= 0) return "Nothing is due on this bill, so no payment is taken.";
  if (amount > balance) return `The payment cannot be more than the balance due, ${inr(balance)}.`;
  return null;
}

/** Why a refund of this amount is refused against this credit, or null. */
export function refundRefusal(amount: number, credit: number): string | null {
  if (credit <= 0) return "This visit has no credit to refund.";
  if (amount > credit) return `The refund cannot be more than the credit, ${inr(credit)}.`;
  return null;
}

/**
 * A percentage discount in rupees: `percent` of `share`, to the nearest
 * rupee, never above the share.
 */
export function discountFromPercent(percent: number, share: number): number {
  return Math.min(share, Math.round((share * percent) / 100));
}

/**
 * The discount asked for: an amount, or a percentage of the patient share of
 * the charges (before any discount). Exactly one of the two.
 */
export function discountAsked(
  amountRaw: FormDataEntryValue | null,
  percentRaw: FormDataEntryValue | null,
  chargesShare: number
): { amount: number; percent: number | null } | { refusal: string } {
  const a = String(amountRaw ?? "").trim();
  const p = String(percentRaw ?? "").trim();
  if (a && p) return { refusal: "Give the discount as an amount or as a percentage, not both." };
  if (p) {
    const percent = rupeesOf(p);
    if (percent === null || percent < 1 || percent > 100) return { refusal: "Enter a whole percentage from 1 to 100." };
    const amount = discountFromPercent(percent, chargesShare);
    if (amount < 1) return { refusal: "That percentage of the patient share is less than ₹1." };
    return { amount, percent };
  }
  const amount = rupeesOf(a);
  if (amount === null || amount < 1) return { refusal: "Enter the discount in whole rupees, at least ₹1, or as a percentage." };
  if (amount > MAX_AMOUNT) return { refusal: `The discount cannot be more than ${inr(MAX_AMOUNT)}.` };
  return { amount, percent: null };
}

/**
 * Why a discount of this amount is refused, or null. It comes off the patient
 * share only and never takes it below nothing: `patientTotal` is the patient
 * share net of the discounts already given.
 */
export function discountRefusal(amount: number, patientTotal: number): string | null {
  if (patientTotal <= 0) return "Nothing of the patient share is left to discount.";
  if (amount > patientTotal) return `The discount cannot be more than the patient share left, ${inr(patientTotal)}.`;
  return null;
}

/**
 * Does this discount need the administrator's approval first? It does when
 * the visit's discounts, with this one, come to more than ₹5,000 or more than
 * 20% of the patient share of the charges (before any discount). Counted
 * together, so a large discount cannot pass as several small ones.
 */
export function discountNeedsApproval(amount: number, alreadyGiven: number, chargesShare: number): boolean {
  const total = amount + alreadyGiven;
  return total > DISCOUNT_APPROVAL_AMOUNT || total * 100 > DISCOUNT_APPROVAL_PERCENT * chargesShare;
}

/** A discount line's description on the bill: "Discount · Senior citizen (10%)". */
export function discountLineDescription(reason: DiscountReason, percent: number | null): string {
  return `Discount · ${reason}${percent ? ` (${percent}%)` : ""}`;
}

/* ── Document numbers ────────────────────────────────────────────────────── */

/** The serial part of a receipt or refund number: six digits, zero padded, never cut. */
export const DOC_SERIAL_DIGITS = 6;

/** RCP-2026-000123 or RFD-2026-000007: the `n`th number of the series in the IST year of `at`. */
export function formatDocNo(series: DocumentSeries, at: Date, n: number): string {
  return `${series}-${istYear(at)}-${String(n).padStart(DOC_SERIAL_DIGITS, "0")}`;
}
