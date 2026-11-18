import { APPROVAL_REQUEST_STATUSES, APPROVAL_REQUEST_TYPES, APPROVAL_STEP_ACTIONS } from "@/lib/db/schema";

/**
 * Hierarchy and approval requests (hospital feedback step 5e, owner approval
 * 18 Nov 2026, step 5 design note section 5; owner's choice "up the chain
 * with limits"): the vocabulary and the pure rules, shared by the request
 * screens and their actions (src/app/actions/requests.ts). No server
 * imports (the schema module only declares tables).
 *
 *  - A staff member with a login and an active staff record raises a request:
 *    Purchase (title, details, an estimated amount of at least ₹1), Asset
 *    transfer (an asset, the department it goes to, a reason; it leaves the
 *    asset's own department) or Other (title, details, an optional amount).
 *  - It goes to the raiser's reporting manager (staff.reports_to). A manager
 *    who has left, has no login or whose login is disabled is skipped, and
 *    the walk carries on up the line; when nobody is left above, the request
 *    goes to the administrator.
 *  - A manager approves (it moves to the next manager up, found the same
 *    way), rejects (closed, with a comment) or returns it for changes (back
 *    to the raiser, with a comment). An approval is final when the manager's
 *    approval limit covers the amount. A request with no amount (an asset
 *    transfer, an Other without one) is final only at the administrator.
 *  - The administrator may decide at any step and is always final. Nobody
 *    decides a request they raised.
 *  - The raiser edits a returned request and resubmits it: it starts again
 *    at the first manager. The raiser may withdraw it while it is returned,
 *    or while pending before any manager has approved it since it was last
 *    submitted.
 */

export const REQUEST_TYPES = APPROVAL_REQUEST_TYPES;
export type RequestType = (typeof APPROVAL_REQUEST_TYPES)[number];
export type RequestStatus = (typeof APPROVAL_REQUEST_STATUSES)[number];
export type StepAction = (typeof APPROVAL_STEP_ACTIONS)[number];

type Tone = "neutral" | "info" | "warn" | "ok" | "done" | "critical";

export const REQUEST_TYPE_LABEL: Record<RequestType, string> = {
  purchase: "Purchase",
  asset_transfer: "Asset transfer",
  other: "Other",
};

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  pending: "Awaiting approval",
  returned: "Returned for changes",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const REQUEST_STATUS_TONE: Record<RequestStatus, Tone> = {
  pending: "warn",
  returned: "info",
  approved: "ok",
  rejected: "critical",
  withdrawn: "neutral",
};

export const STEP_ACTION_LABEL: Record<StepAction, string> = {
  raised: "Raised",
  resubmitted: "Resubmitted",
  approved: "Approved",
  rejected: "Rejected",
  returned: "Returned for changes",
  withdrawn: "Withdrawn",
};

export const STEP_ACTION_TONE: Record<StepAction, Tone> = {
  raised: "info",
  resubmitted: "info",
  approved: "ok",
  rejected: "critical",
  returned: "warn",
  withdrawn: "neutral",
};

/** Open requests: still with a manager, the administrator or the raiser. */
export const OPEN_STATUSES: readonly RequestStatus[] = ["pending", "returned"];

export function isRequestType(v: string): v is RequestType {
  return v in REQUEST_TYPE_LABEL;
}

export function isRequestStatus(v: string): v is RequestStatus {
  return v in REQUEST_STATUS_LABEL;
}

/** A title kept to one line. */
export const TITLE_MAX = 120;
/** Details, a reason or a comment. */
export const REQUEST_TEXT_MAX = 1000;
/** The largest amount accepted, in whole rupees (₹10 crore). */
export const AMOUNT_MAX = 100_000_000;

/** "₹12,500". */
export function fmtAmount(n: number | null | undefined): string {
  if (n === null || n === undefined) return "No amount";
  return `₹${n.toLocaleString("en-IN")}`;
}

/**
 * An amount typed in a form: whole rupees from 1 to AMOUNT_MAX, commas,
 * spaces and a leading ₹ allowed. "" when left empty, null when it is not
 * an amount.
 */
export function readAmount(raw: string): number | "" | null {
  const v = raw.replace(/[\s,₹]/g, "");
  if (v === "") return "";
  if (!/^\d{1,9}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= AMOUNT_MAX ? n : null;
}

/* ── Input ───────────────────────────────────────────────────────────────── */

export type RequestInput = {
  type: RequestType;
  title: string;
  details: string;
  amount: string;
  assetId: number | null;
  toDepartmentId: number | null;
};

export type RequestValue =
  | { type: "purchase"; title: string; details: string; amount: number }
  | { type: "other"; title: string; details: string; amount: number | null }
  | { type: "asset_transfer"; details: string; assetId: number; toDepartmentId: number };

const tidy = (s: string) => s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/**
 * The request's fields checked for its type: the one sentence to correct,
 * or the value. An asset transfer's title is written by the action from the
 * asset and the departments; its details are the reason.
 */
export function readRequestInput(input: RequestInput): { ok: true; value: RequestValue } | { ok: false; error: string } {
  const title = input.title.replace(/\s+/g, " ").trim();
  const details = tidy(input.details);
  if (details.length > REQUEST_TEXT_MAX) return { ok: false, error: `Keep the ${input.type === "asset_transfer" ? "reason" : "details"} within ${REQUEST_TEXT_MAX} characters.` };
  if (input.type === "asset_transfer") {
    if (!input.assetId) return { ok: false, error: "Choose the asset to transfer." };
    if (!input.toDepartmentId) return { ok: false, error: "Choose the department the asset goes to." };
    if (!details) return { ok: false, error: "Give the reason for the transfer." };
    return { ok: true, value: { type: "asset_transfer", details, assetId: input.assetId, toDepartmentId: input.toDepartmentId } };
  }
  if (!title) return { ok: false, error: "Give the request a title." };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title within ${TITLE_MAX} characters.` };
  if (!details) return { ok: false, error: "Give the details of the request." };
  const amount = readAmount(input.amount);
  if (amount === null) return { ok: false, error: `Give the amount in whole rupees, from ₹1 to ${fmtAmount(AMOUNT_MAX)}.` };
  if (input.type === "purchase") {
    if (amount === "") return { ok: false, error: "Give the estimated amount of the purchase, in whole rupees." };
    return { ok: true, value: { type: "purchase", title, details, amount } };
  }
  return { ok: true, value: { type: "other", title, details, amount: amount === "" ? null : amount } };
}

/** An asset transfer request's title: "Transfer RFH-EQ-0005 Suction apparatus: Nursing to OT". */
export function transferTitle(a: { assetTag: string; name: string }, from: string, to: string): string {
  return `Transfer ${a.assetTag} ${a.name}: ${from} to ${to}`.slice(0, TITLE_MAX);
}

/* ── Routing ─────────────────────────────────────────────────────────────── */

/** One staff record as the walk up the reporting line reads it. */
export type ChainPerson = {
  id: number;
  name: string;
  designation: string;
  status: "active" | "left";
  reportsTo: number | null;
  userId: number | null;
  /** The linked login is enabled (null: no login). */
  userActive: boolean | null;
  approvalLimit: number | null;
};

/** Where a request goes next: a manager (staff record and login), or the administrator. */
export type NextStop =
  | { kind: "manager"; staffId: number; userId: number; name: string; designation: string; approvalLimit: number | null; skipped: string[] }
  | { kind: "admin"; skipped: string[] };

/** Why a manager in the line cannot decide, in a few words ("has no login"), or null when they can. */
export function skipWhy(p: ChainPerson, raiserUserId: number): string | null {
  if (p.status !== "active") return "has left";
  if (p.userId === null) return "has no login";
  if (p.userActive === false) return "login is disabled";
  if (p.userId === raiserUserId) return "raised the request";
  return null;
}

/** Why a manager in the line cannot decide, as a sentence part ("Savitri Devi has no login"), or null. */
export function skipReason(p: ChainPerson, raiserUserId: number): string | null {
  const why = skipWhy(p, raiserUserId);
  if (!why) return null;
  return why === "login is disabled" ? `${p.name}'s login is disabled` : `${p.name} ${why}`;
}

/**
 * Walk up the reporting line from `fromReportsTo` (the raiser's manager, or
 * the manager above the one who just approved) to the first person able to
 * decide, recording who was skipped and why. The administrator when the
 * line runs out (a loop, which saveStaff refuses, also ends the walk).
 */
export function nextStop(people: ReadonlyMap<number, ChainPerson>, fromReportsTo: number | null, raiserUserId: number): NextStop {
  const skipped: string[] = [];
  const seen = new Set<number>();
  let id = fromReportsTo;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const p = people.get(id);
    if (!p) break;
    const why = skipReason(p, raiserUserId);
    if (!why) {
      return { kind: "manager", staffId: p.id, userId: p.userId!, name: p.name, designation: p.designation, approvalLimit: p.approvalLimit, skipped };
    }
    skipped.push(why);
    id = p.reportsTo;
  }
  return { kind: "admin", skipped };
}

/** The routing note kept on the step: who was skipped on the way, or null. */
export function routingNote(stop: NextStop): string | null {
  return stop.skipped.length ? `Skipped: ${stop.skipped.join("; ")}.` : null;
}

/** "Sr. Mary Thomas (Nursing Superintendent)" or "The administrator". */
export function stopLabel(stop: NextStop): string {
  return stop.kind === "manager" ? `${stop.name} (${stop.designation})` : "The administrator";
}

/**
 * Does this manager's approval close the request? Only when they have a
 * limit and the request has an amount within it. A request with no amount
 * is final only at the administrator.
 */
export function limitCovers(limit: number | null, amount: number | null): boolean {
  return limit !== null && amount !== null && amount <= limit;
}

/** What approving would do, in words, for the decision panel. */
export function approvalEffect(opts: { admin: boolean; limit: number | null; amount: number | null; next: NextStop | null }): string {
  if (opts.admin) return "As the administrator, your approval is final.";
  if (limitCovers(opts.limit, opts.amount)) {
    return `Your approval limit (${fmtAmount(opts.limit)}) covers ${fmtAmount(opts.amount)}, so your approval is final.`;
  }
  const why =
    opts.amount === null
      ? "A request with no amount is finally approved only by the administrator"
      : opts.limit === null
        ? "You have no approval limit"
        : `${fmtAmount(opts.amount)} is above your approval limit of ${fmtAmount(opts.limit)}`;
  const to = !opts.next ? "the next manager up" : opts.next.kind === "admin" ? "the administrator" : stopLabel(opts.next);
  return `${why}, so approving passes it to ${to}.`;
}

/* ── Who may do what ─────────────────────────────────────────────────────── */

type Me = { id: number; role: string };
type RequestState = { raisedBy: number; status: RequestStatus; currentApproverId: number | null; level: number };

/**
 * May this login decide (approve, reject, return) this request now? Never
 * its raiser. The administrator at any step while pending; a manager only
 * while it waits for them.
 */
export function mayDecide(me: Me, r: RequestState): boolean {
  if (r.status !== "pending" || r.raisedBy === me.id) return false;
  return me.role === "admin" || r.currentApproverId === me.id;
}

/** Why this login may not decide this request, in a sentence. */
export function decideRefusal(me: Me, r: RequestState): string {
  if (r.status !== "pending") return `This request is ${REQUEST_STATUS_LABEL[r.status].toLowerCase()}. Nothing was changed.`;
  if (r.raisedBy === me.id) return "You raised this request, so you cannot decide it. Nothing was changed.";
  return "This request is not waiting for your decision. It may have moved on; look at it again. Nothing was changed.";
}

/** May the raiser withdraw it? While returned, or pending before any approval since it was last submitted. */
export function mayWithdraw(me: Me, r: RequestState): boolean {
  return r.raisedBy === me.id && (r.status === "returned" || (r.status === "pending" && r.level === 0));
}

/** Why it can no longer be withdrawn, or null when it can (for the raiser). */
export function withdrawRefusal(r: RequestState): string | null {
  if (r.status === "returned" || (r.status === "pending" && r.level === 0)) return null;
  if (r.status === "pending") return "A manager has approved it already, so it can no longer be withdrawn. It carries on up the line.";
  return `This request is ${REQUEST_STATUS_LABEL[r.status].toLowerCase()}. Nothing to withdraw.`;
}

/** May the raiser edit and resubmit it? Only while returned. */
export function mayResubmit(me: Me, r: RequestState): boolean {
  return r.raisedBy === me.id && r.status === "returned";
}

/**
 * May this login open the request? Its raiser; the administrator and a login
 * granted Requests; the manager it waits for now; anyone who acted on it.
 */
export function mayView(me: Me, allRequests: boolean, r: { raisedBy: number; status: RequestStatus; currentApproverId: number | null }, acted: boolean): boolean {
  if (r.raisedBy === me.id || allRequests || acted) return true;
  return r.status === "pending" && r.currentApproverId === me.id;
}

/** One person up a staff member's reporting line, as My Requests shows it. */
export type LineStep = { id: number; name: string; designation: string; approvalLimit: number | null; skipped: string | null };

/**
 * Everyone up the reporting line above this staff record, nearest first,
 * each with why they would be skipped, in a few words (null when they decide). The line a
 * request walks; it ends at the top of the line (the administrator decides
 * after that, when nobody in it closes the request).
 */
export function lineAbove(people: ReadonlyMap<number, ChainPerson>, staffId: number, raiserUserId: number): LineStep[] {
  const out: LineStep[] = [];
  const seen = new Set<number>([staffId]);
  let id = people.get(staffId)?.reportsTo ?? null;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const p = people.get(id);
    if (!p) break;
    out.push({ id: p.id, name: p.name, designation: p.designation, approvalLimit: p.approvalLimit, skipped: skipWhy(p, raiserUserId) });
    id = p.reportsTo;
  }
  return out;
}
