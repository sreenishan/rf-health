import { expect, test } from "@playwright/test";
import {
  batchState,
  calendarDay,
  checkReceiptExpiry,
  earliestReceivableExpiry,
  parseExpiryDate,
} from "../src/app/(app)/pharmacy/_lib/batches";

/**
 * The expiry goods inward records (GAP-003), checked without a browser against
 * a fixed clock. `receiveBatch` refuses a batch unless `checkReceiptExpiry`
 * accepts its expiry, and the stock screen's date field takes its `min` from
 * `earliestReceivableExpiry`, so the two agree on the first date accepted.
 *
 * Dates are built with local-time constructors, the way the server reads its
 * day (TZ pinned to Asia/Kolkata), so the rules hold in any time zone.
 * Pure functions only; nothing is read from or written to the demo.
 *
 * The browser half (the form opens with no drug and no expiry; a crafted post
 * is refused with nothing written; a real receipt lands) is
 * tests/goods-inward.spec.ts.
 */

/** 15 Oct 2026, 10:30 in the morning. */
const NOW = new Date(2026, 9, 15, 10, 30);

test("the earliest expiry goods inward accepts is tomorrow, also across a month and a year end", () => {
  expect(calendarDay(NOW)).toBe("2026-10-15");
  expect(earliestReceivableExpiry(NOW)).toBe("2026-10-16");
  expect(earliestReceivableExpiry(new Date(2026, 9, 31, 23, 59))).toBe("2026-11-01");
  expect(earliestReceivableExpiry(new Date(2026, 11, 31, 0, 0))).toBe("2027-01-01");
  expect(earliestReceivableExpiry(new Date(2028, 1, 28, 9, 0))).toBe("2028-02-29");
});

test("nothing posted is refused: the expiry is never assumed", () => {
  for (const value of ["", "   "]) {
    const r = checkReceiptExpiry(value, NOW);
    expect(r.ok, JSON.stringify(value)).toBe(false);
    if (!r.ok) expect(r.error).toBe("Enter the expiry date printed on the pack.");
  }
});

test("anything that is not a real calendar date is refused, never rolled over or guessed", () => {
  for (const value of [
    "2027-02-31",
    "2027-13-01",
    "2027-00-10",
    "2027-04-31",
    "2027-02-29",
    "27-10-15",
    "15-10-2027",
    "2027/10/15",
    "2027-10-15T00:00",
    "next year",
    "0026-10-15",
  ]) {
    expect(parseExpiryDate(value), value).toBeNull();
    const r = checkReceiptExpiry(value, NOW);
    expect(r.ok, value).toBe(false);
    if (!r.ok) expect(r.error, value).toMatch(/not a valid date/);
  }
  // A real 29 February is a date.
  expect(parseExpiryDate("2028-02-29")).not.toBeNull();
});

test("an expiry today or in the past is refused; it would be expired stock on the shelf", () => {
  const today = checkReceiptExpiry("2026-10-15", NOW);
  expect(today.ok).toBe(false);
  if (!today.ok) expect(today.error).toBe("This batch expires today. Expired stock cannot be received into the store.");

  for (const value of ["2026-10-14", "2026-09-30", "2025-10-15", "2000-01-01"]) {
    const r = checkReceiptExpiry(value, NOW);
    expect(r.ok, value).toBe(false);
    if (!r.ok) {
      expect(r.error, value).toBe("This batch has already expired. Expired stock cannot be received into the store.");
    }
  }

  // A minute before midnight, today's date is still refused; a minute after, the new day is today and refused in turn.
  expect(checkReceiptExpiry("2026-10-15", new Date(2026, 9, 15, 23, 59)).ok).toBe(false);
  expect(checkReceiptExpiry("2026-10-16", new Date(2026, 9, 16, 0, 1)).ok).toBe(false);
});

test("an expiry from tomorrow on is recorded as posted, good for the whole of that day", () => {
  const tomorrow = checkReceiptExpiry("2026-10-16", NOW);
  expect(tomorrow.ok).toBe(true);
  if (tomorrow.ok) {
    expect(tomorrow.expiryAt.getTime()).toBe(new Date(2026, 9, 16, 23, 59).getTime());
    expect(calendarDay(tomorrow.expiryAt)).toBe("2026-10-16");
    // Received today, the batch is issuable (amber, not expired) until the end of its day.
    expect(batchState(tomorrow.expiryAt, NOW)).toBe("expiring");
    expect(batchState(tomorrow.expiryAt, new Date(2026, 9, 16, 23, 58))).toBe("expiring");
    expect(batchState(tomorrow.expiryAt, new Date(2026, 9, 17, 0, 0))).toBe("expired");
  }
  // Up to the last minute of today, tomorrow is accepted.
  expect(checkReceiptExpiry("2026-10-16", new Date(2026, 9, 15, 23, 59, 30)).ok).toBe(true);

  const later = checkReceiptExpiry(" 2028-03-31 ", NOW);
  expect(later.ok).toBe(true);
  if (later.ok) {
    expect(calendarDay(later.expiryAt)).toBe("2028-03-31");
    expect(batchState(later.expiryAt, NOW)).toBe("ok");
  }
});
