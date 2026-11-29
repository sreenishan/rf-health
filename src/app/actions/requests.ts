"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { approvalRequest, approvalRequestStep, asset, assetTransfer, auditLog, db, department, first, one, staff } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { withParams } from "@/lib/scheduling";
import { staffOfLogin } from "@/lib/leave-data";
import { chainPeople } from "@/lib/request-data";
import { ASSET_STATUS_LABEL, OPEN_TRANSFER_STATUSES, transferRefusal } from "@/lib/assets";
import {
  REQUEST_STATUS_LABEL,
  REQUEST_TEXT_MAX,
  REQUEST_TYPE_LABEL,
  decideRefusal,
  fmtAmount,
  isRequestType,
  limitCovers,
  mayDecide,
  mayResubmit,
  nextStop,
  readAmount,
  readRequestInput,
  routingNote,
  stopLabel,
  transferTitle,
  withdrawRefusal,
  type NextStop,
  type RequestStatus,
  type RequestType,
  type RequestValue,
} from "@/lib/requests";

/**
 * Hierarchy and approval requests (hospital feedback step 5e, owner approval
 * 18 Nov 2026, step 5 design note section 5; "up the chain with limits").
 *
 * Who:
 *  - raiseRequest: a login with an active staff record, for itself.
 *  - resubmitRequest, withdrawRequest: the raiser (resubmit while returned;
 *    withdraw while returned, or pending before any approval since it was
 *    last submitted).
 *  - decideRequest (approve, reject, return for changes): the manager the
 *    request waits for, or the administrator at any step. Never the raiser.
 *  - setApprovalLimit: the administrator.
 * A request is decided by whoever stands in the raiser's reporting line, not
 * by a role, so the role check of the first four names every role and the
 * action then checks the staff record and the request's state on the server,
 * under the row locks. A login granted Requests reads every request (All
 * Requests) and decides only what any login may.
 *
 * Nothing is deleted: a request is rejected or withdrawn and keeps its record
 * and its steps. Each write locks what it changes (the request; the staff
 * record of the raiser or of the deciding manager; the asset), claims the
 * form's one-time token, writes the request, a step (approval_request_step)
 * and the audit_log row (entity "approval_request"; "staff" for a limit; no
 * patient) in the same transaction. Every transition guards its UPDATE on
 * the state it read (status, the manager it waits for, the approvals so far)
 * and checks that one row changed.
 *
 * An Asset transfer request finally approved opens the 5b transfer, already
 * approved by the final approver (asset marked Transferred, ready to be
 * received), in the same transaction, re-checking 5b's rules under the
 * asset's lock: not disposed, no other open transfer (asset_transfer_open_uniq
 * refuses one again), still in the department it was requested from.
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

const MY_REQUESTS = "/requests";
const APPROVALS = "/requests/approvals";
const ALL_REQUESTS = "/staff-requests";
const LIMITS = "/staff/approval-limits";
const requestPath = (id: number) => `/requests/${id}`;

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
    entity: "approval_request" | "asset_transfer" | "staff";
    entityId: number;
    action: "raised" | "resubmitted" | "approved" | "rejected" | "returned" | "withdrawn" | "limit_changed";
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

function refreshRequests(requestId?: number, assetId?: number | null) {
  revalidatePath(MY_REQUESTS);
  revalidatePath(APPROVALS);
  revalidatePath(ALL_REQUESTS);
  if (requestId) revalidatePath(requestPath(requestId));
  if (assetId) {
    revalidatePath("/assets");
    revalidatePath("/assets/transfers");
    revalidatePath(`/assets/${assetId}`);
  }
}

/** A staff record, locked for this transaction. */
async function lockStaff(tx: Tx, id: number) {
  const row = await tx.select().from(staff).where(eq(staff.id, id)).for("update").then(first);
  if (!row) throw new Refused("That staff record is not on file.");
  return row;
}

/** The request, locked for this transaction. */
async function lockRequest(tx: Tx, id: number) {
  const row = await tx.select().from(approvalRequest).where(eq(approvalRequest.id, id)).for("update").then(first);
  if (!row) throw new Refused("That request is not on record.");
  return { ...row, type: row.type as RequestType, status: row.status as RequestStatus };
}

async function departmentName(tx: Tx, id: number | null): Promise<string> {
  if (id === null) return "Unknown department";
  return (await tx.select({ name: department.name }).from(department).where(eq(department.id, id)).then(first))?.name ?? "Unknown department";
}

/** Where the request goes from this staff record's manager up, read in the transaction. */
async function routeFrom(tx: Tx, fromReportsTo: number | null, raiserUserId: number): Promise<NextStop> {
  return nextStop(await chainPeople(tx), fromReportsTo, raiserUserId);
}

/** The columns a request's routing writes. */
function routeColumns(stop: NextStop) {
  return stop.kind === "manager" ? { currentStaffId: stop.staffId, currentApproverId: stop.userId } : { currentStaffId: null, currentApproverId: null };
}

/** The columns a step's routing writes. */
function stepRoute(stop: NextStop) {
  return {
    routedTo: stop.kind,
    nextStaffId: stop.kind === "manager" ? stop.staffId : null,
    nextApproverId: stop.kind === "manager" ? stop.userId : null,
    routingNote: routingNote(stop),
  };
}

/** "It waits for Sr. Mary Thomas (Nursing Superintendent)." with who was skipped. */
function waitsSentence(stop: NextStop): string {
  const skipped = stop.skipped.length ? ` (${stop.skipped.join("; ")})` : "";
  return stop.kind === "manager"
    ? `It waits for ${stopLabel(stop)}${skipped}.`
    : `It waits for the administrator${skipped || " (nobody above is able to decide)"}.`;
}

/**
 * An asset transfer's asset and departments, checked under the asset's lock:
 * on record, not disposed, no open 5b transfer, the receiving department
 * active and not the asset's own.
 */
async function checkTransfer(tx: Tx, assetId: number, toDepartmentId: number) {
  const a = await tx.select().from(asset).where(eq(asset.id, assetId)).for("update").then(first);
  if (!a) throw new Refused("Choose the asset from the list.");
  const open = await tx
    .select({ id: assetTransfer.id })
    .from(assetTransfer)
    .where(and(eq(assetTransfer.assetId, a.id), inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES])))
    .then(first);
  const refusal = transferRefusal(a, !!open);
  if (refusal) throw new Refused(`${refusal} Nothing was sent.`);
  const dest = await tx.select().from(department).where(eq(department.id, toDepartmentId)).then(first);
  if (!dest) throw new Refused("Choose the receiving department from the list.");
  if (!dest.active) throw new Refused(`${dest.name} is inactive. Choose an active department.`);
  if (dest.id === a.departmentId) throw new Refused(`The asset is already in ${dest.name}. Choose another department.`);
  const from = await departmentName(tx, a.departmentId);
  return { a, from, dest };
}

/** The request's fields as written, and what the audit row shows of them. */
async function requestFields(tx: Tx, v: RequestValue) {
  if (v.type === "asset_transfer") {
    const { a, from, dest } = await checkTransfer(tx, v.assetId, v.toDepartmentId);
    return {
      cols: {
        title: transferTitle(a, from, dest.name),
        details: v.details,
        amount: null,
        assetId: a.id,
        fromDepartmentId: a.departmentId,
        toDepartmentId: dest.id,
      },
      shown: { Asset: `${a.assetTag} ${a.name}`, From: from, To: dest.name, Reason: v.details } as Record<string, string | null>,
    };
  }
  return {
    cols: { title: v.title, details: v.details, amount: v.amount, assetId: null, fromDepartmentId: null, toDepartmentId: null },
    shown: { Title: v.title, Details: v.details, Amount: v.amount === null ? null : fmtAmount(v.amount) } as Record<string, string | null>,
  };
}

/** What a refused request form carries back: its type and choices, never the text. */
function carried(fd: FormData) {
  return {
    type: str(fd, "type") || undefined,
    assetId: str(fd, "assetId") || undefined,
    toDepartmentId: str(fd, "toDepartmentId") || undefined,
    amount: readAmount(str(fd, "amount")) || undefined,
  };
}

function readForm(fd: FormData, type: RequestType) {
  return readRequestInput({
    type,
    title: str(fd, "title"),
    details: String(fd.get("details") ?? ""),
    amount: str(fd, "amount"),
    assetId: idOf(fd, "assetId"),
    toDepartmentId: idOf(fd, "toDepartmentId"),
  });
}

/* ════════════════════════════════════════════════════════════════════════════
 * RAISE
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Raise a request: a Purchase (title, details, estimated amount of at least
 * ₹1), an Asset transfer (asset, receiving department, reason) or Other
 * (title, details, optional amount). For the login's own active staff record.
 * Under the staff record's lock (and the asset's): it goes to the first
 * manager up the line able to decide, or to the administrator.
 */
export async function raiseRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  const mine = await staffOfLogin(me.id);
  const typeRaw = str(fd, "type");
  const back = withParams(MY_REQUESTS, carried(fd));
  if (!mine) {
    await flash("Your login has no staff record, so there is nothing to raise a request from. Ask the administrator to link one on Staff.", "error");
    redirect(MY_REQUESTS);
  }
  if (!isRequestType(typeRaw)) {
    await flash("Choose the type of request: Purchase, Asset transfer or Other.", "error");
    redirect(MY_REQUESTS);
  }
  const read = readForm(fd, typeRaw);
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "raiseRequest", me.id);

  let result: { id: number; stop: NextStop; assetId: number | null };
  try {
    result = await refusing(back, () =>
      db.transaction(async (tx) => {
        const person = await lockStaff(tx, mine.id);
        if (person.userId !== me.id) throw new Refused("Your staff record changed at the same moment. Nothing was sent; try again.");
        if (person.status !== "active") throw new Refused("Your staff record is marked as left. No new request is raised.");
        const { cols, shown } = await requestFields(tx, v);
        const stop = await routeFrom(tx, person.reportsTo, me.id);
        await claimSubmission(tx, sent);
        const now = new Date();
        const row = await tx
          .insert(approvalRequest)
          .values({
            type: v.type,
            ...cols,
            raisedByStaffId: person.id,
            raisedBy: me.id,
            raisedAt: now,
            submittedAt: now,
            status: "pending",
            ...routeColumns(stop),
            level: 0,
            updatedAt: now,
          })
          .returning({ id: approvalRequest.id })
          .then(one);
        await tx.insert(approvalRequestStep).values({
          requestId: row.id,
          action: "raised",
          actedBy: me.id,
          actedAs: "raiser",
          actorStaffId: person.id,
          actedAt: now,
          ...stepRoute(stop),
        });
        const changes: Change[] = [
          { field: "Type", from: null, to: REQUEST_TYPE_LABEL[v.type] },
          ...Object.entries(shown)
            .filter(([k, val]) => k !== "Details" && k !== "Reason" && val !== null)
            .map(([field, to]) => ({ field, from: null, to })),
          { field: "Waits for", from: null, to: stopLabel(stop) },
        ];
        await audit(tx, me.id, {
          entity: "approval_request",
          entityId: row.id,
          action: "raised",
          summary: `${REQUEST_TYPE_LABEL[v.type]} request raised by ${person.name}: ${cols.title}${cols.amount !== null ? ` (${fmtAmount(cols.amount)})` : ""}`,
          changes,
          reason: routingNote(stop),
        });
        return { id: row.id, stop, assetId: cols.assetId };
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash("This request was sent at the same moment. Nothing more was sent.", "error");
      redirect(MY_REQUESTS);
    }
    throw e;
  }

  refreshRequests(result.id);
  await flash(`Request raised. ${waitsSentence(result.stop)}`);
  redirect(requestPath(result.id));
}

/* ════════════════════════════════════════════════════════════════════════════
 * RESUBMIT (after being returned)
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Edit a returned request and send it again: the raiser only. Its type stays;
 * its fields are read again as when raised. It starts again at the first
 * manager able to decide (level back to nought). Under the request's lock,
 * then the raiser's staff record's (and the asset's); the UPDATE is guarded
 * on status 'returned'.
 */
export async function resubmitRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(MY_REQUESTS);
  const back = requestPath(requestId);
  const note = oneLine(str(fd, "note")) || null;
  if (note && note.length > REQUEST_TEXT_MAX) {
    await flash(`Keep the note within ${REQUEST_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "resubmitRequest", me.id);

  const result = await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await lockRequest(tx, requestId);
      if (!mayResubmit(me, r)) {
        throw new Refused(
          r.raisedBy !== me.id
            ? "Only the person who raised this request edits and resubmits it."
            : `This request is ${REQUEST_STATUS_LABEL[r.status].toLowerCase()}, not returned for changes. Nothing was changed.`
        );
      }
      const read = readForm(fd, r.type);
      if (!read.ok) throw new Refused(read.error);
      const person = await lockStaff(tx, r.raisedByStaffId);
      if (person.status !== "active") throw new Refused("Your staff record is marked as left. Withdraw the request instead.");
      const { cols, shown } = await requestFields(tx, read.value);
      const stop = await routeFrom(tx, person.reportsTo, me.id);
      const before: Record<string, string | null> =
        r.type === "asset_transfer"
          ? { Asset: shown.Asset, From: await departmentName(tx, r.fromDepartmentId), To: await departmentName(tx, r.toDepartmentId), Reason: r.details }
          : { Title: r.title, Details: r.details, Amount: r.amount === null ? null : fmtAmount(r.amount) };
      if (r.type === "asset_transfer" && r.assetId !== cols.assetId) {
        const old = await tx.select({ assetTag: asset.assetTag, name: asset.name }).from(asset).where(eq(asset.id, r.assetId!)).then(first);
        before.Asset = old ? `${old.assetTag} ${old.name}` : null;
      }
      const changes: Change[] = Object.keys(shown)
        .filter((k) => (before[k] ?? null) !== (shown[k] ?? null))
        .map((field) => ({ field, from: before[field] ?? null, to: shown[field] ?? null }));
      changes.push({ field: "Status", from: REQUEST_STATUS_LABEL.returned, to: REQUEST_STATUS_LABEL.pending }, { field: "Waits for", from: null, to: stopLabel(stop) });

      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(approvalRequest)
        .set({ ...cols, status: "pending", ...routeColumns(stop), level: 0, submittedAt: now, updatedAt: now })
        .where(and(eq(approvalRequest.id, r.id), eq(approvalRequest.status, "returned"), eq(approvalRequest.raisedBy, me.id)));
      if (done.rowCount !== 1) throw new Refused("This request changed at the same moment. Nothing was changed; look at it again.");
      await tx.insert(approvalRequestStep).values({
        requestId: r.id,
        action: "resubmitted",
        actedBy: me.id,
        actedAs: "raiser",
        actorStaffId: person.id,
        actedAt: now,
        comment: note,
        ...stepRoute(stop),
      });
      await audit(tx, me.id, {
        entity: "approval_request",
        entityId: r.id,
        action: "resubmitted",
        summary: `${REQUEST_TYPE_LABEL[r.type]} request resubmitted by ${person.name}: ${cols.title}`,
        changes,
        reason: [note, routingNote(stop)].filter(Boolean).join(" ") || null,
      });
      return { stop, assetId: cols.assetId };
    })
  );

  refreshRequests(requestId);
  await flash(`Request resubmitted. It starts again at the first manager. ${waitsSentence(result.stop)}`);
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * WITHDRAW
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Withdraw a request: the raiser only, while it is returned, or pending
 * before any manager has approved it since it was last submitted. An
 * optional reason. Closed; nobody decides it any more. The UPDATE is guarded
 * on the status and the approvals read.
 */
export async function withdrawRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(MY_REQUESTS);
  const back = requestPath(requestId);
  const reason = oneLine(str(fd, "reason")) || null;
  if (reason && reason.length > REQUEST_TEXT_MAX) {
    await flash(`Keep the reason within ${REQUEST_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "withdrawRequest", me.id);

  await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await lockRequest(tx, requestId);
      if (r.raisedBy !== me.id) throw new Refused("Only the person who raised this request withdraws it.");
      const refusal = withdrawRefusal(r);
      if (refusal) throw new Refused(`${refusal} Nothing was changed.`);
      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(approvalRequest)
        .set({ status: "withdrawn", currentStaffId: null, currentApproverId: null, level: 0, closedBy: me.id, closedAt: now, closingComment: reason, updatedAt: now })
        .where(and(eq(approvalRequest.id, r.id), eq(approvalRequest.status, r.status), eq(approvalRequest.level, r.level)));
      if (done.rowCount !== 1) throw new Refused("This request was decided at the same moment. Nothing was changed; look at it again.");
      await tx.insert(approvalRequestStep).values({
        requestId: r.id,
        action: "withdrawn",
        actedBy: me.id,
        actedAs: "raiser",
        actorStaffId: r.raisedByStaffId,
        actedAt: now,
        comment: reason,
      });
      await audit(tx, me.id, {
        entity: "approval_request",
        entityId: r.id,
        action: "withdrawn",
        summary: `${REQUEST_TYPE_LABEL[r.type]} request withdrawn: ${r.title}`,
        changes: [{ field: "Status", from: REQUEST_STATUS_LABEL[r.status], to: REQUEST_STATUS_LABEL.withdrawn }],
        reason,
      });
    })
  );

  refreshRequests(requestId);
  await flash("Request withdrawn. Nobody decides it now.");
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * DECIDE
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Approve, reject or return a pending request for changes, with a comment
 * (required to reject or return). The manager it waits for, or the
 * administrator at any step; never the raiser. Under the request's lock,
 * then the deciding manager's staff record's (their limit), then the
 * asset's:
 *
 *  - approve: final for the administrator, or a manager whose approval limit
 *    covers the amount (a request with no amount is final only at the
 *    administrator); otherwise it moves to the next manager up able to
 *    decide, or to the administrator. A final Asset transfer approval opens
 *    the 5b transfer, already approved, in the same transaction;
 *  - reject: closed, with the comment;
 *  - return: back to the raiser to edit and resubmit, with the comment.
 * The UPDATE is guarded on status 'pending', the manager it waited for and
 * the approvals so far, and must change one row.
 */
export async function decideRequest(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(APPROVALS);
  const back = requestPath(requestId);
  const decision = str(fd, "decision");
  const comment = oneLine(str(fd, "comment")) || null;
  if (decision !== "approve" && decision !== "reject" && decision !== "return") {
    await flash("Choose Approve, Return for Changes or Reject.", "error");
    redirect(back);
  }
  if (decision !== "approve" && !comment) {
    await flash(
      decision === "reject"
        ? "Give a comment saying why the request is rejected. Nothing was changed."
        : "Give a comment saying what to change. Nothing was changed.",
      "error"
    );
    redirect(back);
  }
  if (comment && comment.length > REQUEST_TEXT_MAX) {
    await flash(`Keep the comment within ${REQUEST_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "decideRequest", me.id);
  const asAdmin = me.role === "admin";

  type Outcome =
    | { kind: "final"; transfer: { to: string } | null; assetId: number | null }
    | { kind: "passed"; stop: NextStop }
    | { kind: "rejected" }
    | { kind: "returned"; raiser: string };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const r = await lockRequest(tx, requestId);
        if (!mayDecide(me, r)) throw new Refused(decideRefusal(me, r));
        const raiser = await tx.select({ name: staff.name }).from(staff).where(eq(staff.id, r.raisedByStaffId)).then(one);
        // The deciding manager's staff record, locked so the limit read is the
        // one in force (setApprovalLimit takes the same lock).
        const manager = !asAdmin && r.currentStaffId !== null ? await lockStaff(tx, r.currentStaffId) : null;
        if (!asAdmin && (!manager || manager.userId !== me.id)) throw new Refused(decideRefusal(me, r));
        if (manager && manager.status !== "active") {
          throw new Refused("Your staff record is marked as left, so the administrator decides this request now. Nothing was changed.");
        }
        const mine = asAdmin ? await tx.select({ id: staff.id }).from(staff).where(eq(staff.userId, me.id)).then(first) : undefined;
        const actorStaffId = manager?.id ?? mine?.id ?? null;
        const now = new Date();
        const guard = and(
          eq(approvalRequest.id, r.id),
          eq(approvalRequest.status, "pending"),
          eq(approvalRequest.level, r.level),
          r.currentApproverId === null ? isNull(approvalRequest.currentApproverId) : eq(approvalRequest.currentApproverId, r.currentApproverId)
        );
        const actedAs = asAdmin ? ("admin" as const) : ("manager" as const);
        const who = asAdmin ? "the administrator" : `${manager!.name}`;

        if (decision === "reject" || decision === "return") {
          const reject = decision === "reject";
          await claimSubmission(tx, sent);
          const done = await tx
            .update(approvalRequest)
            .set(
              reject
                ? { status: "rejected", currentStaffId: null, currentApproverId: null, closedBy: me.id, closedAt: now, closingComment: comment, updatedAt: now }
                : { status: "returned", currentStaffId: null, currentApproverId: null, level: 0, updatedAt: now }
            )
            .where(guard);
          if (done.rowCount !== 1) throw new Refused("This request was decided at the same moment. Nothing was changed; look at it again.");
          await tx.insert(approvalRequestStep).values({
            requestId: r.id,
            action: reject ? "rejected" : "returned",
            actedBy: me.id,
            actedAs,
            actorStaffId,
            actedAt: now,
            comment,
          });
          await audit(tx, me.id, {
            entity: "approval_request",
            entityId: r.id,
            action: reject ? "rejected" : "returned",
            summary: `${REQUEST_TYPE_LABEL[r.type]} request ${reject ? "rejected (final decision)" : "returned for changes"} by ${who}: ${r.title}`,
            changes: [{ field: "Status", from: REQUEST_STATUS_LABEL.pending, to: REQUEST_STATUS_LABEL[reject ? "rejected" : "returned"] }],
            reason: comment,
          });
          return reject ? { kind: "rejected" } : { kind: "returned", raiser: raiser.name };
        }

        // Approve: final, or on up the line.
        const final = asAdmin || limitCovers(manager!.approvalLimit, r.amount);
        const stop = final ? null : await routeFrom(tx, manager!.reportsTo, r.raisedBy);
        const changes: Change[] = [];
        let transferId: number | null = null;
        let transferTo: string | null = null;
        if (final && r.type === "asset_transfer") {
          // 5b's rules again, under the asset's lock, before anything is written.
          const a = await tx.select().from(asset).where(eq(asset.id, r.assetId!)).for("update").then(first);
          if (!a) throw new Refused("The asset is no longer on record. Reject the request instead.");
          if (a.status === "disposed") throw new Refused("The asset has been disposed of since the request was raised. Reject the request instead.");
          const open = await tx
            .select({ id: assetTransfer.id })
            .from(assetTransfer)
            .where(and(eq(assetTransfer.assetId, a.id), inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES])))
            .then(first);
          if (open) {
            throw new Refused("The asset already has an open transfer in Assets, and it can have only one at a time. Return the request or reject it. Nothing was changed.");
          }
          if (a.departmentId !== r.fromDepartmentId) {
            throw new Refused(
              `The asset has moved to ${await departmentName(tx, a.departmentId)} since the request was raised. Return it for changes or reject it. Nothing was changed.`
            );
          }
          const dest = await tx.select().from(department).where(eq(department.id, r.toDepartmentId!)).then(first);
          if (!dest?.active) throw new Refused("The receiving department is no longer active. Return the request for changes or reject it. Nothing was changed.");
          await claimSubmission(tx, sent);
          const t = await tx
            .insert(assetTransfer)
            .values({
              assetId: a.id,
              fromDepartmentId: a.departmentId,
              toDepartmentId: dest.id,
              reason: r.details,
              status: "approved",
              requestedBy: r.raisedBy,
              requestedAt: r.submittedAt,
              decidedBy: me.id,
              decidedAt: now,
              decisionComment: comment ?? `Approved through request ${r.id}.`,
            })
            .returning({ id: assetTransfer.id })
            .then(one);
          await tx.update(asset).set({ status: "transferred", updatedAt: now }).where(eq(asset.id, a.id));
          const from = await departmentName(tx, a.departmentId);
          await audit(tx, me.id, {
            entity: "asset_transfer",
            entityId: t.id,
            action: "approved",
            summary: `Transfer of ${a.assetTag} ${a.name} to ${dest.name} opened, approved, from approval request ${r.id}`,
            changes: [
              { field: "From", from: null, to: from },
              { field: "To", from: null, to: dest.name },
              { field: "Transfer", from: null, to: "Approved" },
              { field: "Asset status", from: ASSET_STATUS_LABEL[a.status], to: ASSET_STATUS_LABEL.transferred },
            ],
            reason: comment,
          });
          transferId = t.id;
          transferTo = dest.name;
          changes.push({ field: "Asset transfer", from: null, to: `Opened, approved, ready for ${dest.name} to receive` });
        } else {
          await claimSubmission(tx, sent);
        }

        const done = await tx
          .update(approvalRequest)
          .set(
            final
              ? {
                  status: "approved",
                  currentStaffId: null,
                  currentApproverId: null,
                  level: r.level + 1,
                  closedBy: me.id,
                  closedAt: now,
                  closingComment: comment,
                  assetTransferId: transferId,
                  updatedAt: now,
                }
              : { ...routeColumns(stop!), level: r.level + 1, updatedAt: now }
          )
          .where(guard);
        if (done.rowCount !== 1) throw new Refused("This request was decided at the same moment. Nothing was changed; look at it again.");
        await tx.insert(approvalRequestStep).values({
          requestId: r.id,
          action: "approved",
          actedBy: me.id,
          actedAs,
          actorStaffId,
          actedAt: now,
          comment,
          final,
          ...(stop ? stepRoute(stop) : {}),
        });
        if (final) {
          changes.unshift({ field: "Status", from: REQUEST_STATUS_LABEL.pending, to: REQUEST_STATUS_LABEL.approved });
          if (!asAdmin) changes.push({ field: "Within approval limit", from: null, to: `${fmtAmount(r.amount)} of ${fmtAmount(manager!.approvalLimit)}` });
        } else {
          changes.push({ field: "Waits for", from: r.currentStaffId !== null ? manager!.name : "The administrator", to: stopLabel(stop!) });
        }
        await audit(tx, me.id, {
          entity: "approval_request",
          entityId: r.id,
          action: "approved",
          summary: final
            ? `${REQUEST_TYPE_LABEL[r.type]} request approved by ${who} (final decision): ${r.title}`
            : `${REQUEST_TYPE_LABEL[r.type]} request approved by ${who} and passed to ${stop!.kind === "admin" ? "the administrator" : stop!.name}: ${r.title}`,
          changes,
          reason: [comment, stop ? routingNote(stop) : null].filter(Boolean).join(" ") || null,
        });
        return final ? { kind: "final", transfer: transferTo ? { to: transferTo } : null, assetId: transferId ? r.assetId : null } : { kind: "passed", stop: stop! };
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash("The asset already has an open transfer in Assets, and it can have only one at a time. Nothing was changed.", "error");
      redirect(back);
    }
    throw e;
  }

  refreshRequests(requestId, outcome.kind === "final" ? outcome.assetId : null);
  if (outcome.kind === "final") {
    await flash(
      `Request approved. This is the final decision.${outcome.transfer ? ` The asset transfer is open in Assets, approved, for ${outcome.transfer.to} to record as received.` : ""}`
    );
  } else if (outcome.kind === "passed") {
    await flash(`Approved and passed up. ${waitsSentence(outcome.stop)}`);
  } else if (outcome.kind === "rejected") {
    await flash("Request rejected. The raiser sees your comment.");
  } else {
    await flash(`Returned for changes. ${outcome.raiser} sees your comment, edits the request and resubmits it.`);
  }
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * APPROVAL LIMITS
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Set, change or remove a staff member's approval limit (whole rupees; empty
 * removes it: no authority to finalise), with an optional note. The
 * administrator only. Under the staff record's lock (a deciding manager's
 * approval takes the same lock); audited with the old and new limit. Applies
 * to the next approval: a request already passed up stays where it is.
 */
export async function setApprovalLimit(fd: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const staffId = idOf(fd, "staffId");
  const back = withParams(LIMITS, { staff: staffId });
  const note = oneLine(str(fd, "note")) || null;
  const raw = str(fd, "limit");
  const limit = readAmount(raw);
  if (!staffId) {
    await flash("Choose the staff member.", "error");
    redirect(LIMITS);
  }
  if (limit === null) {
    await flash(`Give the limit in whole rupees, from ₹1 to ${fmtAmount(100_000_000)}, or leave it empty to remove it.`, "error");
    redirect(back);
  }
  if (note && note.length > REQUEST_TEXT_MAX) {
    await flash(`Keep the note within ${REQUEST_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const value = limit === "" ? null : limit;
  const sent = submissionOf(fd, "setApprovalLimit", me.id);

  type Outcome = { kind: "saved"; name: string; hasLogin: boolean } | { kind: "unchanged" };
  const outcome = await refusing(back, () =>
    db.transaction(async (tx): Promise<Outcome> => {
      const person = await lockStaff(tx, staffId!);
      if (person.status !== "active") throw new Refused(`${person.name} has left. No approval limit is set. Nothing was changed.`);
      if (person.approvalLimit === value) return { kind: "unchanged" };
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.update(staff).set({ approvalLimit: value, updatedAt: now }).where(eq(staff.id, person.id));
      const show = (n: number | null) => (n === null ? "None (no authority to finalise)" : fmtAmount(n));
      await audit(tx, me.id, {
        entity: "staff",
        entityId: person.id,
        action: "limit_changed",
        summary:
          value === null
            ? `Approval limit removed for ${person.name}`
            : `Approval limit for ${person.name} ${person.approvalLimit === null ? "set" : "changed"} to ${fmtAmount(value)}`,
        changes: [{ field: "Approval limit", from: show(person.approvalLimit), to: show(value) }],
        reason: note,
      });
      return { kind: "saved", name: person.name, hasLogin: person.userId !== null };
    })
  );

  revalidatePath(LIMITS);
  revalidatePath("/staff");
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the approval limit already reads like that.", "info");
    redirect(back);
  }
  await flash(
    `${value === null ? `Approval limit removed for ${outcome.name}.` : `${outcome.name} may now finally approve requests up to ${fmtAmount(value)}.`}${
      outcome.hasLogin ? "" : " They have no login, so requests skip them until one is linked."
    }`
  );
  redirect(LIMITS);
}
