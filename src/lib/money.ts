/**
 * Every amount in this app is a whole number of rupees (see schema.ts).
 * These helpers are the only place rounding happens — use them so a printed
 * bill's line shares always re-add to its gross total exactly.
 */

/** ₹1,23,456 — Indian digit grouping, no decimals. */
export function inr(amount: number): string {
  const n = Math.round(amount);
  const neg = n < 0;
  const s = Math.abs(n).toString();
  // Indian grouping: last 3 digits, then pairs.
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return `${neg ? "-" : ""}₹${grouped}`;
}

/**
 * Split one line's amount between payer and patient.
 * `copayPercent` is the share the PATIENT pays. The two returned values always
 * sum to `amount` exactly — the patient absorbs the rounding remainder.
 */
export function splitShare(
  amount: number,
  copayPercent: number
): { payerShare: number; patientShare: number } {
  const payerShare = Math.round((amount * (100 - copayPercent)) / 100);
  return { payerShare, patientShare: amount - payerShare };
}

/**
 * Room rent for one bed-day under a payer's room-rate cap (§5.11).
 * The payer bears up to `coveredRoomRate`; anything above it is a
 * patient-borne differential on top of the normal copay on the covered part.
 */
export function splitRoomRent(
  dailyRate: number,
  copayPercent: number,
  coveredRoomRate: number
): { payerShare: number; patientShare: number; differential: number } {
  const covered = Math.min(dailyRate, coveredRoomRate);
  const differential = Math.max(0, dailyRate - coveredRoomRate);
  const onCovered = splitShare(covered, copayPercent);
  return {
    payerShare: onCovered.payerShare,
    patientShare: onCovered.patientShare + differential,
    differential,
  };
}

/** Whole days between two instants, minimum 1 — a same-day stay still bills one bed-day. */
export function bedDays(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime();
  return Math.max(1, Math.ceil(ms / 86_400_000));
}

/** Day-of-stay for the bed board, 1-indexed: admitted today = "Day 1". */
export function dayOfStay(admittedAt: Date, now: Date = new Date()): number {
  const a = new Date(admittedAt.getFullYear(), admittedAt.getMonth(), admittedAt.getDate());
  const n = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(1, Math.round((n.getTime() - a.getTime()) / 86_400_000) + 1);
}
