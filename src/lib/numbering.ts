import { UHID_PREFIX } from "./constants";

/**
 * Document numbers: the UHID, the bill, the pre-authorisation request and the
 * insurance claim. Each carries a year, and the year always comes from the
 * record's own date, read in India Standard Time, never from today's date at
 * render time:
 *
 *   UHID            RFH/2026/00042        registration time (the patient's created_at)
 *   Bill            RFH/B/2026/00042-R1   the visit's started_at (stable across void and reissue)
 *   Pre-auth        RFH/PA/2026/00042     the request's requested_at
 *   Claim           RFH/CL/2026/00042     the claim's submitted_at
 *
 * UHIDs, request numbers and claim numbers are stored when the record is
 * written and never recomputed; the bill number is derived on every render,
 * which is why its date must be one that never moves.
 *
 * Pure functions with no imports beyond constants, so a test can load them
 * without a database or a server.
 */

/** India Standard Time is UTC+05:30 all year round: no daylight saving. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;

/**
 * The calendar year in India at this instant. Independent of the server's own
 * time zone (Vercel runs in UTC, the demo laptop in IST): 31 December 18:30 UTC
 * is already 1 January in India.
 */
export function istYear(at: Date): number {
  const t = at.getTime();
  if (!Number.isFinite(t)) throw new Error("istYear: invalid date");
  return new Date(t + IST_OFFSET_MS).getUTCFullYear();
}

/**
 * The serial part of every number is at least this many digits, zero padded,
 * and never cut: serial 123456 is "123456".
 */
export const SERIAL_DIGITS = 5;

/** The serial part of every number: at least five digits, zero padded. */
function serial5(n: number): string {
  return String(n).padStart(SERIAL_DIGITS, "0");
}

/** "RFH/2026/": every UHID registered at `registeredAt` starts with this. */
export function uhidPrefix(registeredAt: Date): string {
  return `${UHID_PREFIX}/${istYear(registeredAt)}/`;
}

/** RFH/2026/00042: the UHID for this serial, registered at `registeredAt`. */
export function formatUhid(serial: number, registeredAt: Date): string {
  return `${uhidPrefix(registeredAt)}${serial5(serial)}`;
}

/**
 * RFH/B/2026/00042, or RFH/B/2026/00042-R1 for the first reissue after a void.
 * The year is the visit's start, so a bill voided and reissued in a later year
 * keeps its number and only the revision moves.
 */
export function formatBillNo(encounterId: number, startedAt: Date, revision: number): string {
  const base = `${UHID_PREFIX}/B/${istYear(startedAt)}/${serial5(encounterId)}`;
  return revision > 0 ? `${base}-R${revision}` : base;
}

/** RFH/PA/2026/00042: the pre-authorisation request raised at `requestedAt`. */
export function formatPreauthNo(encounterId: number, requestedAt: Date): string {
  return `${UHID_PREFIX}/PA/${istYear(requestedAt)}/${serial5(encounterId)}`;
}

/** RFH/CL/2026/00042: the claim submitted at `submittedAt`. */
export function formatClaimNo(encounterId: number, submittedAt: Date): string {
  return `${UHID_PREFIX}/CL/${istYear(submittedAt)}/${serial5(encounterId)}`;
}
