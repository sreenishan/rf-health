import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  DISCOUNT_APPROVAL_AMOUNT,
  DISCOUNT_APPROVAL_PERCENT,
  DISCOUNT_CATEGORY,
  balanceOf,
  creditOf,
  discountAsked,
  discountFromPercent,
  discountNeedsApproval,
  discountOpen,
  discountRefusal,
  formatDocNo,
  moneyEntryRefusal,
  paymentCapRefusal,
  receiptKindFor,
  receiptKindRefusal,
  refundOpen,
  refundRefusal,
  rupeesOf,
  settlementOf,
} from "../src/lib/payments";
import { ACTION_ROLES, ADMIN_REFUSED, MONEY_ACTIONS, canAct, type ActionName } from "../src/lib/action-roles";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import { BILL_CATEGORIES } from "../src/lib/constants";

/**
 * Billing: payments, receipts, refunds and discounts (owner approval, 24 Nov
 * 2026; migration 0030), checked without a browser or a database: the money
 * rules in src/lib/payments.ts (the balance, the credit a refund may not
 * exceed, a discount never above the patient share, the approval limit, the
 * kind of receipt a visit takes, what a receipt or refund must carry, the
 * document numbers), who may do each (action-roles, access), and that the
 * actions hold them where it counts: each one names itself to the role check,
 * locks the visit, decides inside its transaction and writes its audit row
 * there. The screens and the server are driven in billing-payments.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const ROLES = Object.keys(NAV_BY_ROLE) as Role[];
const fd = (v: string | null) => v;

/* ── The balance ─────────────────────────────────────────────────────────── */

test("balance = patient share (net of discounts) − admission advance − receipts + refunds; due, settled or credit", () => {
  expect(balanceOf({ patientTotal: 4250, advance: 0, received: 0, refunded: 0 })).toBe(4250);
  expect(balanceOf({ patientTotal: 4250, advance: 0, received: 1250, refunded: 0 })).toBe(3000);
  // The advance typed at admission (a stay admitted before receipts) counts like a receipt.
  expect(balanceOf({ patientTotal: 4250, advance: 20000, received: 0, refunded: 0 })).toBe(-15750);
  // A refund paid out of the credit brings the balance back towards nothing.
  expect(balanceOf({ patientTotal: 4250, advance: 20000, received: 0, refunded: 15750 })).toBe(0);
  expect(balanceOf({ patientTotal: 600, advance: 0, received: 1000, refunded: 100 })).toBe(-300);
  expect(settlementOf(1)).toBe("due");
  expect(settlementOf(0)).toBe("settled");
  expect(settlementOf(-1)).toBe("credit");
});

test("credit is what the patient paid beyond the balance, never negative", () => {
  expect(creditOf({ patientTotal: 600, advance: 0, received: 1000, refunded: 0 })).toBe(400);
  expect(creditOf({ patientTotal: 600, advance: 0, received: 1000, refunded: 400 })).toBe(0);
  expect(creditOf({ patientTotal: 600, advance: 0, received: 100, refunded: 0 })).toBe(0);
});

/* ── Refunds ─────────────────────────────────────────────────────────────── */

test("a refund never exceeds the credit, and needs some", () => {
  expect(refundRefusal(400, 400)).toBeNull();
  expect(refundRefusal(1, 400)).toBeNull();
  expect(refundRefusal(401, 400)).toBe("The refund cannot be more than the credit, ₹400.");
  expect(refundRefusal(1, 0)).toBe("This visit has no credit to refund.");
});

test("a refund is paid once the patient share is final: billed, or closed without a consultation", () => {
  expect(refundOpen("billed", false)).toBe(true);
  expect(refundOpen("entered_in_error", true)).toBe(true);
  for (const s of ["waiting", "consulted", "admitted", "discharged"]) expect(refundOpen(s, false), s).toBe(false);
});

/* ── Receipts ────────────────────────────────────────────────────────────── */

test("a visit takes a deposit while open, a payment once billed, nothing once closed without a consultation", () => {
  for (const s of ["waiting", "vitals_done", "consulted", "admitted", "discharged"]) expect(receiptKindFor(s, false), s).toBe("deposit");
  expect(receiptKindFor("billed", false)).toBe("payment");
  expect(receiptKindFor("left_unseen", true)).toBeNull();
  // A form drawn for the other kind (the bill raised or voided since) is refused, never recorded as the other.
  expect(receiptKindRefusal("billed", false, "payment")).toBeNull();
  expect(receiptKindRefusal("billed", false, "deposit")).toMatch(/final bill has been raised since the screen was opened/);
  expect(receiptKindRefusal("consulted", false, "payment")).toMatch(/voided since the screen was opened/);
  expect(receiptKindRefusal("entered_in_error", true, "deposit")).toMatch(/closed without a consultation/);
});

test("a payment never exceeds the balance due; a deposit has no cap", () => {
  expect(paymentCapRefusal("payment", 500, 500)).toBeNull();
  expect(paymentCapRefusal("payment", 501, 500)).toBe("The payment cannot be more than the balance due, ₹500.");
  expect(paymentCapRefusal("payment", 1, 0)).toBe("Nothing is due on this bill, so no payment is taken.");
  expect(paymentCapRefusal("deposit", 50000, 500)).toBeNull();
  expect(paymentCapRefusal("deposit", 50000, -100)).toBeNull();
});

test("what a receipt or refund carries: whole rupees from ₹1, a known mode, a reference for every mode but cash", () => {
  expect(rupeesOf(fd("2000"))).toBe(2000);
  for (const bad of ["", " ", "12.5", "-5", "1e3", "abc", null]) expect(rupeesOf(fd(bad)), String(bad)).toBeNull();
  expect(moneyEntryRefusal(2000, "cash", "")).toBeNull();
  expect(moneyEntryRefusal(2000, "card", "Slip 4411")).toBeNull();
  expect(moneyEntryRefusal(2000, "upi", "")).toBe("A UPI payment needs its UPI transaction ID.");
  expect(moneyEntryRefusal(2000, "card", "")).toBe("A card payment needs its card slip number.");
  expect(moneyEntryRefusal(2000, "bank_transfer", "")).toBe("A bank transfer payment needs its UTR number.");
  expect(moneyEntryRefusal(0, "cash", "")).toMatch(/at least ₹1/);
  expect(moneyEntryRefusal(null, "cash", "")).toMatch(/whole rupees/);
  expect(moneyEntryRefusal(10_000_001, "cash", "")).toMatch(/cannot be more than/);
  expect(moneyEntryRefusal(100, "cheque", "No. 1")).toMatch(/cash, card, UPI or bank transfer/);
  expect(moneyEntryRefusal(100, "card", "x".repeat(301))).toMatch(/300 characters/);
});

/* ── Discounts ───────────────────────────────────────────────────────────── */

test("a discount is never more than the patient share left", () => {
  expect(discountRefusal(500, 500)).toBeNull();
  expect(discountRefusal(501, 500)).toBe("The discount cannot be more than the patient share left, ₹500.");
  expect(discountRefusal(1, 0)).toBe("Nothing of the patient share is left to discount.");
});

test("a discount is given only before the final bill", () => {
  for (const s of ["consulted", "admitted", "discharged"]) expect(discountOpen(s, false), s).toBe(true);
  expect(discountOpen("billed", false)).toBe(false);
  expect(discountOpen("entered_in_error", true)).toBe(false);
});

test("an amount or a percentage of the patient share, never both; a percentage to the nearest rupee, never above the share", () => {
  expect(discountAsked("500", "", 4000)).toEqual({ amount: 500, percent: null });
  expect(discountAsked("", "10", 4250)).toEqual({ amount: 425, percent: 10 });
  expect(discountAsked("", "15", 333)).toEqual({ amount: 50, percent: 15 }); // 49.95 rounds to 50
  expect(discountAsked("", "100", 333)).toEqual({ amount: 333, percent: 100 });
  expect(discountAsked("500", "10", 4000)).toEqual({ refusal: "Give the discount as an amount or as a percentage, not both." });
  expect(discountAsked("", "0", 4000)).toHaveProperty("refusal");
  expect(discountAsked("", "101", 4000)).toHaveProperty("refusal");
  expect(discountAsked("", "1", 40)).toEqual({ refusal: "That percentage of the patient share is less than ₹1." });
  expect(discountAsked("", "", 4000)).toHaveProperty("refusal");
  expect(discountAsked("12.5", "", 4000)).toHaveProperty("refusal");
  expect(discountFromPercent(50, 3)).toBe(2); // 1.5 rounds up, still within the share
  expect(discountFromPercent(100, 7)).toBe(7);
});

test("over ₹5,000 or over 20% of the patient share needs the administrator's approval; the visit's discounts count together", () => {
  expect(DISCOUNT_APPROVAL_AMOUNT).toBe(5000);
  expect(DISCOUNT_APPROVAL_PERCENT).toBe(20);
  // At the limits: applied at once.
  expect(discountNeedsApproval(5000, 0, 100000)).toBe(false);
  expect(discountNeedsApproval(2000, 0, 10000)).toBe(false); // exactly 20%
  // Above either: approval first.
  expect(discountNeedsApproval(5001, 0, 100000)).toBe(true);
  expect(discountNeedsApproval(2001, 0, 10000)).toBe(true);
  expect(discountNeedsApproval(201, 0, 1000)).toBe(true); // ₹201 is small, but over 20%
  // Counted with what was already given, so a large discount cannot pass as several small ones.
  expect(discountNeedsApproval(1000, 4000, 100000)).toBe(false);
  expect(discountNeedsApproval(1001, 4000, 100000)).toBe(true);
  expect(discountNeedsApproval(1000, 1000, 10000)).toBe(false);
  expect(discountNeedsApproval(1001, 1000, 10000)).toBe(true);
});

test("a discount is a Discount line the Add Charge form never offers", () => {
  expect(DISCOUNT_CATEGORY).toBe("Discount");
  expect(BILL_CATEGORIES as readonly string[]).not.toContain(DISCOUNT_CATEGORY);
  // addManualLine refuses the category too (a crafted post), before anything is written.
  const manual = read("src/app/actions/billing.ts");
  expect(manual).toMatch(/if \(category === DISCOUNT_CATEGORY\) \{\s*await flash\("Nothing was added\. A discount is given from the Payments panel/);
});

/* ── Document numbers ────────────────────────────────────────────────────── */

test("receipt and refund numbers: RCP or RFD, the year in India, six digits never cut", () => {
  const at = new Date("2026-11-24T06:00:00Z");
  expect(formatDocNo("RCP", at, 123)).toBe("RCP-2026-000123");
  expect(formatDocNo("RFD", at, 7)).toBe("RFD-2026-000007");
  expect(formatDocNo("RCP", at, 1234567)).toBe("RCP-2026-1234567");
  // 31 Dec 18:30 UTC is already 1 January in India.
  expect(formatDocNo("RCP", new Date("2026-12-31T18:30:00Z"), 1)).toBe("RCP-2027-000001");
  expect(formatDocNo("RCP", new Date("2026-12-31T18:29:59Z"), 1)).toBe("RCP-2026-000001");
});

/* ── Who may do what ─────────────────────────────────────────────────────── */

test("billing and the front desk take money; cancelling, discounts and refunds are billing's; the administrator is refused every one", () => {
  const expected: Record<string, Role[]> = {
    takeReceipt: ["billing", "front_desk"],
    cancelReceipt: ["billing"],
    applyDiscount: ["billing"],
    applyApprovedDiscount: ["billing"],
    withdrawDiscountRequest: ["billing"],
    refundCredit: ["billing"],
  };
  expect([...MONEY_ACTIONS].sort()).toEqual(Object.keys(expected).sort());
  for (const [action, roles] of Object.entries(expected) as [ActionName, Role[]][]) {
    expect(ADMIN_REFUSED.has(action), `${action} is refused to the administrator`).toBe(true);
    for (const role of ROLES) expect(canAct(role, action), `${role} ${action}`).toBe(roles.includes(role));
  }
});

test("only the administrator decides a discount above the limit, and it is not refused one", () => {
  expect(ACTION_ROLES.decideDiscountRequest).toEqual(["admin"]);
  expect(ADMIN_REFUSED.has("decideDiscountRequest")).toBe(false);
  for (const role of ROLES) expect(canAct(role, "decideDiscountRequest"), role).toBe(role === "admin");
});

test("screens and prints: the front desk reaches Payments and Collections only; receipts print for the money desks, vouchers for billing", () => {
  expect(canAccess("front_desk", "/billing/payments")).toBe(true);
  expect(canAccess("front_desk", "/billing/payments/12")).toBe(true);
  expect(canAccess("front_desk", "/billing/collections")).toBe(true);
  for (const p of ["/billing", "/billing/12", "/billing/history", "/billing/discounts", "/billing/patient/3", "/print/bill/12"]) {
    expect(canAccess("front_desk", p), p).toBe(false);
  }
  for (const p of ["/billing/payments", "/billing/payments/12", "/billing/discounts", "/billing/collections"]) {
    expect(canAccess("billing", p), p).toBe(true);
    expect(canAccess("admin", p), p).toBe(true);
    for (const role of ["doctor", "nurse", "lab", "pharmacy", "insurance", "mrd"]) expect(canAccess(role, p), `${role} ${p}`).toBe(false);
  }
  for (const role of ROLES) {
    expect(canAccess(role, "/print/receipt/5"), `${role} receipt`).toBe(["billing", "front_desk", "admin"].includes(role));
    expect(canAccess(role, "/print/collections"), `${role} collections`).toBe(["billing", "front_desk", "admin"].includes(role));
    expect(canAccess(role, "/print/refund/5"), `${role} voucher`).toBe(["billing", "admin"].includes(role));
  }
});

/* ── The actions hold the rules where it counts ──────────────────────────── */

/** Each exported action's body in src/app/actions/payments.ts, by name. */
function actionBodies(): Map<string, string> {
  const src = read("src/app/actions/payments.ts");
  const out = new Map<string, string>();
  const heads = [...src.matchAll(/export async function (\w+)\(formData: FormData\): Promise<void> \{/g)];
  heads.forEach((m, i) => out.set(m[1], src.slice(m.index!, i + 1 < heads.length ? heads[i + 1].index : src.length)));
  return out;
}

test("each money action names itself to the role check, locks the visit, decides and audits inside one transaction", () => {
  const bodies = actionBodies();
  expect([...bodies.keys()].sort()).toEqual([...MONEY_ACTIONS, "decideDiscountRequest"].sort());
  for (const [name, body] of bodies) {
    const roles = ACTION_ROLES[name as ActionName] as readonly string[];
    const own = MONEY_ACTIONS.includes(name as (typeof MONEY_ACTIONS)[number]);
    const call = own
      ? `await authorize(${JSON.stringify([...roles]).replace(/,/g, ", ")}, "${name}");`
      : `await authorize(${JSON.stringify([...roles])});`;
    expect(body.split("\n")[1].trim(), `${name}: the role check is its first statement`).toBe(`const user = ${call}`);
    const tx = body.slice(body.indexOf("db.transaction("));
    expect(tx, `${name}: inside a transaction`).not.toBe("");
    expect(tx.indexOf("lockVisit(tx, encounterId)"), `${name}: the visit is locked first`).toBeGreaterThan(-1);
    expect(tx, `${name}: its audit row in the same transaction`).toMatch(/await audit\(tx, \{/);
  }
  const src = read("src/app/actions/payments.ts");
  expect(src, "the visit row is locked").toMatch(/\.where\(eq\(encounter\.id, encounterId\)\)\s*\.for\("update"\)/);
  // Numbers come from the counter, inside the writing transaction.
  expect(src).toMatch(/onConflictDoUpdate\(\{\s*target: \[documentCounter\.series, documentCounter\.year\],\s*set: \{ lastNo: sql`\$\{documentCounter\.lastNo\} \+ 1` \},/);
  // Guarded transitions: a receipt cancelled only while not cancelled; a request moved only from the state it leaves.
  expect(src).toContain(".where(and(eq(receipt.id, receiptId), isNull(receipt.cancelledAt)));");
  expect(src).toContain('.where(and(eq(discountRequest.id, requestId), eq(discountRequest.status, "approved")));');
  expect(src).toContain('.where(and(eq(discountRequest.id, req.id), eq(discountRequest.status, "pending")));');
  // The refund's cap and the discount's cap are read inside the transaction, from the bill as it stands.
  expect(bodies.get("refundCredit")).toMatch(/const bill = await getBillSummary\(encounterId, tx\);\s*const over = refundRefusal\(amount!, creditOf\(bill\)\);/);
  expect(bodies.get("applyDiscount")).toMatch(/const over = discountRefusal\(asked\.amount, bill\.patientTotal\);/);
  expect(bodies.get("applyDiscount")).toMatch(/if \(discountNeedsApproval\(asked\.amount, bill\.discounts, chargesShare\)\) \{\s*await tx\.insert\(discountRequest\)/);
});

test("an open discount request holds up the final bill, decided behind the same row lock", () => {
  const src = read("src/app/actions/billing.ts");
  const gen = src.slice(src.indexOf("export async function generateFinalBill"), src.indexOf("export async function voidBill"));
  expect(gen).toMatch(/lockChargeableEncounter\(tx, encounterId\)[\s\S]*inArray\(discountRequest\.status, \["pending", "approved"\]\)[\s\S]*return OPEN_DISCOUNT_REQUEST;[\s\S]*\.update\(encounter\)/);
});

/* ── The migration and the reset ─────────────────────────────────────────── */

test("migration 0030: the CHECKs that keep the money right, RLS on, nothing granted, and every new table in the reset", () => {
  const sql = read("drizzle/0030_billing_payments.sql");
  for (const t of ["document_counter", "receipt", "refund", "discount_request", "bill_discount"]) {
    expect(sql, `${t} created`).toContain(`CREATE TABLE IF NOT EXISTS "${t}" (`);
    expect(sql, `${t} RLS`).toContain(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
    expect(sql, `${t} revoked`).toContain(`REVOKE ALL ON TABLE "${t}" FROM anon, authenticated;`);
    expect(sql, `${t} sequence revoked`).toContain(`REVOKE ALL ON SEQUENCE "${t}_id_seq" FROM anon, authenticated;`);
  }
  expect(sql).toContain(`CONSTRAINT "receipt_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000)`);
  expect(sql).toContain(`CONSTRAINT "refund_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000)`);
  expect(sql).toContain(`CONSTRAINT "receipt_mode_check" CHECK ("mode" IN ('cash', 'card', 'upi', 'bank_transfer'))`);
  expect(sql).toContain(`CONSTRAINT "receipt_reference_check" CHECK (("reference" IS NULL OR btrim("reference") <> '') AND ("mode" = 'cash' OR "reference" IS NOT NULL))`);
  expect(sql).toMatch(/CONSTRAINT "receipt_cancelled_check" CHECK \(\("cancelled_by" IS NULL AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL\) OR \("cancelled_by" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL AND btrim\("cancel_reason"\) <> '' AND "cancelled_at" >= "received_at"\)\)/);
  expect(sql).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "discount_request_one_open_idx" ON "discount_request" ("encounter_id") WHERE "status" IN ('pending', 'approved');`);
  const statements = sql.replace(/^--.*$/gm, "");
  // Additive: every statement creates a new table or index, or closes a new table (RLS, REVOKE).
  for (const st of statements.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean)) {
    expect(st, "additive: nothing altered or dropped").toMatch(
      /^(CREATE TABLE IF NOT EXISTS "|CREATE (UNIQUE )?INDEX IF NOT EXISTS "|ALTER TABLE "(document_counter|receipt|refund|discount_request|bill_discount)" ENABLE ROW LEVEL SECURITY;|REVOKE ALL ON (TABLE|SEQUENCE) ")/
    );
  }
  for (const m of sql.matchAll(/CONSTRAINT "(\w+_fk)"/g)) expect(m[1].length, m[1]).toBeLessThan(63);

  // WIPE_ORDER as written (the module imports the server-only database, so it is read from the source).
  const boot = read("src/lib/db/bootstrap.ts");
  const start = boot.indexOf("export const WIPE_ORDER = [");
  expect(start, "WIPE_ORDER is declared").toBeGreaterThan(-1);
  const list = boot.slice(start, boot.indexOf("] as const;", start));
  const snake = (x: string) => x.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  const order: string[] = [...list.replace(/\/\/.*$/gm, "").matchAll(/\bs\.(\w+),/g)].map((m) => snake(m[1]));
  expect(order.length, "every table of the reset read").toBeGreaterThan(80);
  for (const t of ["bill_discount", "discount_request", "receipt", "refund", "document_counter"]) expect(order, t).toContain(t);
  const at = (t: string) => order.indexOf(t);
  expect(at("bill_discount")).toBeLessThan(at("discount_request"));
  expect(at("bill_discount")).toBeLessThan(at("bill_line"));
  for (const t of ["discount_request", "receipt", "refund"]) {
    expect(at(t), `${t} before encounter`).toBeLessThan(at("encounter"));
    expect(at(t), `${t} before app_user`).toBeLessThan(at("app_user"));
  }
  expect(fs.existsSync(path.join(REPO, "drizzle/rollback/0030_billing_payments.down.sql"))).toBe(true);
});
