import { and, eq, isNull } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import type { Change } from "@/lib/audit";
import { nextStop, routingNote, stopLabel, type ChainPerson, type NextStop } from "@/lib/requests";
import {
  DEPT_KIND_SHORT,
  DEPT_STATUS_LABEL,
  URGENCY_LABEL,
  afterCheck,
  afterDecision,
  afterSubmit,
  approvalIsFinal,
  fmtRupees,
  type DeptRequestKind,
  type DeptRequestStatus,
  type DeptStepRole,
  type DeptUrgency,
} from "@/lib/department-requests";
import type { Db } from "./index";

/**
 * Demo department requests (owner decisions, 29 Nov 2026; migration 0033).
 * Runs after the staff, assets and approval request seeds (departments,
 * staff and their reporting lines, logins, assets, approval limits). Every
 * name, item and amount is fictional.
 *
 *  - Heads of Department, named by the Hospital Administrator, each the
 *    department's senior staff record (with a login where the department
 *    has one): Nursing, Sr. Mary Thomas, with Sr. Revathi Pillai as Deputy;
 *    Pharmacy, Deepak Hegde; Administration, Vikram Patil; OT, Sr. Beena
 *    Mathew; Housekeeping, Savitri Devi; Accounts, Venkatesh Iyengar (the
 *    last three have no login here; the departments seed, which runs next,
 *    links one to each, 30 Nov 2026).
 *    A department whose Head is already named keeps it.
 *  - The approval limits are the approval request seed's (the Nursing
 *    Superintendent ₹10,000, the Chief Pharmacist ₹25,000, the Administrative
 *    Officer ₹50,000); none is changed here.
 *  - Department Requests granted to the accountant's billing login (Manoj
 *    Iyer), to read every request.
 *  - Requests, each routed as the actions route it (the maintenance check
 *    first for a replacement; then up the raiser's line with the limits):
 *      a replacement waiting for the maintenance check (Nursing's infusion
 *        pump, raised by the Deputy);
 *      a replacement the maintenance team confirmed, pending with the
 *        Nursing Superintendent (Nursing's suction apparatus, within her
 *        limit);
 *      a new item approved (Pharmacy's, by the Hospital Administrator);
 *      a new item returned for changes (Administration's, asking for
 *        quotations);
 *      a new item rejected (Nursing's, by the Nursing Superintendent).
 *    The maintenance check is by a login holding Maintenance when the
 *    maintenance seed has granted one, otherwise by the Hospital
 *    Administrator (always on the maintenance team).
 *
 * Written as the actions write them, steps and audit rows included. A login,
 * staff record, department or asset missing from this database leaves its
 * rows out, never invented.
 */

const DAY = 24 * 60 * 60 * 1000;

const HEADS: { dept: string; head: string; deputy?: string }[] = [
  { dept: "Nursing", head: "Sr. Mary Thomas", deputy: "Sr. Revathi Pillai" },
  { dept: "Pharmacy", head: "Deepak Hegde" },
  { dept: "Administration", head: "Vikram Patil" },
  { dept: "OT", head: "Sr. Beena Mathew" },
  { dept: "Housekeeping", head: "Savitri Devi" },
  { dept: "Accounts", head: "Venkatesh Iyengar" },
];

/** The login granted Department Requests: non-clinical, reads every request. */
const MODULE_LOGIN = "Manoj Iyer";

/** A step after raising: by a login's name, or "maintenance" for the maintenance team's login. */
type SeedStep = { by: string; action: "replace_confirmed" | "approve" | "reject" | "return"; daysAgo: number; hour: number; comment?: string };

type SeedRequest = {
  dept: string;
  /** The raiser's staff record, by name (the department's Head or Deputy, with a login). */
  raiser: string;
  kind: DeptRequestKind;
  assetTag?: string;
  itemName: string;
  quantity: number;
  amount: number;
  justification: string;
  urgency: DeptUrgency;
  raisedDaysAgo: number;
  hour: number;
  steps?: SeedStep[];
};

const REQUESTS: SeedRequest[] = [
  {
    dept: "Nursing",
    raiser: "Sr. Revathi Pillai",
    kind: "replacement",
    assetTag: "RFH-EQ-0004",
    itemName: "Volumetric infusion pump with drug library",
    quantity: 1,
    amount: 72_000,
    justification: "The General Ward pump keeps alarming for occlusion with no occlusion and has been sent for service twice this year. The ward needs a reliable pump for heparin and insulin infusions.",
    urgency: "urgent",
    raisedDaysAgo: 1,
    hour: 10,
  },
  {
    dept: "Nursing",
    raiser: "Sr. Revathi Pillai",
    kind: "replacement",
    assetTag: "RFH-EQ-0005",
    itemName: "Portable suction unit, 40 litres per minute",
    quantity: 1,
    amount: 9_800,
    justification: "The suction apparatus motor overheats after ten minutes and the vacuum gauge is cracked. It is over six years old and out of warranty.",
    urgency: "routine",
    raisedDaysAgo: 3,
    hour: 11,
    steps: [
      {
        by: "maintenance",
        action: "replace_confirmed",
        daysAgo: 2,
        hour: 15,
        comment: "Motor windings are burnt and the spare is no longer made. Not worth repairing.",
      },
    ],
  },
  {
    dept: "Pharmacy",
    raiser: "Deepak Hegde",
    kind: "new_item",
    itemName: "Medicine trolley with lockable drawers",
    quantity: 2,
    amount: 36_000,
    justification: "Two lockable trolleys for the ward medicine rounds, so medicines are not carried in open trays between the pharmacy and the wards.",
    urgency: "routine",
    raisedDaysAgo: 7,
    hour: 10,
    steps: [{ by: "Hospital Administrator", action: "approve", daysAgo: 5, hour: 12, comment: "Approved. Order through the usual vendor." }],
  },
  {
    dept: "Administration",
    raiser: "Vikram Patil",
    kind: "new_item",
    itemName: "Queue token display for the OPD waiting area",
    quantity: 1,
    amount: 45_000,
    justification: "A token display and printer for the OPD waiting area, so patients see their turn and the front desk is not asked every few minutes.",
    urgency: "routine",
    raisedDaysAgo: 5,
    hour: 9,
    steps: [
      {
        by: "Hospital Administrator",
        action: "return",
        daysAgo: 4,
        hour: 16,
        comment: "Please attach two quotations and say whether it works with the appointment list.",
      },
    ],
  },
  {
    dept: "Nursing",
    raiser: "Sr. Revathi Pillai",
    kind: "new_item",
    itemName: "Refrigerator for the nurses' rest room",
    quantity: 1,
    amount: 14_000,
    justification: "A small refrigerator for the night staff's food in the nurses' rest room on the first floor.",
    urgency: "routine",
    raisedDaysAgo: 9,
    hour: 14,
    steps: [
      {
        by: "Sr. Mary Thomas",
        action: "reject",
        daysAgo: 8,
        hour: 11,
        comment: "Not patient equipment. Raise it with Administration as a staff amenity.",
      },
    ],
  },
];

export async function seedDepartmentRequests(db: Db, now: Date): Promise<void> {
  const audit = (row: Omit<typeof s.auditLog.$inferInsert, "patientId">) => db.insert(s.auditLog).values({ ...row, patientId: null });
  const logins = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role, active: s.appUser.active }).from(s.appUser);
  const loginNamed = new Map(logins.map((l) => [l.name, l]));
  const loginById = new Map(logins.map((l) => [l.id, l]));
  const admin = loginNamed.get("Hospital Administrator");
  if (!admin) return;
  const named = new Date(now.getTime() - 20 * DAY);

  const depts = await db.select().from(s.department);
  const deptNamed = new Map(depts.map((d) => [d.name, d]));
  let staffRows = await db.select().from(s.staff);
  const staffNamed = () => new Map(staffRows.map((p) => [p.name, p]));

  // ── Heads of Department (a department whose Head is named already keeps it) ──
  for (const h of HEADS) {
    const dept = deptNamed.get(h.dept);
    const byName = staffNamed();
    const head = byName.get(h.head);
    const deputy = h.deputy ? byName.get(h.deputy) : undefined;
    if (!dept || !head || head.status !== "active" || dept.headStaffId !== null) continue;
    const deputyId = deputy && deputy.status === "active" && deputy.id !== head.id ? deputy.id : null;
    const [row] = await db
      .update(s.department)
      .set({ headStaffId: head.id, deputyStaffId: deputyId })
      .where(and(eq(s.department.id, dept.id), isNull(s.department.headStaffId)))
      .returning({ id: s.department.id });
    if (!row) continue;
    dept.headStaffId = head.id;
    dept.deputyStaffId = deputyId;
    const changes: Change[] = [{ field: "Head of Department", from: null, to: head.name }];
    if (deputyId) changes.push({ field: "Deputy", from: null, to: deputy!.name });
    await audit({ at: named, userId: admin.id, entity: "department", entityId: dept.id, action: "updated", summary: `Head of Department named for ${dept.name}: ${head.name}`, changes, reason: null });
  }

  // ── Department Requests to one non-clinical login (unless it holds it already) ──
  const grantee = loginNamed.get(MODULE_LOGIN);
  if (grantee && grantee.role !== "admin") {
    const held = await db
      .select({ id: s.moduleAccessGrant.id })
      .from(s.moduleAccessGrant)
      .where(and(eq(s.moduleAccessGrant.userId, grantee.id), eq(s.moduleAccessGrant.module, "department_requests"), isNull(s.moduleAccessGrant.revokedAt)));
    if (held.length === 0) {
      const [g] = await db
        .insert(s.moduleAccessGrant)
        .values({ userId: grantee.id, module: "department_requests", granteeRole: grantee.role, grantedBy: admin.id, grantedAt: named })
        .returning({ id: s.moduleAccessGrant.id });
      if (g) {
        await audit({
          at: named,
          userId: admin.id,
          entity: "module_access",
          entityId: g.id,
          action: "granted",
          summary: `Department Requests granted to ${grantee.name}`,
          changes: [{ field: "Department Requests", from: null, to: "Granted" }],
          reason: null,
        });
      }
    }
  }

  // ── The maintenance team's login: one holding Maintenance, or the administrator ──
  const maintenanceGrant = (
    await db
      .select({ userId: s.moduleAccessGrant.userId })
      .from(s.moduleAccessGrant)
      .where(and(eq(s.moduleAccessGrant.module, "maintenance"), isNull(s.moduleAccessGrant.revokedAt)))
  ).find((g) => loginById.get(g.userId)?.active);
  const maintenanceLogin = maintenanceGrant ? loginById.get(maintenanceGrant.userId)! : admin;

  // ── The reporting line, as the walk reads it ────────────────────────────
  staffRows = await db.select().from(s.staff);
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
  const byName = staffNamed();
  const staffOfUser = new Map(staffRows.flatMap((p) => (p.userId !== null ? [[p.userId, p] as const] : [])));
  const at = (daysAgo: number, hour: number) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d.getTime() > now.getTime() ? new Date(now.getTime() - 60_000) : d;
  };

  for (const q of REQUESTS) {
    const dept = deptNamed.get(q.dept);
    const raiser = byName.get(q.raiser);
    if (!dept || !raiser || raiser.userId === null || raiser.status !== "active") continue;
    // Only the department's Head or Deputy raises (as raiseDepartmentRequest checks).
    if (dept.headStaffId !== raiser.id && dept.deputyStaffId !== raiser.id) continue;
    const raiserUserId = raiser.userId;

    let assetRow: typeof s.asset.$inferSelect | undefined;
    if (q.kind === "replacement") {
      assetRow = (await db.select().from(s.asset).where(eq(s.asset.assetTag, q.assetTag!)))[0];
      if (!assetRow || assetRow.departmentId !== dept.id || assetRow.status === "disposed") continue;
    }

    // Walk it as the actions would: raised, then each step.
    const raisedAt = at(q.raisedDaysAgo, q.hour);
    let stop: NextStop = nextStop(people, raiser.reportsTo, raiserUserId);
    let state = afterSubmit(q.kind, stop);
    const steps: { action: s.DepartmentRequestStep["action"]; role: DeptStepRole; comment: string | null; byUser: number; at: Date }[] = [
      { action: "raised", role: "raiser", comment: null, byUser: raiserUserId, at: raisedAt },
    ];
    const shown: Change[] = [
      { field: "Kind", from: null, to: DEPT_KIND_SHORT[q.kind] },
      { field: "Department", from: null, to: dept.name },
      ...(assetRow ? [{ field: "Asset", from: null, to: `${assetRow.assetTag} ${assetRow.name}` }] : []),
      { field: "Item", from: null, to: q.itemName },
      { field: "Quantity", from: null, to: String(q.quantity) },
      { field: "Estimated amount", from: null, to: fmtRupees(q.amount) },
      { field: "Urgency", from: null, to: URGENCY_LABEL[q.urgency] },
    ];
    const role = dept.headStaffId === raiser.id ? "Head" : "Deputy";
    const audits: Omit<typeof s.auditLog.$inferInsert, "patientId" | "entityId">[] = [
      {
        at: raisedAt,
        userId: raiserUserId,
        entity: "department_request",
        action: "raised",
        summary: `${DEPT_KIND_SHORT[q.kind]} request raised for ${dept.name} by ${raiser.name} (${role}): ${q.itemName} (${fmtRupees(q.amount)})`,
        changes: [...shown, { field: "Waits for", from: null, to: state.status === "maintenance_check" ? "The maintenance team" : stopLabel(stop) }],
        reason: state.status === "pending" ? routingNote(stop) : null,
      },
    ];
    let valid = true;
    let decidedAt: Date | null = null;

    for (const st of q.steps ?? []) {
      const by = st.by === "maintenance" ? maintenanceLogin : loginNamed.get(st.by);
      if (!by || by.id === raiserUserId) {
        valid = false;
        break;
      }
      const when = at(st.daysAgo, st.hour);
      const asAdmin = by.role === "admin";
      if (st.action === "replace_confirmed") {
        if (state.status !== "maintenance_check") {
          valid = false;
          break;
        }
        state = afterCheck("replace_confirmed", stop);
        steps.push({ action: "replace_confirmed", role: asAdmin ? "admin" : "maintenance", comment: st.comment ?? null, byUser: by.id, at: when });
        audits.push({
          at: when,
          userId: by.id,
          entity: "department_request",
          action: "replace_confirmed",
          summary: `Replacement confirmed by the maintenance team (cannot be repaired) for ${dept.name}: ${q.itemName}`,
          changes: [
            { field: "Status", from: DEPT_STATUS_LABEL.maintenance_check, to: DEPT_STATUS_LABEL.pending },
            { field: "Waits for", from: "The maintenance team", to: stopLabel(stop) },
          ],
          reason: [st.comment, routingNote(stop)].filter(Boolean).join(" ") || null,
        });
        continue;
      }
      // A decision: by the approver it waits on, or the administrator.
      if (state.status !== "pending" || (!asAdmin && state.currentApprover !== by.id)) {
        valid = false;
        break;
      }
      const approver = asAdmin ? undefined : staffOfUser.get(by.id);
      const who = asAdmin ? "the administrator" : (approver?.name ?? by.name);
      const stepRole: DeptStepRole = asAdmin ? "admin" : "manager";
      if (st.action === "approve") {
        const final = approvalIsFinal(asAdmin, approver?.approvalLimit ?? null, q.amount);
        const next = final ? null : nextStop(people, approver?.reportsTo ?? null, raiserUserId);
        const waitedOn = state.currentApprover === null ? "The administrator" : (approver?.name ?? by.name);
        state = afterDecision("approve", { asAdmin, approverLimit: approver?.approvalLimit ?? null, amount: q.amount, next });
        steps.push({ action: "approved", role: stepRole, comment: st.comment ?? null, byUser: by.id, at: when });
        audits.push({
          at: when,
          userId: by.id,
          entity: "department_request",
          action: "approved",
          summary: final
            ? `${DEPT_KIND_SHORT[q.kind]} request for ${dept.name} approved by ${who} (final decision): ${q.itemName}`
            : `${DEPT_KIND_SHORT[q.kind]} request for ${dept.name} approved by ${who} and passed to ${next!.kind === "admin" ? "the administrator" : next!.name}: ${q.itemName}`,
          changes: final
            ? [
                { field: "Status", from: DEPT_STATUS_LABEL.pending, to: DEPT_STATUS_LABEL.approved },
                ...(!asAdmin ? [{ field: "Within approval limit", from: null, to: `${fmtRupees(q.amount)} of ${fmtRupees(approver?.approvalLimit ?? null)}` }] : []),
              ]
            : [{ field: "Waits for", from: waitedOn, to: stopLabel(next!) }],
          reason: [st.comment, next ? routingNote(next) : null].filter(Boolean).join(" ") || null,
        });
        if (next) stop = next;
        if (state.decided) {
          decidedAt = when;
          break;
        }
        continue;
      }
      const reject = st.action === "reject";
      state = afterDecision(reject ? "reject" : "return", { asAdmin, approverLimit: null, amount: q.amount, next: null });
      steps.push({ action: reject ? "rejected" : "returned", role: stepRole, comment: st.comment ?? null, byUser: by.id, at: when });
      audits.push({
        at: when,
        userId: by.id,
        entity: "department_request",
        action: reject ? "rejected" : "returned",
        summary: `${DEPT_KIND_SHORT[q.kind]} request for ${dept.name} ${reject ? "rejected (final decision)" : "returned for changes"} by ${who}: ${q.itemName}`,
        changes: [{ field: "Status", from: DEPT_STATUS_LABEL.pending, to: DEPT_STATUS_LABEL[state.status] }],
        reason: st.comment ?? null,
      });
      if (reject) decidedAt = when;
      break;
    }
    if (!valid) continue;

    const status: DeptRequestStatus = state.status;
    const lastAt = steps[steps.length - 1].at;
    const [row] = await db
      .insert(s.departmentRequest)
      .values({
        departmentId: dept.id,
        kind: q.kind,
        assetId: assetRow?.id ?? null,
        itemName: q.itemName,
        quantity: q.quantity,
        estimatedAmount: q.amount,
        justification: q.justification,
        urgency: q.urgency,
        status,
        currentApprover: state.currentApprover,
        raisedBy: raiserUserId,
        raisedAt,
        updatedAt: lastAt,
        decidedAt,
      })
      .returning({ id: s.departmentRequest.id });
    if (!row) continue;
    for (const st of steps) await db.insert(s.departmentRequestStep).values({ ...st, requestId: row.id });
    for (const a of audits) await audit({ ...a, entityId: row.id });
  }
}
