import type { StatusTone } from "@/components/ui/tone";

/**
 * Medicine requests and ward stock: the vocabulary (hospital feedback step 4,
 * owner decisions of 18 Nov 2026; migration 0024). Pure data and rules with no
 * server imports, so the screens and the actions share one definition.
 *
 * A nurse or a doctor raises a request for one patient, from the ward or
 * Casualty, on a doctor's order: requested -> ready -> issued, or (from
 * requested or ready) not available with a reason, which closes it. Pharmacy
 * issues exactly the quantity asked (no partial issue) and the issue is
 * charged to the patient's bill as a counter issue is.
 */

export const URGENCIES = ["stat", "urgent", "routine"] as const;
export type Urgency = (typeof URGENCIES)[number];

export const URGENCY_LABEL: Record<Urgency, string> = { stat: "STAT", urgent: "Urgent", routine: "Routine" };
export const URGENCY_TONE: Record<Urgency, StatusTone> = { stat: "critical", urgent: "warn", routine: "neutral" };

/** The Pharmacy worklist's order: STAT first, then Urgent, then Routine. */
export const URGENCY_RANK: Record<Urgency, number> = { stat: 0, urgent: 1, routine: 2 };

export function isUrgency(v: string): v is Urgency {
  return (URGENCIES as readonly string[]).includes(v);
}

export const REQUEST_STATUSES = ["requested", "ready", "issued", "not_available"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  requested: "Requested",
  ready: "Ready",
  issued: "Issued",
  not_available: "Not available",
};
export const REQUEST_STATUS_TONE: Record<RequestStatus, StatusTone> = {
  requested: "info",
  ready: "warn",
  issued: "ok",
  not_available: "critical",
};

/** Still with Pharmacy: on the worklist. */
export const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = ["requested", "ready"];

export function isOpenRequest(status: string): boolean {
  return (OPEN_REQUEST_STATUSES as readonly string[]).includes(status);
}

export type RequestSource = "ward" | "casualty";
export const SOURCE_LABEL: Record<RequestSource, string> = { ward: "Ward", casualty: "Casualty" };

/** Worklist order: open first, by urgency, then oldest first. */
export function worklistOrder(
  a: { urgency: string; requestedAt: Date; id: number },
  b: { urgency: string; requestedAt: Date; id: number }
): number {
  const ra = URGENCY_RANK[a.urgency as Urgency] ?? 9;
  const rb = URGENCY_RANK[b.urgency as Urgency] ?? 9;
  return ra - rb || a.requestedAt.getTime() - b.requestedAt.getTime() || a.id - b.id;
}

/** The largest quantity one request or one ward stock entry takes (int4, and well past any real order). */
export const MAX_QTY = 10_000;
export const NOTES_MAX = 500;
export const REASON_MAX = 300;

/** Why Pharmacy could not supply a request: offered as a list, with Other and its own words. */
export const NOT_AVAILABLE_REASONS = [
  "Out of stock",
  "Not stocked by this pharmacy",
  "Only expired stock on hand",
  "No single batch holds the quantity asked",
  "Other",
] as const;

/** A whole number from 1 to MAX_QTY, or null. */
export function parseQty(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_QTY ? n : null;
}

/** A whole number from 0 to MAX_QTY, or null (a ward stock level or minimum). */
export function parseLevel(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= MAX_QTY ? n : null;
}

/** Is this ward stock item below its minimum (a top-up indent is due)? */
export function belowMinimum(s: { qtyOnHand: number; minLevel: number }): boolean {
  return s.qtyOnHand < s.minLevel;
}

/** The top-up a ward stock item is offered: back up to twice its minimum, at least one (the nurse may change it). */
export function topUpQty(s: { qtyOnHand: number; minLevel: number }): number {
  return Math.max(1, s.minLevel * 2 - s.qtyOnHand);
}

export const REQUEST_MESSAGES = {
  stale: "This request changed while you were looking at it. Check it and try again. Nothing was changed.",
  closed: "This request is already closed. Nothing was changed.",
  notChargeable: "This visit has been billed or closed, so nothing more can be charged to it. Nothing was changed.",
  stayEnded: "This patient's stay has ended. Raise nothing more against it.",
} as const;

/**
 * The batch a request is issued from (no partial issue, owner decision 4):
 * first expiry first out, the first in-date batch that holds the whole
 * quantity. Null when no single batch does (the request is then issued later
 * or marked not available).
 */
export function wholeQtyBatch<B extends { id: number; expiryAt: Date; qtyOnHand: number; state: string }>(
  batches: readonly B[],
  qty: number
): B | null {
  return (
    [...batches]
      .filter((b) => b.state !== "expired" && b.qtyOnHand >= qty)
      .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id)[0] ?? null
  );
}
