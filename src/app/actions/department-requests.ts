"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  asset,
  assetConditionChange,
  auditLog,
  db,
  department,
  departmentRequest,
  departmentRequestStep,
  first,
  maintenanceEvent,
  maintenanceTicket,
  one,
  staff,
} from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { hasModule } from "@/lib/modules";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { withParams } from "@/lib/scheduling";
import { chainPeople } from "@/lib/request-data";
import { ASSET_CONDITION_LABEL } from "@/lib/assets";
import { charLength } from "@/lib/maintenance";
import { nextStop, routingNote, stopLabel, type NextStop } from "@/lib/requests";
import {
  AFTER_WITHDRAW,
  DEPT_COMMENT_MAX,
  DEPT_KIND_SHORT,
  DEPT_OPEN_STATUSES,
  DEPT_STATUS_LABEL,
  URGENCY_LABEL,
  actedSince,
  afterCheck,
  afterDecision,
  afterSubmit,
  approvalIsFinal,
  checkRefusal,
  decideDeptRefusal,
  fmtRupees,
  mayCheck,
  mayDecideDept,
  mayResubmitDept,
  readComment,
  readDeptAmount,
  readDeptRequestInput,
  replacementAssetRefusal,
  withdrawDeptRefusal,
  type DeptRequestAction,
  type DeptRequestKind,
  type DeptRequestStatus,
  type DeptRequestValue,
  type RouteState,
} from "@/lib/department-requests";

/**
 * Department requests (owner decisions, 29 Nov 2026; migration 0033). The
 * rules are in @/lib/department-requests (pure); the walk up the reporting
 * line and the limits are the staff requests' own (nextStop and limitCovers
 * in @/lib/requests).
 *
 * Who:
 *  - raiseDepartmentRequest: the Head or Deputy of the department, from their
 *    own active staff record (department.head_staff_id / deputy_staff_id).
 *  - resubmitDepartmentRequest: the raiser, while it is returned, and still
 *    the department's Head or Deputy (it starts the route again, the
 *    maintenance check included for a replacement).
 *  - withdrawDepartmentRequest: the raiser, while returned, or before anyone
 *    has acted on it since it was last submitted.
 *  - checkDepartmentRequest (replace_confirmed, repairable): the maintenance
 *    team (hasModule "maintenance", the administrator included) while a
 *    replacement waits for its check.
 *  - decideDepartmentRequest (approve, reject, return): the approver it waits
 *    on, or the administrator at any step while it is pending.
 * Nobody checks or decides a request they raised. As with staff requests, the
 * role check names every role (ACTION_ROLES) and each action then asks its
 * own rule on the server, under the row locks.
 *
 * Every write runs in one transaction: it locks the request (FOR UPDATE; the
 * department and the raiser's staff record when raising or resubmitting; the
 * deciding approver's staff record, whose limit it reads; the asset for a
 * replacement), checks, claims the form's one-time token, writes the request
 * with its UPDATE guarded on the state it read, a department_request_step
 * row, and the audit_log row (entity "department_request"; no patient).
 *
 * Found repairable: the request closes as rejected with the comment; when
 * the asset has no open breakdown ticket, a ticket is opened (breakdown,
 * open, normal priority, the comment as its problem) with its 'reported'
 * event; and the asset's condition is recorded as Needs repair the way
 * Assets records a condition change (asset_condition_change and an audit
 * row), unless it is already Needs repair or Under repair. All in the same
 * transaction, under the asset's lock.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

const PAGE = "/dept-requests";
const CHECKS = "/maintenance/replacement-checks";
const ALL = "/all-department-requests";
const requestPath = (id: number) => `/dept-requests/${id}`;

/** Run `work`; a Refused becomes the message on `back`. */
async function refusing<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }
}

async function audit(
  tx: Tx,
  userId: number,
  e: {
    entity: "department_request" | "asset" | "maintenance_ticket";
    entityId: number;
    action: DeptRequestAction | "condition_changed" | "reported";
    summary: string;
    changes?: Change[];
    reason?: string | null;
  }
) {
  await tx.insert(auditLog).values({
    at: new Date(),
    userId,
    entity: e.entity,
    entityId: e.entityId,
    patientId: null,
    action: e.action,
    summary: e.summary,
    changes: e.changes ?? [],
    reason: e.reason ?? null,
  });
}

function refresh(requestId?: number, assetId?: number | null) {
  revalidatePath(PAGE);
  revalidatePath(CHECKS);
  revalidatePath(ALL);
  if (requestId) revalidatePath(requestPath(requestId));
  if (assetId) {
    revalidatePath("/assets");
    revalidatePath(`/assets/${assetId}`);
    revalidatePath("/maintenance");
  }
}

/** The request, locked for this transaction. */
async function lockRequest(tx: Tx, id: number) {
  const row = await tx.select().from(departmentRequest).where(eq(departmentRequest.id, id)).for("update").then(first);
  if (!row) throw new Refused("That request is not on record.");
  return { ...row, kind: row.kind as DeptRequestKind, status: row.status as DeptRequestStatus };
}

/** The department, locked (the administrator's change of its Head takes the same lock). */
async function lockDepartment(tx: Tx, id: number) {
  const row = await tx.select().from(department).where(eq(department.id, id)).for("update").then(first);
  if (!row) throw new Refused("Choose the department from the list.");
  return row;
}

/** This login's own staff record, locked, or undefined. */
async function lockOwnStaff(tx: Tx, userId: number) {
  return await tx.select().from(staff).where(eq(staff.userId, userId)).for("update").then(first);
}

/**
 * The raiser's Head or Deputy standing on the department, checked under the
 * department's and the staff record's locks: the staff record, and "head" or
 * "deputy". Refused otherwise.
 */
async function hodStanding(tx: Tx, userId: number, departmentId: number, refusal: string) {
  const dept = await lockDepartment(tx, departmentId);
  const mine = await lockOwnStaff(tx, userId);
  // Only while they still work in that department (hodRolesOf): a head or deputy moved
  // elsewhere keeps the name on the department, with a warning, but no longer acts for it.
  if (!mine || mine.status !== "active" || mine.departmentId !== dept.id) throw new Refused(refusal);
  const role = dept.headStaffId === mine.id ? ("head" as const) : dept.deputyStaffId === mine.id ? ("deputy" as const) : null;
  if (!role) throw new Refused(refusal);
  if (!dept.active) throw new Refused(`${dept.name} is inactive, so no request is raised for it. Nothing was sent.`);
  return { dept, mine, role };
}

/**
 * A replacement's asset, checked under its lock: of this department, not
 * disposed, with no other open request to replace it.
 */
async function checkReplacementAsset(tx: Tx, assetId: number, departmentId: number, exceptRequestId: number | null) {
  const a = await tx.select().from(asset).where(eq(asset.id, assetId)).for("update").then(first);
  const refusal = replacementAssetRefusal(a, departmentId);
  if (refusal) throw new Refused(`${refusal} Nothing was sent.`);
  const open = await tx
    .select({ id: departmentRequest.id })
    .from(departmentRequest)
    .where(
      and(
        eq(departmentRequest.assetId, assetId),
        inArray(departmentRequest.status, [...DEPT_OPEN_STATUSES]),
        exceptRequestId !== null ? ne(departmentRequest.id, exceptRequestId) : undefined
      )
    )
    .then(first);
  if (open) throw new Refused(`This asset already has an open request to replace it (request ${open.id}). Follow that one instead. Nothing was sent.`);
  return a!;
}

/** Where the approvals start: the raiser's manager up, read in the transaction. */
async function firstStop(tx: Tx, raiserUserId: number): Promise<NextStop> {
  const raiser = await tx.select({ reportsTo: staff.reportsTo }).from(staff).where(eq(staff.userId, raiserUserId)).then(first);
  return nextStop(await chainPeople(tx), raiser?.reportsTo ?? null, raiserUserId);
}

/** "It waits for Sr. Mary Thomas (Nursing Superintendent)." with who was skipped. */
function waitsSentence(state: RouteState, stop: NextStop | null): string {
  if (state.status === "maintenance_check") return "It goes first to the maintenance team, who check whether the asset can be repaired.";
  if (!stop) return "";
  const skipped = stop.skipped.length ? ` (${stop.skipped.join("; ")})` : "";
  return stop.kind === "manager" ? `It waits for ${stopLabel(stop)}${skipped}.` : `It waits for the administrator${skipped || " (nobody above is able to decide)"}.`;
}

/** Who it waits on next, for an audit row. */
function waitsLabel(state: RouteState, stop: NextStop | null): string {
  if (state.status === "maintenance_check") return "The maintenance team";
  return stop ? stopLabel(stop) : "Nobody";
}

/** The request's fields as the audit row shows them. */
function shown(v: Pick<DeptRequestValue, "itemName" | "quantity" | "estimatedAmount" | "urgency">, assetLabel: string | null): Record<string, string | null> {
  return {
    Asset: assetLabel,
    Item: v.itemName,
    Quantity: String(v.quantity),
    "Estimated amount": fmtRupees(v.estimatedAmount),
    Urgency: URGENCY_LABEL[v.urgency],
  };
}

function readForm(fd: FormData, kind: string) {
  return readDeptRequestInput({
    kind,
    assetId: idOf(fd, "assetId"),
    itemName: str(fd, "itemName"),
    quantity: str(fd, "quantity"),
    amount: str(fd, "amount"),
    justification: String(fd.get("justification") ?? ""),
    urgency: str(fd, "urgency"),
  });
}

/** What a refused raise form carries back: its choices, never the text. */
function carried(fd: FormData) {
  return {
    department: str(fd, "departmentId") || undefined,
    kind: str(fd, "kind") || undefined,
    assetId: str(fd, "assetId") || undefined,
    quantity: str(fd, "quantity").replace(/[^\d]/g, "").slice(0, 5) || undefined,
    amount: readDeptAmount(str(fd, "amount")) || undefined,
    urgency: str(fd, "urgency") || undefined,
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * RAISE
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Raise a department request: the Head or Deputy of the department, for
 * that department. A replacement names one of the department's assets that
 * is not disposed (and has no other open replacement request) and goes to
 * the maintenance team first; a new item goes straight to the first approver
 * up the raiser's line, or the administrator.
 */
export async function raiseDepartmentRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"], "raiseDepartmentRequest");
  const departmentId = idOf(fd, "departmentId");
  const back = withParams(PAGE, carried(fd));
  if (!departmentId) {
    await flash("Choose the department the request is for.", "error");
    redirect(PAGE);
  }
  const read = readForm(fd, str(fd, "kind"));
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "raiseDepartmentRequest", me.id);

  const result = await refusing(back, () =>
    db.transaction(async (tx) => {
      const { dept, mine, role } = await hodStanding(
        tx,
        me.id,
        departmentId,
        "Only the department's Head or Deputy raises its requests. Ask the administrator if you should be named. Nothing was sent."
      );
      const a = v.kind === "replacement" ? await checkReplacementAsset(tx, v.assetId!, dept.id, null) : null;
      const stop = nextStop(await chainPeople(tx), mine.reportsTo, me.id);
      const state = afterSubmit(v.kind, stop);
      await claimSubmission(tx, sent);
      const now = new Date();
      const row = await tx
        .insert(departmentRequest)
        .values({
          departmentId: dept.id,
          kind: v.kind,
          assetId: a?.id ?? null,
          itemName: v.itemName,
          quantity: v.quantity,
          estimatedAmount: v.estimatedAmount,
          justification: v.justification,
          urgency: v.urgency,
          status: state.status,
          currentApprover: state.currentApprover,
          raisedBy: me.id,
          raisedAt: now,
          updatedAt: now,
          decidedAt: null,
        })
        .returning({ id: departmentRequest.id })
        .then(one);
      await tx.insert(departmentRequestStep).values({ requestId: row.id, action: "raised", role: "raiser", comment: null, byUser: me.id, at: now });
      const fields = shown(v, a ? `${a.assetTag} ${a.name}` : null);
      await audit(tx, me.id, {
        entity: "department_request",
        entityId: row.id,
        action: "raised",
        summary: `${DEPT_KIND_SHORT[v.kind]} request raised for ${dept.name} by ${mine.name} (${role === "head" ? "Head" : "Deputy"}): ${v.itemName} (${fmtRupees(v.estimatedAmount)})`,
        changes: [
          { field: "Kind", from: null, to: DEPT_KIND_SHORT[v.kind] },
          { field: "Department", from: null, to: dept.name },
          ...Object.entries(fields)
            .filter(([, val]) => val !== null)
            .map(([field, to]) => ({ field, from: null, to })),
          { field: "Waits for", from: null, to: waitsLabel(state, stop) },
        ],
        reason: state.status === "pending" ? routingNote(stop) : null,
      });
      return { id: row.id, state, stop };
    })
  );

  refresh(result.id);
  await flash(`Request raised. ${waitsSentence(result.state, result.stop)}`);
  redirect(requestPath(result.id));
}

/* ════════════════════════════════════════════════════════════════════════════
 * RESUBMIT (after being returned)
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Edit a returned request and send it again: the raiser only, while still
 * the department's Head or Deputy. Its kind and department stay; its fields
 * are read again as when raised (a replacement may name another of the
 * department's assets). The route starts again: a replacement goes back to
 * the maintenance team, a new item to the first approver. Guarded on status
 * 'returned'.
 */
export async function resubmitDepartmentRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"], "resubmitDepartmentRequest");
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(PAGE);
  const back = requestPath(requestId);
  const note = oneLine(str(fd, "note")) || null;
  if (note && charLength(note) > DEPT_COMMENT_MAX) {
    await flash(`Keep the note within ${DEPT_COMMENT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "resubmitDepartmentRequest", me.id);

  const result = await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await lockRequest(tx, requestId);
      if (!mayResubmitDept(me, r)) {
        throw new Refused(
          r.raisedBy !== me.id
            ? "Only the person who raised this request edits and resubmits it."
            : `This request is ${DEPT_STATUS_LABEL[r.status].toLowerCase()}, not returned for changes. Nothing was changed.`
        );
      }
      const read = readForm(fd, r.kind);
      if (!read.ok) throw new Refused(read.error);
      const v = read.value;
      const { dept, mine } = await hodStanding(
        tx,
        me.id,
        r.departmentId,
        "You are no longer the department's Head or Deputy, so the request is not sent again. Withdraw it instead. Nothing was changed."
      );
      const a = v.kind === "replacement" ? await checkReplacementAsset(tx, v.assetId!, dept.id, r.id) : null;
      const stop = nextStop(await chainPeople(tx), mine.reportsTo, me.id);
      const state = afterSubmit(r.kind, stop);

      const oldAsset = r.assetId !== null ? await tx.select({ assetTag: asset.assetTag, name: asset.name }).from(asset).where(eq(asset.id, r.assetId)).then(first) : undefined;
      const before = shown(
        { itemName: r.itemName, quantity: r.quantity, estimatedAmount: r.estimatedAmount, urgency: r.urgency as DeptRequestValue["urgency"] },
        oldAsset ? `${oldAsset.assetTag} ${oldAsset.name}` : null
      );
      const after = shown(v, a ? `${a.assetTag} ${a.name}` : null);
      const changes: Change[] = Object.keys(after)
        .filter((k) => (before[k] ?? null) !== (after[k] ?? null))
        .map((field) => ({ field, from: before[field] ?? null, to: after[field] ?? null }));
      if (r.justification !== v.justification) changes.push({ field: "Justification", from: "(changed)", to: "(see the request)" });
      changes.push({ field: "Status", from: DEPT_STATUS_LABEL.returned, to: DEPT_STATUS_LABEL[state.status] }, { field: "Waits for", from: null, to: waitsLabel(state, stop) });

      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(departmentRequest)
        .set({
          assetId: a?.id ?? null,
          itemName: v.itemName,
          quantity: v.quantity,
          estimatedAmount: v.estimatedAmount,
          justification: v.justification,
          urgency: v.urgency,
          status: state.status,
          currentApprover: state.currentApprover,
          updatedAt: now,
        })
        .where(and(eq(departmentRequest.id, r.id), eq(departmentRequest.status, "returned"), eq(departmentRequest.raisedBy, me.id)));
      if (done.rowCount !== 1) throw new Refused("This request changed at the same moment. Nothing was changed; look at it again.");
      await tx.insert(departmentRequestStep).values({ requestId: r.id, action: "resubmitted", role: "raiser", comment: note, byUser: me.id, at: now });
      await audit(tx, me.id, {
        entity: "department_request",
        entityId: r.id,
        action: "resubmitted",
        summary: `${DEPT_KIND_SHORT[r.kind]} request resubmitted for ${dept.name} by ${mine.name}: ${v.itemName}`,
        changes,
        reason: [note, state.status === "pending" ? routingNote(stop) : null].filter(Boolean).join(" ") || null,
      });
      return { state, stop };
    })
  );

  refresh(requestId);
  await flash(`Request resubmitted. It starts again from the beginning. ${waitsSentence(result.state, result.stop)}`);
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * WITHDRAW
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Withdraw a request: the raiser only, while it is returned, or before
 * anyone has acted on it since it was last submitted (the steps are read
 * under the request's lock). An optional reason. Closed for good.
 */
export async function withdrawDepartmentRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"], "withdrawDepartmentRequest");
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(PAGE);
  const back = requestPath(requestId);
  const reason = oneLine(str(fd, "reason")) || null;
  if (reason && charLength(reason) > DEPT_COMMENT_MAX) {
    await flash(`Keep the reason within ${DEPT_COMMENT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "withdrawDepartmentRequest", me.id);

  await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await lockRequest(tx, requestId);
      if (r.raisedBy !== me.id) throw new Refused("Only the person who raised this request withdraws it.");
      const steps = await tx
        .select({ action: departmentRequestStep.action })
        .from(departmentRequestStep)
        .where(eq(departmentRequestStep.requestId, r.id))
        .orderBy(asc(departmentRequestStep.at), asc(departmentRequestStep.id));
      const refusal = withdrawDeptRefusal(r, actedSince(steps.map((s) => ({ action: s.action as DeptRequestAction }))));
      if (refusal) throw new Refused(`${refusal} Nothing was changed.`);
      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(departmentRequest)
        .set({ status: AFTER_WITHDRAW.status, currentApprover: AFTER_WITHDRAW.currentApprover, decidedAt: now, updatedAt: now })
        .where(
          and(
            eq(departmentRequest.id, r.id),
            eq(departmentRequest.status, r.status),
            r.currentApprover === null ? isNull(departmentRequest.currentApprover) : eq(departmentRequest.currentApprover, r.currentApprover)
          )
        );
      if (done.rowCount !== 1) throw new Refused("This request was acted on at the same moment. Nothing was changed; look at it again.");
      await tx.insert(departmentRequestStep).values({ requestId: r.id, action: "withdrawn", role: "raiser", comment: reason, byUser: me.id, at: now });
      await audit(tx, me.id, {
        entity: "department_request",
        entityId: r.id,
        action: "withdrawn",
        summary: `${DEPT_KIND_SHORT[r.kind]} request withdrawn: ${r.itemName}`,
        changes: [{ field: "Status", from: DEPT_STATUS_LABEL[r.status], to: DEPT_STATUS_LABEL.withdrawn }],
        reason,
      });
    })
  );

  refresh(requestId);
  await flash("Request withdrawn. Nobody acts on it now.");
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * MAINTENANCE CHECK (replacements)
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * The maintenance team's check of a replacement (the logins granted
 * Maintenance, and the administrator; never the raiser):
 *  - replace_confirmed: it cannot be repaired. The request moves on to the
 *    first approver up the raiser's line, or the administrator.
 *  - repairable (a comment is required, at least 3 characters): the request
 *    closes as rejected; a breakdown ticket is opened for the asset unless
 *    it has an open one, and the asset is recorded as Needs repair.
 * Under the request's lock (and the asset's); guarded on status
 * 'maintenance_check'.
 */
export async function checkDepartmentRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"], "checkDepartmentRequest");
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(CHECKS);
  const back = requestPath(requestId);
  const outcome = str(fd, "outcome");
  if (outcome !== "replace_confirmed" && outcome !== "repairable") {
    await flash("Choose Confirm Replacement or Can Be Repaired.", "error");
    redirect(back);
  }
  const read = readComment(str(fd, "comment"), outcome === "repairable" ? "repairable" : null);
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const comment = read.comment;
  const team = await hasModule(me, "maintenance");
  if (!team) {
    await flash("Only the maintenance team and the administrator check a replacement. Nothing was changed.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "checkDepartmentRequest", me.id);
  const role = me.role === "admin" ? ("admin" as const) : ("maintenance" as const);

  type Outcome = { kind: "confirmed"; state: RouteState; stop: NextStop } | { kind: "repairable"; ticketId: number | null; conditionChanged: boolean; assetId: number };
  const result = await refusing(back, () =>
    db.transaction(async (tx): Promise<Outcome> => {
      const r = await lockRequest(tx, requestId);
      if (!mayCheck(me, team, r)) throw new Refused(checkRefusal(me, team, r));
      if (r.kind !== "replacement" || r.assetId === null) throw new Refused("Only a replacement is checked by the maintenance team. Nothing was changed.");
      const dept = await tx.select({ name: department.name }).from(department).where(eq(department.id, r.departmentId)).then(one);
      const now = new Date();
      const guard = and(eq(departmentRequest.id, r.id), eq(departmentRequest.status, "maintenance_check"));

      if (outcome === "replace_confirmed") {
        const stop = await firstStop(tx, r.raisedBy);
        const state = afterCheck("replace_confirmed", stop);
        await claimSubmission(tx, sent);
        const done = await tx.update(departmentRequest).set({ status: state.status, currentApprover: state.currentApprover, updatedAt: now }).where(guard);
        if (done.rowCount !== 1) throw new Refused("This request was checked at the same moment. Nothing was changed; look at it again.");
        await tx.insert(departmentRequestStep).values({ requestId: r.id, action: "replace_confirmed", role, comment, byUser: me.id, at: now });
        await audit(tx, me.id, {
          entity: "department_request",
          entityId: r.id,
          action: "replace_confirmed",
          summary: `Replacement confirmed by the maintenance team (cannot be repaired) for ${dept.name}: ${r.itemName}`,
          changes: [
            { field: "Status", from: DEPT_STATUS_LABEL.maintenance_check, to: DEPT_STATUS_LABEL.pending },
            { field: "Waits for", from: "The maintenance team", to: stopLabel(stop) },
          ],
          reason: [comment, routingNote(stop)].filter(Boolean).join(" ") || null,
        });
        return { kind: "confirmed", state, stop };
      }

      // Repairable: closed as rejected; a ticket and the asset's condition, under the asset's lock.
      const a = await tx.select().from(asset).where(eq(asset.id, r.assetId)).for("update").then(first);
      if (!a) throw new Refused("The asset is no longer on record. Nothing was changed.");
      if (a.status === "disposed") throw new Refused("The asset has been disposed of, so it cannot be repaired. Confirm the replacement instead. Nothing was changed.");
      const state = afterCheck("repairable", { kind: "admin", skipped: [] });
      await claimSubmission(tx, sent);
      const done = await tx.update(departmentRequest).set({ status: state.status, currentApprover: null, decidedAt: now, updatedAt: now }).where(guard);
      if (done.rowCount !== 1) throw new Refused("This request was checked at the same moment. Nothing was changed; look at it again.");
      await tx.insert(departmentRequestStep).values({ requestId: r.id, action: "repairable", role, comment, byUser: me.id, at: now });

      const label = `${a.assetTag} ${a.name}`;
      const openTicket = await tx
        .select({ id: maintenanceTicket.id })
        .from(maintenanceTicket)
        .where(and(eq(maintenanceTicket.assetId, a.id), eq(maintenanceTicket.kind, "breakdown"), inArray(maintenanceTicket.status, ["open", "in_progress", "on_hold"])))
        // Locked, so a cancel at the same moment cannot leave the asset with no open ticket.
        .for("update")
        .then(first);
      let ticketId: number | null = null;
      if (!openTicket) {
        const t = await tx
          .insert(maintenanceTicket)
          .values({
            assetId: a.id,
            planId: null,
            kind: "breakdown",
            status: "open",
            priority: "normal",
            problem: comment!,
            reportedBy: me.id,
            reportedAt: now,
            updatedAt: now,
          })
          .returning({ id: maintenanceTicket.id })
          .then(one);
        ticketId = t.id;
        await tx.insert(maintenanceEvent).values({
          ticketId: t.id,
          action: "reported",
          note: `Found repairable on department request ${r.id} (replacement asked by ${dept.name}).`,
          byUser: me.id,
          at: now,
        });
        await audit(tx, me.id, {
          entity: "maintenance_ticket",
          entityId: t.id,
          action: "reported",
          summary: `Breakdown ticket opened for ${label} from department request ${r.id}`,
          changes: [
            { field: "Kind", from: null, to: "Breakdown" },
            { field: "Priority", from: null, to: "Normal" },
          ],
          reason: comment,
        });
      }
      const conditionChanged = a.condition !== "needs_repair" && a.condition !== "under_repair";
      if (conditionChanged) {
        const note = `Found repairable on department request ${r.id}: ${comment}`.slice(0, 1000);
        await tx.insert(assetConditionChange).values({ assetId: a.id, fromCondition: a.condition, toCondition: "needs_repair", note, changedBy: me.id, changedAt: now });
        await tx.update(asset).set({ condition: "needs_repair", updatedAt: now }).where(eq(asset.id, a.id));
        await audit(tx, me.id, {
          entity: "asset",
          entityId: a.id,
          action: "condition_changed",
          summary: `Condition of ${label}: ${ASSET_CONDITION_LABEL.needs_repair}`,
          changes: [{ field: "Condition", from: ASSET_CONDITION_LABEL[a.condition], to: ASSET_CONDITION_LABEL.needs_repair }],
          reason: note,
        });
      }
      await audit(tx, me.id, {
        entity: "department_request",
        entityId: r.id,
        action: "repairable",
        summary: `Replacement found repairable by the maintenance team, request closed, for ${dept.name}: ${r.itemName}`,
        changes: [
          { field: "Status", from: DEPT_STATUS_LABEL.maintenance_check, to: DEPT_STATUS_LABEL.rejected },
          ...(ticketId ? [{ field: "Maintenance ticket", from: null, to: `Opened (${ticketId})` }] : [{ field: "Maintenance ticket", from: null, to: "Already open" }]),
          ...(conditionChanged ? [{ field: "Asset condition", from: ASSET_CONDITION_LABEL[a.condition], to: ASSET_CONDITION_LABEL.needs_repair }] : []),
        ],
        reason: comment,
      });
      return { kind: "repairable", ticketId, conditionChanged, assetId: a.id };
    })
  );

  if (result.kind === "confirmed") {
    refresh(requestId);
    await flash(`Replacement confirmed. ${waitsSentence(result.state, result.stop)}`);
  } else {
    refresh(requestId, result.assetId);
    await flash(
      `Recorded as repairable. The request is closed and the raiser sees your comment. ${
        result.ticketId ? "A breakdown ticket is open for the asset" : "The asset already has an open breakdown ticket"
      }${result.conditionChanged ? ", and it is marked Needs repair." : "."}`
    );
  }
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * DECIDE
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Approve, reject or return a pending request for changes, with a comment
 * (required to reject or return). The approver it waits on, or the
 * administrator at any step; never the raiser. Under the request's lock,
 * then the deciding approver's staff record's (their limit):
 *  - approve: final for the administrator, or an approver whose approval
 *    limit covers the estimated amount; otherwise on to the next approver up
 *    the line able to decide, or the administrator;
 *  - reject: closed, with the comment;
 *  - return: back to the raiser to edit and resubmit, with the comment.
 * Guarded on status 'pending' and the login it waited on.
 */
export async function decideDepartmentRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"], "decideDepartmentRequest");
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(PAGE);
  const back = requestPath(requestId);
  const decision = str(fd, "decision");
  if (decision !== "approve" && decision !== "reject" && decision !== "return") {
    await flash("Choose Approve, Return for Changes or Reject.", "error");
    redirect(back);
  }
  const read = readComment(str(fd, "comment"), decision === "approve" ? null : decision);
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const comment = read.comment;
  const sent = submissionOf(fd, "decideDepartmentRequest", me.id);
  const asAdmin = me.role === "admin";

  type Outcome = { kind: "final" } | { kind: "passed"; state: RouteState; stop: NextStop } | { kind: "rejected" } | { kind: "returned" };
  const outcome = await refusing(back, () =>
    db.transaction(async (tx): Promise<Outcome> => {
      const r = await lockRequest(tx, requestId);
      if (!mayDecideDept(me, r)) throw new Refused(decideDeptRefusal(me, r));
      // The deciding approver's staff record, locked so the limit read is the
      // one in force (setApprovalLimit takes the same lock).
      const approver = asAdmin ? undefined : await lockOwnStaff(tx, me.id);
      if (!asAdmin && (!approver || approver.status !== "active")) {
        throw new Refused("Your staff record is marked as left or is not linked, so the administrator decides this request now. Nothing was changed.");
      }
      const dept = await tx.select({ name: department.name }).from(department).where(eq(department.id, r.departmentId)).then(one);
      const now = new Date();
      const guard = and(
        eq(departmentRequest.id, r.id),
        eq(departmentRequest.status, "pending"),
        r.currentApprover === null ? isNull(departmentRequest.currentApprover) : eq(departmentRequest.currentApprover, r.currentApprover)
      );
      const role = asAdmin ? ("admin" as const) : ("manager" as const);
      const who = asAdmin ? "the administrator" : approver!.name;
      const waitedOn = r.currentApprover === null ? "The administrator" : (approver?.name ?? "An approver");

      if (decision === "reject" || decision === "return") {
        const state = afterDecision(decision, { asAdmin, approverLimit: null, amount: r.estimatedAmount, next: null });
        await claimSubmission(tx, sent);
        const done = await tx
          .update(departmentRequest)
          .set({ status: state.status, currentApprover: null, decidedAt: state.decided ? now : null, updatedAt: now })
          .where(guard);
        if (done.rowCount !== 1) throw new Refused("This request was decided at the same moment. Nothing was changed; look at it again.");
        const action = decision === "reject" ? ("rejected" as const) : ("returned" as const);
        await tx.insert(departmentRequestStep).values({ requestId: r.id, action, role, comment, byUser: me.id, at: now });
        await audit(tx, me.id, {
          entity: "department_request",
          entityId: r.id,
          action,
          summary: `${DEPT_KIND_SHORT[r.kind]} request for ${dept.name} ${decision === "reject" ? "rejected (final decision)" : "returned for changes"} by ${who}: ${r.itemName}`,
          changes: [{ field: "Status", from: DEPT_STATUS_LABEL.pending, to: DEPT_STATUS_LABEL[state.status] }],
          reason: comment,
        });
        return decision === "reject" ? { kind: "rejected" } : { kind: "returned" };
      }

      // Approve: final, or on up the line.
      const final = approvalIsFinal(asAdmin, approver?.approvalLimit ?? null, r.estimatedAmount);
      const next = final ? null : nextStop(await chainPeople(tx), approver!.reportsTo, r.raisedBy);
      const state = afterDecision("approve", { asAdmin, approverLimit: approver?.approvalLimit ?? null, amount: r.estimatedAmount, next });
      await claimSubmission(tx, sent);
      const done = await tx
        .update(departmentRequest)
        .set({ status: state.status, currentApprover: state.currentApprover, decidedAt: state.decided ? now : null, updatedAt: now })
        .where(guard);
      if (done.rowCount !== 1) throw new Refused("This request was decided at the same moment. Nothing was changed; look at it again.");
      await tx.insert(departmentRequestStep).values({ requestId: r.id, action: "approved", role, comment, byUser: me.id, at: now });
      const changes: Change[] = final
        ? [
            { field: "Status", from: DEPT_STATUS_LABEL.pending, to: DEPT_STATUS_LABEL.approved },
            ...(!asAdmin ? [{ field: "Within approval limit", from: null, to: `${fmtRupees(r.estimatedAmount)} of ${fmtRupees(approver!.approvalLimit)}` }] : []),
          ]
        : [{ field: "Waits for", from: waitedOn, to: stopLabel(next!) }];
      await audit(tx, me.id, {
        entity: "department_request",
        entityId: r.id,
        action: "approved",
        summary: final
          ? `${DEPT_KIND_SHORT[r.kind]} request for ${dept.name} approved by ${who} (final decision): ${r.itemName}`
          : `${DEPT_KIND_SHORT[r.kind]} request for ${dept.name} approved by ${who} and passed to ${next!.kind === "admin" ? "the administrator" : next!.name}: ${r.itemName}`,
        changes,
        reason: [comment, next ? routingNote(next) : null].filter(Boolean).join(" ") || null,
      });
      return final ? { kind: "final" } : { kind: "passed", state, stop: next! };
    })
  );

  refresh(requestId);
  if (outcome.kind === "final") await flash("Request approved. This is the final decision.");
  else if (outcome.kind === "passed") await flash(`Approved and passed up. ${waitsSentence(outcome.state, outcome.stop)}`);
  else if (outcome.kind === "rejected") await flash("Request rejected. The raiser sees your comment.");
  else await flash("Returned for changes. The raiser sees your comment, edits the request and resubmits it.");
  redirect(back);
}
