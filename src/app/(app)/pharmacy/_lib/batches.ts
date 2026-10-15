/**
 * Batch state and first-expiry-first-out: pure maths over batches already read,
 * with no database import, so the counter, the server actions and a pure spec
 * all decide the same way which batch is suggested and which is refused.
 * `./data` re-exports everything here.
 */

/**
 * A batch inside this window is flagged amber. Ninety days is the usual
 * near-expiry review period in a hospital store: long enough to consume the
 * stock or move it, short enough that the flag still means something.
 */
export const EXPIRY_WARNING_DAYS = 90;

const DAY_MS = 86_400_000;

export type BatchState = "ok" | "expiring" | "expired";

export type StockBatch = {
  id: number;
  drugId: number;
  batchNo: string;
  expiryAt: Date;
  qtyOnHand: number;
  state: BatchState;
  /** Negative once the batch is past its expiry. */
  daysToExpiry: number;
};

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

export function batchState(expiryAt: Date, now: Date): BatchState {
  const days = daysBetween(now, expiryAt);
  if (days < 0) return "expired";
  return days <= EXPIRY_WARNING_DAYS ? "expiring" : "ok";
}

export function toStockBatch(
  row: { id: number; drugId: number; batchNo: string; expiryAt: Date; qtyOnHand: number },
  now: Date
): StockBatch {
  return {
    id: row.id,
    drugId: row.drugId,
    batchNo: row.batchNo,
    expiryAt: row.expiryAt,
    qtyOnHand: row.qtyOnHand,
    state: batchState(row.expiryAt, now),
    daysToExpiry: daysBetween(now, row.expiryAt),
  };
}

/**
 * The batch a pharmacist should reach for: nearest expiry among the batches
 * that are still in date and still hold something. Expired stock is never a
 * candidate: it is not stock, it is waste awaiting destruction.
 *
 * One issue comes out of one batch. Where the nearest-expiry batch cannot cover
 * the whole line, the suggestion is what that batch actually holds; the rest
 * stays outstanding and the next issue takes the next batch. That is how a
 * counter works, and it keeps "you cannot take more out of a box than is in it"
 * as a rule with no exceptions.
 */
export function pickBatch(batches: StockBatch[], want: number): { batch: StockBatch; qty: number } | null {
  const candidates = batches
    .filter((b) => b.state !== "expired" && b.qtyOnHand > 0)
    .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id);
  const batch = candidates[0];
  if (!batch) return null;
  return { batch, qty: Math.max(1, Math.min(want, batch.qtyOnHand)) };
}

/* ── Goods inward: the expiry a batch is received with ───────────────────────
 * Everything above trusts `expiry_at`: the issuing order, the amber flag and
 * the counter's refusal of an expired batch. So the date is only ever the one
 * the storekeeper read off the pack, never one the screen chose, and goods
 * inward refuses a batch that is not good for at least one more day. Days are
 * the server's own calendar days (Asia/Kolkata, pinned in instrumentation.ts),
 * read with local-time getters as the stock screen does. */

const pad2 = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` of `d` in the server's clock: what `<input type="date">` takes and posts. */
export function calendarDay(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** The earliest expiry goods inward accepts: tomorrow, as `YYYY-MM-DD`. */
export function earliestReceivableExpiry(now: Date): string {
  return calendarDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

/**
 * A posted `YYYY-MM-DD` expiry, read field by field in the server's clock and
 * set to the last minute of the day: a batch marked "expires 31 Mar" is good
 * for the whole of the 31st. `new Date(string)` would read it as UTC and
 * retire the batch five and a half hours early. Anything that is not a real
 * calendar date is null: 2027-02-31 does not roll over into March.
 */
export function parseExpiryDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 0, 0);
  if (Number.isNaN(d.getTime()) || calendarDay(d) !== m[0]) return null;
  return d;
}

/**
 * The expiry goods inward records, or why it refuses the posted one. A missing
 * or unreadable date is refused, and so is one on or before today: a batch that
 * expires today is waste by tonight and must not enter the store.
 */
export function checkReceiptExpiry(
  value: string,
  now: Date
): { ok: true; expiryAt: Date } | { ok: false; error: string } {
  const posted = value.trim();
  if (!posted) return { ok: false, error: "Enter the expiry date printed on the pack." };
  const expiryAt = parseExpiryDate(posted);
  if (!expiryAt) {
    return { ok: false, error: "The expiry date is not a valid date. Enter it as printed on the pack." };
  }
  const day = calendarDay(expiryAt);
  if (day < earliestReceivableExpiry(now)) {
    return {
      ok: false,
      error:
        day === calendarDay(now)
          ? "This batch expires today. Expired stock cannot be received into the store."
          : "This batch has already expired. Expired stock cannot be received into the store.",
    };
  }
  return { ok: true, expiryAt };
}

/** Everything offerable in a batch picker: in-date first, then expired, so the
 *  suggested batch is the default and the refusable ones sit visibly below. */
export function pickerBatches(batches: StockBatch[]): StockBatch[] {
  const withStock = batches.filter((b) => b.qtyOnHand > 0);
  return [
    ...withStock
      .filter((b) => b.state !== "expired")
      .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id),
    ...withStock
      .filter((b) => b.state === "expired")
      .sort((a, b) => b.expiryAt.getTime() - a.expiryAt.getTime() || a.id - b.id),
  ];
}
