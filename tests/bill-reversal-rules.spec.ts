import { expect, test } from "@playwright/test";
import { reversalOpen } from "../src/lib/bill-reversal";
import { ENCOUNTER_STATUS, type EncounterStatus } from "../src/lib/constants";

/**
 * GAP-010, checked without a browser: when a charge line can be reversed
 * (`reversalOpen` in src/lib/bill-reversal.ts, which the billing screen asks
 * before offering Reverse and reverseBillLine asks before writing). Only while
 * the visit's final bill is voided: not billed, and at least one bill on it
 * voided. The screens and the server action are driven in bill-reversal.spec.ts.
 *
 * Pure functions only; nothing is read from or written to the demo.
 */

const NOT_BILLED = (Object.keys(ENCOUNTER_STATUS) as EncounterStatus[]).filter((s) => s !== "billed");

/** The statuses voidBill reopens a visit to: a discharged inpatient, a consulted outpatient. */
const REOPENED: EncounterStatus[] = ["discharged", "consulted"];

test("a billed visit: never open, however many of its bills were voided before", () => {
  for (const voids of [0, 1, 3]) expect(reversalOpen("billed", voids), `billed, ${voids} void(s)`).toBe(false);
});

test("a visit not billed with no void: never open, there is no voided bill to correct", () => {
  for (const status of NOT_BILLED) expect(reversalOpen(status, 0), status).toBe(false);
});

test("a visit not billed with a void: open", () => {
  for (const status of REOPENED) {
    expect(reversalOpen(status, 1), `${status}, one void`).toBe(true);
    expect(reversalOpen(status, 2), `${status}, two voids`).toBe(true);
  }
});
