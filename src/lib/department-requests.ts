import { charLength } from "@/lib/maintenance";
import {
  DEPARTMENT_REQUEST_ACTIONS,
  DEPARTMENT_REQUEST_KINDS,
  DEPARTMENT_REQUEST_STATUSES,
  DEPARTMENT_REQUEST_STEP_ROLES,
  DEPARTMENT_REQUEST_URGENCIES,
} from "@/lib/db/schema";
import { limitCovers, type NextStop } from "@/lib/requests";

/**
 * Department requests (owner decisions, 29 Nov 2026; migration 0033): the
 * vocabulary and the pure rules, shared by the screens and their actions
 * (src/app/actions/department-requests.ts). No server imports (the schema
 * module only declares tables; @/lib/requests is pure too).
 *
 *  - A department's Head or Deputy (named by the administrator) raises a
 *    request for that department: replace an existing asset of the department
 *    that is not disposed ("replacement"), or add a new item ("new_item").
 *    Item name, quantity, estimated amount (whole rupees, at least ₹1),
 *    justification (10 to 1000 characters) and urgency (routine or urgent).
 *    The limits are the SQL CHECKs department_request_* of 0033.
 *  - A replacement goes first to the maintenance team (status
 *    maintenance_check): the logins granted the Maintenance module, and the
 *    administrator. They confirm it cannot be repaired (replace_confirmed:
 *    it moves on to the approvers) or say it can be repaired (repairable,
 *    with a comment: the request closes as rejected, and the action opens a
 *    breakdown ticket for the asset when it has no open one and marks the
 *    asset Needs repair). A new item skips this check.
 *  - Then up the raiser's reporting line with each approver's money limit,
 *    exactly as staff requests walk it (nextStop and limitCovers from
 *    @/lib/requests): the raiser's manager first, skipping anyone who has
 *    left, has no login or whose login is disabled; an approval is final
 *    when the approver's approval limit covers the estimated amount,
 *    otherwise it moves to the next manager up; when nobody is left, the
 *    administrator, who is always final and may decide at any step.
 *  - An approver approves, rejects (comment required: closed) or returns it
 *    for changes (comment required: back to the raiser). The raiser edits
 *    and resubmits a returned request, which starts the route again (the
 *    maintenance check included, for a replacement), or withdraws it while
 *    returned or before anyone has acted on it since it was last submitted.
 *  - Nobody decides or checks a request they raised.
 *
 * Where it waits, as the row records it (`current_approver`):
 *  - maintenance_check: null. The maintenance team as a whole, not one login.
 *  - pending with a login: the manager it waits on.
 *  - pending with null: the administrator (nobody up the line is able to
 *    decide, or every manager in it passed it up).
 *  - returned: null. The raiser.
 *  - approved, rejected, withdrawn: null, with `decided_at` set.
 */

export type DeptRequestKind = (typeof DEPARTMENT_REQUEST_KINDS)[number];
export type DeptRequestStatus = (typeof DEPARTMENT_REQUEST_STATUSES)[number];
export type DeptRequestAction = (typeof DEPARTMENT_REQUEST_ACTIONS)[number];
export type DeptStepRole = (typeof DEPARTMENT_REQUEST_STEP_ROLES)[number];
export type DeptUrgency = (typeof DEPARTMENT_REQUEST_URGENCIES)[number];

type Tone = "neutral" | "info" | "warn" | "ok" | "done" | "critical";

export const DEPT_KIND_LABEL: Record<DeptRequestKind, string> = {
  replacement: "Replace an asset",
  new_item: "Add a new item",
};

/** Short, for a list line. */
export const DEPT_KIND_SHORT: Record<DeptRequestKind, string> = {
  replacement: "Replacement",
  new_item: "New item",
};

export const DEPT_STATUS_LABEL: Record<DeptRequestStatus, string> = {
  maintenance_check: "Maintenance check",
  pending: "Awaiting approval",
  returned: "Returned for changes",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const DEPT_STATUS_TONE: Record<DeptRequestStatus, Tone> = {
  maintenance_check: "info",
  pending: "warn",
  returned: "info",
  approved: "ok",
  rejected: "critical",
  withdrawn: "neutral",
};

export const DEPT_ACTION_LABEL: Record<DeptRequestAction, string> = {
  raised: "Raised",
  resubmitted: "Resubmitted",
  replace_confirmed: "Replacement confirmed",
  repairable: "Found repairable",
  approved: "Approved",
  rejected: "Rejected",
  returned: "Returned for changes",
  withdrawn: "Withdrawn",
};

export const DEPT_ACTION_TONE: Record<DeptRequestAction, Tone> = {
  raised: "info",
  resubmitted: "info",
  replace_confirmed: "ok",
  repairable: "critical",
  approved: "ok",
  rejected: "critical",
  returned: "warn",
  withdrawn: "neutral",
};

export const DEPT_ROLE_LABEL: Record<DeptStepRole, string> = {
  raiser: "raiser",
  maintenance: "maintenance team",
  manager: "approver",
  admin: "administrator",
};

export const URGENCY_LABEL: Record<DeptUrgency, string> = {
  routine: "Routine",
  urgent: "Urgent",
};

export const URGENCY_TONE: Record<DeptUrgency, Tone> = {
  routine: "neutral",
  urgent: "critical",
};

/** Open requests: with the maintenance team, an approver, the administrator or the raiser. */
export const DEPT_OPEN_STATUSES: readonly DeptRequestStatus[] = ["maintenance_check", "pending", "returned"];
/** Closed requests: `decided_at` is set (department_request_decided_check). */
export const DEPT_CLOSED_STATUSES: readonly DeptRequestStatus[] = ["approved", "rejected", "withdrawn"];

export function isDeptKind(v: string): v is DeptRequestKind {
  return v in DEPT_KIND_LABEL;
}
export function isDeptStatus(v: string): v is DeptRequestStatus {
  return v in DEPT_STATUS_LABEL;
}
export function isUrgency(v: string): v is DeptUrgency {
  return v in URGENCY_LABEL;
}

/* ── Limits (the SQL CHECKs of 0033) ─────────────────────────────────────── */

/** department_request_item_check: 2 to 160 characters, trimmed. */
export const ITEM_MIN = 2;
export const ITEM_MAX = 160;
/** department_request_quantity_check: 1 to 10,000. */
export const QUANTITY_MIN = 1;
export const QUANTITY_MAX = 10_000;
/** department_request_amount_check: ₹1 to ₹100,00,00,000 (₹100 crore). */
export const DEPT_AMOUNT_MIN = 1;
export const DEPT_AMOUNT_MAX = 1_000_000_000;
/** department_request_justification_check: 10 to 1000 characters, trimmed. */
export const JUSTIFICATION_MIN = 10;
export const JUSTIFICATION_MAX = 1000;
/** department_request_step_comment_check: 1 to 1000 characters. */
export const DEPT_COMMENT_MAX = 1000;
/** maintenance_ticket_problem_check: a repairable comment becomes the ticket's problem, 3 to 1000 characters. */
export const REPAIR_COMMENT_MIN = 3;

/** "₹12,500". */
export function fmtRupees(n: number | null | undefined): string {
  if (n === null || n === undefined) return "No amount";
  return `₹${n.toLocaleString("en-IN")}`;
}

/**
 * An amount typed in a form: whole rupees from ₹1 to ₹100 crore, commas,
 * spaces and a leading ₹ allowed. "" when left empty, null when it is not an
 * amount in range.
 */
export function readDeptAmount(raw: string): number | "" | null {
  const v = raw.replace(/[\s,₹]/g, "");
  if (v === "") return "";
  if (!/^\d{1,10}$/.test(v)) return null;
  const n = Number(v);
  return n >= DEPT_AMOUNT_MIN && n <= DEPT_AMOUNT_MAX ? n : null;
}

/** A quantity typed in a form: a whole number from 1 to 10,000 (commas allowed), or null. */
export function readQuantity(raw: string): number | null {
  const v = raw.replace(/[\s,]/g, "");
  if (!/^\d{1,5}$/.test(v)) return null;
  const n = Number(v);
  return n >= QUANTITY_MIN && n <= QUANTITY_MAX ? n : null;
}

/* ── Input ───────────────────────────────────────────────────────────────── */

export type DeptRequestInput = {
  kind: string;
  assetId: number | null;
  itemName: string;
  quantity: string;
  amount: string;
  justification: string;
  urgency: string;
};

export type DeptRequestValue = {
  kind: DeptRequestKind;
  /** The asset to replace; null for a new item. */
  assetId: number | null;
  itemName: string;
  quantity: number;
  estimatedAmount: number;
  justification: string;
  urgency: DeptUrgency;
};

const tidy = (s: string) => s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

/**
 * The request's fields checked as the SQL CHECKs check them: the one sentence
 * to correct, or the value. A replacement names its asset; a new item names
 * none (department_request_asset_check). The asset's department and
 * disposal are checked by the action under the asset's lock
 * (replacementAssetRefusal).
 */
export function readDeptRequestInput(input: DeptRequestInput): { ok: true; value: DeptRequestValue } | { ok: false; error: string } {
  if (!isDeptKind(input.kind)) return { ok: false, error: "Choose what the request is for: replace an asset, or add a new item." };
  const kind = input.kind;
  if (kind === "replacement" && !input.assetId) return { ok: false, error: "Choose the asset to replace." };
  const itemName = input.itemName.replace(/\s+/g, " ").trim();
  if (charLength(itemName) < ITEM_MIN) return { ok: false, error: `Give the item's name (at least ${ITEM_MIN} characters).` };
  if (charLength(itemName) > ITEM_MAX) return { ok: false, error: `Keep the item's name within ${ITEM_MAX} characters.` };
  const quantity = readQuantity(input.quantity);
  if (quantity === null) return { ok: false, error: `Give the quantity as a whole number from ${QUANTITY_MIN} to ${QUANTITY_MAX.toLocaleString("en-IN")}.` };
  const amount = readDeptAmount(input.amount);
  if (amount === "" || amount === null) {
    return { ok: false, error: `Give the estimated amount in whole rupees, from ${fmtRupees(DEPT_AMOUNT_MIN)} to ${fmtRupees(DEPT_AMOUNT_MAX)}.` };
  }
  const justification = tidy(input.justification);
  if (charLength(justification) < JUSTIFICATION_MIN) return { ok: false, error: `Give the justification in at least ${JUSTIFICATION_MIN} characters: why it is needed.` };
  if (charLength(justification) > JUSTIFICATION_MAX) return { ok: false, error: `Keep the justification within ${JUSTIFICATION_MAX} characters.` };
  if (!isUrgency(input.urgency)) return { ok: false, error: "Choose the urgency: routine or urgent." };
  return {
    ok: true,
    value: { kind, assetId: kind === "replacement" ? input.assetId : null, itemName, quantity, estimatedAmount: amount, justification, urgency: input.urgency },
  };
}

/** Why this asset cannot be named for replacement by this department, or null when it can. */
export function replacementAssetRefusal(a: { departmentId: number; status: string } | undefined, departmentId: number): string | null {
  if (!a) return "Choose the asset from the list.";
  if (a.departmentId !== departmentId) return "That asset is not in this department. Choose one of the department's assets.";
  if (a.status === "disposed") return "That asset has been disposed of, so it cannot be replaced through a request. Add a new item instead.";
  return null;
}

/**
 * A maintenance or approver comment, in one line: required to say it is
 * repairable (at least 3 characters, as the ticket's problem), to reject or to
 * return; optional otherwise. The sentence to correct, or the comment (null
 * when none).
 */
export function readComment(raw: string, required: "repairable" | "reject" | "return" | null): { ok: true; comment: string | null } | { ok: false; error: string } {
  const comment = raw.replace(/\s+/g, " ").trim() || null;
  if (comment && charLength(comment) > DEPT_COMMENT_MAX) return { ok: false, error: `Keep the comment within ${DEPT_COMMENT_MAX} characters.` };
  if (required === "repairable" && (!comment || charLength(comment) < REPAIR_COMMENT_MIN)) {
    return { ok: false, error: "Say what is wrong and how it can be repaired. Nothing was changed." };
  }
  if (required === "reject" && !comment) return { ok: false, error: "Give a comment saying why the request is rejected. Nothing was changed." };
  if (required === "return" && !comment) return { ok: false, error: "Give a comment saying what to change. Nothing was changed." };
  return { ok: true, comment };
}

/* ── The route ───────────────────────────────────────────────────────────── */

/** Where a request stands after a step: its status and the login it waits on (see the head comment). */
export type RouteState = { status: DeptRequestStatus; currentApprover: number | null; decided: boolean };

/** The approval chain's next stop as the row records it. */
function onTo(stop: NextStop): RouteState {
  return { status: "pending", currentApprover: stop.kind === "manager" ? stop.userId : null, decided: false };
}

/**
 * Raised or resubmitted: a replacement goes to the maintenance team first
 * (no login: the team as a whole); a new item goes straight to the first
 * approver up the raiser's line (`stop`, from nextStop), or the administrator.
 */
export function afterSubmit(kind: DeptRequestKind, stop: NextStop): RouteState {
  return kind === "replacement" ? { status: "maintenance_check", currentApprover: null, decided: false } : onTo(stop);
}

/** Does a submission of this kind need the maintenance check first? */
export function needsMaintenanceCheck(kind: DeptRequestKind): boolean {
  return kind === "replacement";
}

/**
 * The maintenance team's check: confirmed (cannot be repaired) moves it on to
 * the first approver up the raiser's line (`stop`); repairable closes it as
 * rejected.
 */
export function afterCheck(outcome: "replace_confirmed" | "repairable", stop: NextStop): RouteState {
  return outcome === "repairable" ? { status: "rejected", currentApprover: null, decided: true } : onTo(stop);
}

/**
 * Is this approval final? The administrator's always; an approver's when
 * their approval limit covers the estimated amount (limitCovers, as staff
 * requests decide it).
 */
export function approvalIsFinal(asAdmin: boolean, approverLimit: number | null, amount: number): boolean {
  return asAdmin || limitCovers(approverLimit, amount);
}

/**
 * An approver's decision. Approve: final (approvalIsFinal) closes it as
 * approved; otherwise it moves to `next`, the next approver up the line from
 * the one who approved (or the administrator). Reject closes it. Return
 * sends it back to the raiser.
 */
export function afterDecision(
  decision: "approve" | "reject" | "return",
  opts: { asAdmin: boolean; approverLimit: number | null; amount: number; next: NextStop | null }
): RouteState {
  if (decision === "reject") return { status: "rejected", currentApprover: null, decided: true };
  if (decision === "return") return { status: "returned", currentApprover: null, decided: false };
  if (approvalIsFinal(opts.asAdmin, opts.approverLimit, opts.amount)) return { status: "approved", currentApprover: null, decided: true };
  if (!opts.next) throw new Error("A non-final approval needs the next stop up the line.");
  return onTo(opts.next);
}

/** Withdrawn by the raiser: closed. */
export const AFTER_WITHDRAW: RouteState = { status: "withdrawn", currentApprover: null, decided: true };

/* ── Who may do what ─────────────────────────────────────────────────────── */

type Me = { id: number; role: string };
type State = { raisedBy: number; status: DeptRequestStatus; currentApprover: number | null };

/** Waits on the administrator: pending with no login named. */
export function atAdministrator(r: Pick<State, "status" | "currentApprover">): boolean {
  return r.status === "pending" && r.currentApprover === null;
}

/**
 * May this login check this replacement (confirm or say repairable)? While it
 * is with the maintenance team; a login of the team (`maintenanceTeam`:
 * hasModule(user, "maintenance"), true for the administrator); never the
 * raiser.
 */
export function mayCheck(me: Me, maintenanceTeam: boolean, r: State): boolean {
  return r.status === "maintenance_check" && r.raisedBy !== me.id && maintenanceTeam;
}

/** Why this login may not check this request, in a sentence. */
export function checkRefusal(me: Me, maintenanceTeam: boolean, r: State): string {
  if (r.status !== "maintenance_check") return `This request is not waiting for a maintenance check (it is ${DEPT_STATUS_LABEL[r.status].toLowerCase()}). Nothing was changed.`;
  if (r.raisedBy === me.id) return "You raised this request, so someone else on the maintenance team checks it. Nothing was changed.";
  if (!maintenanceTeam) return "Only the maintenance team and the administrator check a replacement. Nothing was changed.";
  return "Nothing was changed.";
}

/**
 * May this login decide (approve, reject, return) this request now? Never its
 * raiser. The administrator at any step while it is pending; an approver only
 * while it waits on them.
 */
export function mayDecideDept(me: Me, r: State): boolean {
  if (r.status !== "pending" || r.raisedBy === me.id) return false;
  return me.role === "admin" || r.currentApprover === me.id;
}

/** Why this login may not decide this request, in a sentence. */
export function decideDeptRefusal(me: Me, r: State): string {
  if (r.status === "maintenance_check") return "This request is still with the maintenance team, who check first whether the asset can be repaired. Nothing was changed.";
  if (r.status !== "pending") return `This request is ${DEPT_STATUS_LABEL[r.status].toLowerCase()}. Nothing was changed.`;
  if (r.raisedBy === me.id) return "You raised this request, so you cannot decide it. Nothing was changed.";
  return "This request is not waiting for your decision. It may have moved on; look at it again. Nothing was changed.";
}

/** May the raiser edit and resubmit it? Only while returned, and only the raiser. */
export function mayResubmitDept(me: Me, r: State): boolean {
  return r.raisedBy === me.id && r.status === "returned";
}

/**
 * Why the raiser may not withdraw it now, or null when they may: while it is
 * returned, or while it is with the maintenance team or an approver before
 * anyone has acted on it since it was last submitted (`actedSinceSubmit`:
 * steps by anyone after the last raised or resubmitted step).
 */
export function withdrawDeptRefusal(r: Pick<State, "status">, actedSinceSubmit: number): string | null {
  if (r.status === "returned") return null;
  if ((r.status === "maintenance_check" || r.status === "pending") && actedSinceSubmit === 0) return null;
  if (r.status === "maintenance_check" || r.status === "pending") {
    return "Someone has acted on it since it was submitted, so it can no longer be withdrawn. It carries on to a decision.";
  }
  return `This request is ${DEPT_STATUS_LABEL[r.status].toLowerCase()}. Nothing to withdraw.`;
}

/** Steps since the last raised or resubmitted step, from a request's steps oldest first. */
export function actedSince(steps: readonly { action: DeptRequestAction }[]): number {
  let n = 0;
  for (const s of steps) n = s.action === "raised" || s.action === "resubmitted" ? 0 : n + 1;
  return n;
}

/**
 * May this login open the request? Its raiser; the administrator and a login
 * granted Department Requests (`allRequests`); the Head or Deputy of its
 * department (`headsDepartment`); the login it waits on now; the maintenance
 * team while it waits on them, and any replacement (every one passes their
 * check, so a team member opens one another member checked); anyone who acted
 * on it.
 */
export function mayViewDept(
  me: Me,
  opts: { allRequests: boolean; maintenanceTeam: boolean; headsDepartment: boolean; acted: boolean },
  r: State & { kind?: string }
): boolean {
  if (r.raisedBy === me.id || opts.allRequests || opts.headsDepartment || opts.acted) return true;
  if (opts.maintenanceTeam && r.kind === "replacement") return true;
  if (r.status === "maintenance_check") return opts.maintenanceTeam;
  return r.status === "pending" && r.currentApprover === me.id;
}

/** Where it waits, in a few words, for a list or the detail page. */
export function waitingWords(r: Pick<State, "status" | "currentApprover">, approverName?: string | null): string | null {
  switch (r.status) {
    case "maintenance_check":
      return "With the maintenance team";
    case "returned":
      return "With the raiser, for changes";
    case "pending":
      return r.currentApprover === null ? "With the administrator" : `With ${approverName ?? "an approver"}`;
    default:
      return null;
  }
}
