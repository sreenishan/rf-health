import { eq } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import type { Change } from "@/lib/audit";
import {
  REQUEST_STATUS_LABEL,
  REQUEST_TYPE_LABEL,
  fmtAmount,
  limitCovers,
  nextStop,
  routingNote,
  stopLabel,
  transferTitle,
  type ChainPerson,
  type NextStop,
  type RequestStatus,
} from "@/lib/requests";
import type { Db } from "./index";

/**
 * Demo approval requests (hospital feedback step 5e, migration 0028). Runs
 * after the leave seed (departments, staff and their reporting lines,
 * logins, assets). Every name, item and amount is fictional.
 *
 *  - Approval limits, set by the Hospital Administrator: the Nursing
 *    Superintendent (head nurse) ₹10,000, the Chief Pharmacist (pharmacy
 *    head) ₹25,000 and the Administrative Officer ₹50,000.
 *  - Requests, dated from the day of the reset, each routed as the actions
 *    route it (the walk up the reporting line, skipping a manager without a
 *    login; final where a limit covers the amount):
 *      a Purchase pending with its first manager (a staff nurse's, with the
 *        ward sister);
 *      a Purchase passed up a level (the ward sister approved; it waits for
 *        the Nursing Superintendent, whose limit it is above);
 *      an Asset transfer pending (the ward sister's, a suction apparatus
 *        from Nursing to OT, an asset with no open transfer, with the
 *        Nursing Superintendent; no amount, so it will reach the
 *        administrator);
 *      a Purchase approved (a pharmacist's, finally by the Chief Pharmacist
 *        within his limit);
 *      an Other request rejected (a front office executive's, by the front
 *        office supervisor, with her comment);
 *      a Purchase returned for changes (a billing executive's: the accounts
 *        manager has no login, so it went to the Hospital Administrator, who
 *        asked for quotations);
 *      an Other request withdrawn by its raiser before any decision.
 *
 * Written as the actions write them, steps and audit rows included. A login,
 * staff record or asset missing from this database leaves its rows out,
 * never invented.
 */

const DAY = 24 * 60 * 60 * 1000;

const LIMITS: { staff: string; limit: number }[] = [
  { staff: "Sr. Mary Thomas", limit: 10_000 },
  { staff: "Deepak Hegde", limit: 25_000 },
  { staff: "Vikram Patil", limit: 50_000 },
];

type SeedStep = { by: string; action: "approve" | "reject" | "return" | "withdraw"; daysAgo: number; hour: number; comment?: string };

type SeedRequest = {
  /** The raiser's staff record, by name (it must have a login). */
  raiser: string;
  raisedDaysAgo: number;
  hour: number;
} & (
  | { type: "purchase" | "other"; title: string; details: string; amount: number | null }
  | { type: "asset_transfer"; assetTag: string; to: string; details: string }
) & { steps?: SeedStep[] };

const REQUESTS: SeedRequest[] = [
  {
    raiser: "Shalini Gaikwad",
    type: "purchase",
    title: "Two digital BP monitors for the General Ward",
    details: "One of the two ward monitors reads high against the manual sphygmomanometer and the other is shared with the ICU at night. Two upper-arm digital monitors with adult and large cuffs.",
    amount: 6_800,
    raisedDaysAgo: 1,
    hour: 11,
  },
  {
    raiser: "Shalini Gaikwad",
    type: "purchase",
    title: "Pressure-relief air mattresses (2)",
    details: "Two alternating-pressure air mattresses with pumps for the General Ward, for bed-bound patients at risk of pressure sores. Quotation from Surgicare Traders attached to the indent file.",
    amount: 18_500,
    raisedDaysAgo: 3,
    hour: 10,
    steps: [{ by: "Sr. Revathi Pillai", action: "approve", daysAgo: 2, hour: 12, comment: "Needed: two patients on the ward are high risk this week." }],
  },
  {
    raiser: "Sr. Revathi Pillai",
    type: "asset_transfer",
    assetTag: "RFH-EQ-0005",
    to: "OT",
    details: "OT 2's suction unit is away for repair. The General Ward has the wall suction back in service, so this portable unit can go to the OT.",
    raisedDaysAgo: 1,
    hour: 15,
  },
  {
    raiser: "Pooja Bhosale",
    type: "purchase",
    title: "Temperature data loggers for the pharmacy refrigerators (3)",
    details: "Three USB temperature data loggers, one per refrigerator, so the cold chain record is kept overnight and on holidays.",
    amount: 8_400,
    raisedDaysAgo: 6,
    hour: 10,
    steps: [{ by: "Deepak Hegde", action: "approve", daysAgo: 5, hour: 16, comment: "Approved. Order from Coldchain Medical with the refrigerator AMC." }],
  },
  {
    raiser: "Anjali Deshpande",
    type: "other",
    title: "New chairs for the front office waiting area",
    details: "Six of the waiting area chairs are broken or wobbly. Replace them with twelve new steel chairs.",
    amount: 32_000,
    raisedDaysAgo: 8,
    hour: 12,
    steps: [
      {
        by: "Sujatha Kumari",
        action: "reject",
        daysAgo: 7,
        hour: 11,
        comment: "The chairs were replaced in March. Raise a maintenance ticket to have the six broken ones repaired.",
      },
    ],
  },
  {
    raiser: "Farhan Shaikh",
    type: "purchase",
    title: "Thermal receipt printer for billing counter 2",
    details: "Counter 2 prints on the shared laser printer, which holds up the queue in the evening. One thermal receipt printer.",
    amount: 14_500,
    raisedDaysAgo: 4,
    hour: 10,
    steps: [
      {
        by: "Hospital Administrator",
        action: "return",
        daysAgo: 3,
        hour: 14,
        comment: "Please add two vendor quotations and the printer model, and check it works with the billing software.",
      },
    ],
  },
  {
    raiser: "Imran Qureshi",
    type: "other",
    title: "Fee for the inventory management workshop",
    details: "A one-day workshop in Bengaluru on pharmacy inventory control.",
    amount: 3_500,
    raisedDaysAgo: 9,
    hour: 9,
    steps: [{ by: "Imran Qureshi", action: "withdraw", daysAgo: 9, hour: 17, comment: "The workshop is postponed to next quarter." }],
  },
];

export async function seedRequests(db: Db, now: Date): Promise<void> {
  const audit = (row: Omit<typeof s.auditLog.$inferInsert, "patientId">) => db.insert(s.auditLog).values({ ...row, patientId: null });
  const logins = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role, active: s.appUser.active }).from(s.appUser);
  const loginNamed = new Map(logins.map((l) => [l.name, l]));
  const loginById = new Map(logins.map((l) => [l.id, l]));
  const admin = loginNamed.get("Hospital Administrator");
  if (!admin) return;
  const created = new Date(now.getTime() - 30 * DAY);

  // ── Approval limits ─────────────────────────────────────────────────────
  for (const l of LIMITS) {
    const [row] = await db
      .update(s.staff)
      .set({ approvalLimit: l.limit })
      .where(eq(s.staff.name, l.staff))
      .returning({ id: s.staff.id, name: s.staff.name });
    if (!row) continue;
    await audit({
      at: created,
      userId: admin.id,
      entity: "staff",
      entityId: row.id,
      action: "limit_changed",
      summary: `Approval limit for ${row.name} set to ${fmtAmount(l.limit)}`,
      changes: [{ field: "Approval limit", from: "None (no authority to finalise)", to: fmtAmount(l.limit) }],
      reason: "Delegation of purchase approvals (management circular).",
    });
  }

  // ── The reporting line, as the walk reads it ────────────────────────────
  const staffRows = await db.select().from(s.staff);
  const people = new Map<number, ChainPerson>(
    staffRows.map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        designation: p.designation,
        status: p.status,
        reportsTo: p.reportsTo,
        userId: p.userId,
        userActive: p.userId !== null ? (loginById.get(p.userId)?.active ?? null) : null,
        approvalLimit: p.approvalLimit,
      },
    ])
  );
  const staffNamed = new Map(staffRows.map((p) => [p.name, p]));
  const staffOfUser = new Map(staffRows.flatMap((p) => (p.userId !== null ? [[p.userId, p] as const] : [])));
  const depts = await db.select().from(s.department);
  const deptNamed = new Map(depts.map((d) => [d.name, d]));
  const deptById = new Map(depts.map((d) => [d.id, d]));
  const at = (daysAgo: number, hour: number) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d.getTime() > now.getTime() ? new Date(now.getTime() - 60_000) : d;
  };

  for (const q of REQUESTS) {
    const raiser = staffNamed.get(q.raiser);
    if (!raiser || raiser.userId === null || raiser.status !== "active") continue;
    const raiserUserId = raiser.userId;

    // What the request holds.
    let cols: { title: string; details: string; amount: number | null; assetId: number | null; fromDepartmentId: number | null; toDepartmentId: number | null };
    const shown: Change[] = [{ field: "Type", from: null, to: REQUEST_TYPE_LABEL[q.type] }];
    if (q.type === "asset_transfer") {
      const a = (await db.select().from(s.asset).where(eq(s.asset.assetTag, q.assetTag)))[0];
      const to = deptNamed.get(q.to);
      if (!a || !to || a.status === "disposed" || a.departmentId === to.id) continue;
      const open = (await db.select({ id: s.assetTransfer.id, status: s.assetTransfer.status }).from(s.assetTransfer).where(eq(s.assetTransfer.assetId, a.id))).some(
        (t) => t.status === "requested" || t.status === "approved"
      );
      if (open) continue;
      const from = deptById.get(a.departmentId)?.name ?? "Unknown department";
      cols = { title: transferTitle(a, from, to.name), details: q.details, amount: null, assetId: a.id, fromDepartmentId: a.departmentId, toDepartmentId: to.id };
      shown.push({ field: "Asset", from: null, to: `${a.assetTag} ${a.name}` }, { field: "From", from: null, to: from }, { field: "To", from: null, to: to.name });
    } else {
      cols = { title: q.title, details: q.details, amount: q.amount, assetId: null, fromDepartmentId: null, toDepartmentId: null };
      shown.push({ field: "Title", from: null, to: q.title });
      if (q.amount !== null) shown.push({ field: "Amount", from: null, to: fmtAmount(q.amount) });
    }

    // Walk it as the actions would: raised, then each step.
    const raisedAt = at(q.raisedDaysAgo, q.hour);
    let stop: NextStop = nextStop(people, raiser.reportsTo, raiserUserId);
    type StepRow = typeof s.approvalRequestStep.$inferInsert;
    const steps: Omit<StepRow, "requestId">[] = [
      { action: "raised", actedBy: raiserUserId, actedAs: "raiser", actorStaffId: raiser.id, actedAt: raisedAt, routedTo: stop.kind, nextStaffId: stop.kind === "manager" ? stop.staffId : null, nextApproverId: stop.kind === "manager" ? stop.userId : null, routingNote: routingNote(stop) },
    ];
    const audits: Omit<typeof s.auditLog.$inferInsert, "patientId" | "entityId">[] = [
      {
        at: raisedAt,
        userId: raiserUserId,
        entity: "approval_request",
        action: "raised",
        summary: `${REQUEST_TYPE_LABEL[q.type]} request raised by ${raiser.name}: ${cols.title}${cols.amount !== null ? ` (${fmtAmount(cols.amount)})` : ""}`,
        changes: [...shown, { field: "Waits for", from: null, to: stopLabel(stop) }],
        reason: routingNote(stop),
      },
    ];
    let status: RequestStatus = "pending";
    let level = 0;
    let closed: { by: number; at: Date; comment: string | null } | null = null;
    let valid = true;

    for (const st of q.steps ?? []) {
      const by = loginNamed.get(st.by);
      if (!by) {
        valid = false;
        break;
      }
      const when = at(st.daysAgo, st.hour);
      if (st.action === "withdraw") {
        if (by.id !== raiserUserId || status !== "pending" || level !== 0) {
          valid = false;
          break;
        }
        steps.push({ action: "withdrawn", actedBy: by.id, actedAs: "raiser", actorStaffId: raiser.id, actedAt: when, comment: st.comment ?? null });
        audits.push({ at: when, userId: by.id, entity: "approval_request", action: "withdrawn", summary: `${REQUEST_TYPE_LABEL[q.type]} request withdrawn: ${cols.title}`, changes: [{ field: "Status", from: REQUEST_STATUS_LABEL.pending, to: REQUEST_STATUS_LABEL.withdrawn }], reason: st.comment ?? null });
        status = "withdrawn";
        closed = { by: by.id, at: when, comment: st.comment ?? null };
        break;
      }
      // A decision: by the manager it waits for, or the administrator.
      const asAdmin = by.role === "admin";
      if (status !== "pending" || by.id === raiserUserId || (!asAdmin && (stop.kind !== "manager" || stop.userId !== by.id))) {
        valid = false;
        break;
      }
      const manager = !asAdmin && stop.kind === "manager" ? people.get(stop.staffId) : undefined;
      const actedAs = asAdmin ? ("admin" as const) : ("manager" as const);
      const actorStaffId = manager?.id ?? staffOfUser.get(by.id)?.id ?? null;
      const who = asAdmin ? "the administrator" : (manager?.name ?? by.name);
      if (st.action === "approve") {
        const final = asAdmin || limitCovers(manager?.approvalLimit ?? null, cols.amount);
        if (final && q.type === "asset_transfer") {
          // The seed's demo transfers stay as Assets seeded them: no asset transfer request is approved here.
          valid = false;
          break;
        }
        const next = final ? null : nextStop(people, manager!.reportsTo, raiserUserId);
        steps.push({
          action: "approved",
          actedBy: by.id,
          actedAs,
          actorStaffId,
          actedAt: when,
          comment: st.comment ?? null,
          final,
          routedTo: next?.kind ?? null,
          nextStaffId: next?.kind === "manager" ? next.staffId : null,
          nextApproverId: next?.kind === "manager" ? next.userId : null,
          routingNote: next ? routingNote(next) : null,
        });
        audits.push({
          at: when,
          userId: by.id,
          entity: "approval_request",
          action: "approved",
          summary: final
            ? `${REQUEST_TYPE_LABEL[q.type]} request approved by ${who} (final decision): ${cols.title}`
            : `${REQUEST_TYPE_LABEL[q.type]} request approved by ${who} and passed to ${next!.kind === "admin" ? "the administrator" : next!.name}: ${cols.title}`,
          changes: final
            ? [
                { field: "Status", from: REQUEST_STATUS_LABEL.pending, to: REQUEST_STATUS_LABEL.approved },
                ...(!asAdmin ? [{ field: "Within approval limit", from: null, to: `${fmtAmount(cols.amount)} of ${fmtAmount(manager?.approvalLimit ?? null)}` }] : []),
              ]
            : [{ field: "Waits for", from: manager?.name ?? null, to: stopLabel(next!) }],
          reason: [st.comment, next ? routingNote(next) : null].filter(Boolean).join(" ") || null,
        });
        level += 1;
        if (final) {
          status = "approved";
          closed = { by: by.id, at: when, comment: st.comment ?? null };
        } else {
          stop = next!;
        }
        continue;
      }
      const reject = st.action === "reject";
      steps.push({ action: reject ? "rejected" : "returned", actedBy: by.id, actedAs, actorStaffId, actedAt: when, comment: st.comment ?? null });
      audits.push({
        at: when,
        userId: by.id,
        entity: "approval_request",
        action: reject ? "rejected" : "returned",
        summary: `${REQUEST_TYPE_LABEL[q.type]} request ${reject ? "rejected (final decision)" : "returned for changes"} by ${who}: ${cols.title}`,
        changes: [{ field: "Status", from: REQUEST_STATUS_LABEL.pending, to: REQUEST_STATUS_LABEL[reject ? "rejected" : "returned"] }],
        reason: st.comment ?? null,
      });
      status = reject ? "rejected" : "returned";
      if (reject) closed = { by: by.id, at: when, comment: st.comment ?? null };
      else level = 0;
      break;
    }
    if (!valid) continue;

    const pendingWith = status === "pending" && stop.kind === "manager" ? { currentStaffId: stop.staffId, currentApproverId: stop.userId } : { currentStaffId: null, currentApproverId: null };
    const lastAt = steps[steps.length - 1].actedAt;
    const [row] = await db
      .insert(s.approvalRequest)
      .values({
        type: q.type,
        ...cols,
        raisedByStaffId: raiser.id,
        raisedBy: raiserUserId,
        raisedAt,
        submittedAt: raisedAt,
        status,
        ...pendingWith,
        level: status === "returned" || status === "withdrawn" ? 0 : level,
        closedBy: closed?.by ?? null,
        closedAt: closed?.at ?? null,
        closingComment: closed?.comment ?? null,
        updatedAt: lastAt,
      })
      .returning({ id: s.approvalRequest.id });
    if (!row) continue;
    for (const st of steps) await db.insert(s.approvalRequestStep).values({ ...st, requestId: row.id });
    for (const a of audits) await audit({ ...a, entityId: row.id });
  }
}
