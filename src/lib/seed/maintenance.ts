import { eq, inArray } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { addDays, isoDate } from "@/lib/scheduling";
import { ASSET_CONDITION_LABEL } from "@/lib/assets";
import { PLAN_KIND_LABEL, plannedProblem } from "@/lib/maintenance";
import type { Db } from "./index";

/**
 * Demo maintenance (owner decisions, 29 Nov 2026; migration 0033). Runs after
 * the assets seed (it works on the seeded assets and logins). Every name is
 * fictional; dates are set from the day of the reset.
 *
 *  - The Maintenance module granted to Harish Kamath (a front desk login,
 *    not his role's first, so the first front desk login's menu is as
 *    before): he is the demo maintenance team with the administrator.
 *  - Seven plans: preventive maintenance on an ICU monitor (due in 4 days),
 *    the anaesthesia workstation (overdue by 6 days), the ambulance (due
 *    today) and the laundry's washing machine (in 12 days); calibration of the defibrillator
 *    (done 5 days ago, so next due in 175 days), the autoclave (in 40 days)
 *    and the pharmacy refrigerator (overdue, with its job raised).
 *  - Eight tickets: an urgent open breakdown on an ICU monitor (not yet
 *    assigned); the infusion pump the assets seed marks Needs repair (open);
 *    the autoclave the assets seed marks Under repair (on hold for the
 *    vendor's part); a billing desktop in progress; the front office printer
 *    and the pharmacy refrigerator resolved with their cost and vendor; the
 *    defibrillator's calibration resolved at no cost under AMC; a suction
 *    apparatus reported in error and cancelled (the administrator then
 *    records it Good on the asset page, as cancelling leaves the condition
 *    alone); and the refrigerator's
 *    calibration job raised from its plan.
 *
 * Written as the actions write them: every step a maintenance_event row, and
 * every change of an asset's condition an asset_condition_change row with its
 * audit_log row. A login or asset missing from this database leaves its rows
 * out, never invented.
 */

type Condition = (typeof s.ASSET_CONDITIONS)[number];
type Step = { action: (typeof s.MAINTENANCE_EVENT_ACTIONS)[number]; daysAgo: number; hour: number; by: string; note?: string; to?: Condition };

type SeedTicket = {
  tag: string;
  kind: (typeof s.MAINTENANCE_TICKET_KINDS)[number];
  priority: (typeof s.MAINTENANCE_PRIORITIES)[number];
  problem?: string;
  status: (typeof s.MAINTENANCE_TICKET_STATUSES)[number];
  assignedTo?: string;
  resolution?: string;
  cost?: number;
  vendor?: string;
  /** Each step in order; `to` moves the asset's condition at that step. */
  steps: Step[];
  /** A condition recorded afterwards on the asset page (the Assets module), not by a ticket step. */
  correction?: { daysAgo: number; hour: number; by: string; to: Condition; note: string };
};

const DAY = 24 * 60 * 60 * 1000;
const MAINTENANCE_LOGIN = "Harish Kamath";

const PLANS: { tag: string; kind: (typeof s.MAINTENANCE_PLAN_KINDS)[number]; every: number; dueIn: number; vendor?: string; notes?: string }[] = [
  { tag: "RFH-EQ-0001", kind: "preventive", every: 90, dueIn: 4, vendor: "Medisys Biomedical, Bengaluru", notes: "Electrical safety test, NIBP and SpO2 check, battery health." },
  { tag: "RFH-EQ-0007", kind: "preventive", every: 90, dueIn: -6, vendor: "Medisys Biomedical, Bengaluru", notes: "Leak test, O2 sensor, vaporiser check, under AMC." },
  { tag: "RFH-VH-0001", kind: "preventive", every: 30, dueIn: 0, vendor: "Mysuru Auto Body Builders", notes: "Oil, brakes, oxygen cylinder mounts and the siren." },
  { tag: "RFH-OT-0002", kind: "preventive", every: 60, dueIn: 12, vendor: "CleanTech Equipments, Bengaluru" },
  { tag: "RFH-EQ-0003", kind: "calibration", every: 180, dueIn: 175, vendor: "Cardiac Care Systems, Pune", notes: "Energy output test at 50, 150 and 200 J." },
  { tag: "RFH-EQ-0010", kind: "calibration", every: 180, dueIn: 40, vendor: "Sterilux Engineering, Coimbatore", notes: "Temperature and pressure validation with a Bowie-Dick test." },
  { tag: "RFH-EQ-0012", kind: "calibration", every: 365, dueIn: -2, vendor: "Coldchain Medical, Chennai", notes: "Thermometer and data logger calibration certificate." },
];

const TICKETS: SeedTicket[] = [
  {
    tag: "RFH-EQ-0002",
    kind: "breakdown",
    priority: "urgent",
    problem: "SpO2 reading drops out every few minutes on ICU bed 2, with a good probe on the finger. The ECG trace is fine.",
    status: "open",
    steps: [{ action: "reported", daysAgo: 0, hour: 8, by: "Sr. Mary Thomas", to: "needs_repair" }],
  },
  {
    tag: "RFH-EQ-0004",
    kind: "breakdown",
    priority: "normal",
    problem: "Occlusion alarm sounds with the line clear. Biomedical engineer informed.",
    status: "open",
    // The assets seed already marked it Needs repair at this moment.
    steps: [{ action: "reported", daysAgo: 3, hour: 10, by: "Sr. Grace D'Souza" }],
  },
  {
    tag: "RFH-EQ-0010",
    kind: "breakdown",
    priority: "urgent",
    problem: "Door gasket leaking steam during the cycle; the cycle aborts at the drying stage.",
    status: "on_hold",
    assignedTo: MAINTENANCE_LOGIN,
    // The assets seed already marked it Under repair when work started.
    steps: [
      { action: "reported", daysAgo: 11, hour: 9, by: "Hospital Administrator" },
      { action: "assigned", daysAgo: 11, hour: 11, by: "Hospital Administrator", note: `To ${MAINTENANCE_LOGIN}.` },
      { action: "started", daysAgo: 10, hour: 10, by: MAINTENANCE_LOGIN, note: "Vendor's engineer called in. Gasket replaced; controller board found faulty." },
      { action: "on_hold", daysAgo: 9, hour: 15, by: MAINTENANCE_LOGIN, note: "The vendor has taken the controller board for repair. Expected back within a week. OT uses the vertical autoclave meanwhile." },
    ],
  },
  {
    tag: "RFH-IT-0007",
    kind: "breakdown",
    priority: "normal",
    problem: "Desktop at the billing counter restarts on its own two or three times a day.",
    status: "in_progress",
    assignedTo: MAINTENANCE_LOGIN,
    steps: [
      { action: "reported", daysAgo: 2, hour: 12, by: "Ravi Teja", to: "needs_repair" },
      { action: "assigned", daysAgo: 2, hour: 14, by: "Hospital Administrator", note: `To ${MAINTENANCE_LOGIN}.` },
      { action: "started", daysAgo: 1, hour: 10, by: MAINTENANCE_LOGIN, note: "Power supply suspected. Spare laptop given to the counter meanwhile.", to: "under_repair" },
    ],
  },
  {
    tag: "RFH-IT-0004",
    kind: "breakdown",
    priority: "low",
    problem: "Laser printer leaves a grey streak down every page.",
    status: "resolved",
    assignedTo: MAINTENANCE_LOGIN,
    resolution: "Drum unit replaced and the fuser cleaned. Test pages clean.",
    cost: 1850,
    vendor: "Deccan Computers, Mysuru",
    steps: [
      { action: "reported", daysAgo: 20, hour: 11, by: "Sujatha Kumari", to: "needs_repair" },
      { action: "started", daysAgo: 19, hour: 10, by: MAINTENANCE_LOGIN, to: "under_repair" },
      { action: "resolved", daysAgo: 18, hour: 16, by: MAINTENANCE_LOGIN, to: "good" },
    ],
  },
  {
    tag: "RFH-EQ-0012",
    kind: "breakdown",
    priority: "urgent",
    problem: "Temperature reads 11 degrees in the morning log; the compressor runs without stopping.",
    status: "resolved",
    assignedTo: MAINTENANCE_LOGIN,
    resolution: "Condenser fan motor replaced and the gas pressure checked. Holding 4 degrees for 24 hours; vaccines were moved to the ward refrigerator meanwhile.",
    cost: 4200,
    vendor: "Coldchain Medical, Chennai",
    steps: [
      { action: "reported", daysAgo: 4, hour: 9, by: "Deepak Hegde", to: "needs_repair" },
      { action: "started", daysAgo: 4, hour: 11, by: MAINTENANCE_LOGIN, to: "under_repair" },
      { action: "resolved", daysAgo: 2, hour: 15, by: MAINTENANCE_LOGIN, to: "good" },
    ],
  },
  {
    tag: "RFH-EQ-0005",
    kind: "breakdown",
    priority: "normal",
    problem: "Suction not building pressure.",
    status: "cancelled",
    steps: [
      { action: "reported", daysAgo: 6, hour: 13, by: "Shalini Gaikwad", to: "needs_repair" },
      { action: "cancelled", daysAgo: 6, hour: 15, by: MAINTENANCE_LOGIN, note: "Reported in error: the canister lid was not seated. Checked with the ward; it works." },
    ],
    correction: { daysAgo: 6, hour: 16, by: "Hospital Administrator", to: "good", note: "Checked after the cancelled ticket: working." },
  },
];

export async function seedMaintenance(db: Db, now: Date): Promise<void> {
  const users = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role }).from(s.appUser);
  const user = new Map(users.map((u) => [u.name, u]));
  const admin = user.get("Hospital Administrator");
  if (!admin) return;
  const assets = await db
    .select({ id: s.asset.id, tag: s.asset.assetTag, name: s.asset.name, condition: s.asset.condition, status: s.asset.status })
    .from(s.asset)
    .where(inArray(s.asset.assetTag, [...new Set([...PLANS.map((p) => p.tag), ...TICKETS.map((t) => t.tag)])]));
  const byTag = new Map(assets.map((a) => [a.tag, { ...a }]));
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const dateIn = (days: number) => isoDate(addDays(now, days));

  // ── The Maintenance module, to the demo maintenance login ─────────────────
  const tech = user.get(MAINTENANCE_LOGIN);
  if (tech && tech.role !== "admin") {
    await db.insert(s.moduleAccessGrant).values({ userId: tech.id, module: "maintenance", granteeRole: tech.role, grantedBy: admin.id, grantedAt: at(30, 9) });
  }
  const idOf = (name: string) => user.get(name)?.id ?? (name === MAINTENANCE_LOGIN ? admin.id : undefined);

  // ── Plans, each with its "created" audit row ──────────────────────────────
  const planId = new Map<string, number>();
  for (const p of PLANS) {
    const a = byTag.get(p.tag);
    if (!a || a.status === "disposed") continue;
    const created = at(40, 12);
    const [row] = await db
      .insert(s.maintenancePlan)
      .values({ assetId: a.id, kind: p.kind, intervalDays: p.every, nextDue: dateIn(p.dueIn), vendor: p.vendor ?? null, notes: p.notes ?? null, active: true, createdBy: admin.id, createdAt: created, updatedAt: created })
      .returning({ id: s.maintenancePlan.id });
    planId.set(`${p.tag}:${p.kind}`, row.id);
    await db.insert(s.auditLog).values({
      at: created,
      userId: admin.id,
      entity: "maintenance_plan",
      entityId: row.id,
      patientId: null,
      action: "created",
      summary: `${PLAN_KIND_LABEL[p.kind]} plan added for ${a.tag} ${a.name}`,
      changes: [
        { field: "Equipment", from: null, to: `${a.tag} ${a.name}` },
        { field: "Kind", from: null, to: PLAN_KIND_LABEL[p.kind] },
        { field: "Every (days)", from: null, to: String(p.every) },
      ],
      reason: null,
    });
  }

  // The defibrillator's calibration, done 5 days ago at no cost (under AMC); its plan's next due date moved on from then.
  const tickets: SeedTicket[] = [
    ...TICKETS,
    {
      tag: "RFH-EQ-0003",
      kind: "calibration",
      priority: "normal",
      status: "resolved",
      assignedTo: MAINTENANCE_LOGIN,
      resolution: "Energy output within 5 percent at 50, 150 and 200 J. Calibration certificate filed.",
      cost: 0,
      vendor: "Cardiac Care Systems, Pune",
      steps: [
        { action: "reported", daysAgo: 8, hour: 9, by: MAINTENANCE_LOGIN, note: "Raised from the plan." },
        { action: "started", daysAgo: 5, hour: 10, by: MAINTENANCE_LOGIN },
        { action: "resolved", daysAgo: 5, hour: 12, by: MAINTENANCE_LOGIN },
      ],
    },
    // The refrigerator's calibration, overdue, raised from its plan yesterday.
    {
      tag: "RFH-EQ-0012",
      kind: "calibration",
      priority: "normal",
      status: "open",
      steps: [{ action: "reported", daysAgo: 1, hour: 9, by: MAINTENANCE_LOGIN, note: "Raised from the plan." }],
    },
  ];

  // ── Tickets, their steps, and the asset's condition kept in step ──────────
  for (const t of tickets) {
    const a = byTag.get(t.tag);
    if (!a) continue;
    const plan = t.kind === "breakdown" ? null : (planId.get(`${t.tag}:${t.kind}`) ?? null);
    if (t.kind !== "breakdown" && !plan) continue;
    const steps = t.steps.filter((st) => idOf(st.by) !== undefined);
    const first = steps[0];
    if (!first) continue;
    const last = steps[steps.length - 1];
    const resolved = t.status === "resolved" ? last : undefined;
    const p = PLANS.find((x) => x.tag === t.tag && x.kind === t.kind);
    const problem = t.problem ?? (p ? plannedProblem({ kind: p.kind as (typeof s.MAINTENANCE_PLAN_KINDS)[number], nextDue: dateIn(t.status === "resolved" ? -first.daysAgo : p.dueIn), intervalDays: p.every }) : "Planned job.");
    const [row] = await db
      .insert(s.maintenanceTicket)
      .values({
        assetId: a.id,
        planId: plan,
        kind: t.kind,
        status: t.status,
        priority: t.priority,
        problem,
        reportedBy: idOf(first.by)!,
        reportedAt: at(first.daysAgo, first.hour),
        assignedTo: t.assignedTo ? (idOf(t.assignedTo) ?? null) : null,
        resolution: resolved ? (t.resolution ?? "Done.") : null,
        cost: resolved ? (t.cost ?? null) : null,
        vendor: resolved ? (t.vendor ?? null) : null,
        resolvedBy: resolved ? idOf(resolved.by)! : null,
        resolvedAt: resolved ? at(resolved.daysAgo, resolved.hour) : null,
        updatedAt: at(last.daysAgo, last.hour),
      })
      .returning({ id: s.maintenanceTicket.id });
    for (const st of steps) {
      const by = idOf(st.by)!;
      const when = at(st.daysAgo, st.hour);
      const note =
        st.note ?? (st.action === "resolved" && t.resolution ? `${t.resolution}\nCost ₹${(t.cost ?? 0).toLocaleString("en-IN")}${t.vendor ? `, by ${t.vendor}` : ""}.` : null);
      await db.insert(s.maintenanceEvent).values({ ticketId: row.id, action: st.action, note, byUser: by, at: when });
      if (st.to) await moveCondition(a, st.to, by, when, `Maintenance ticket #${row.id}`);
    }
    const c = t.correction;
    if (c && idOf(c.by) !== undefined) await moveCondition(a, c.to, idOf(c.by)!, at(c.daysAgo, c.hour), c.note);
  }

  /** Record a change of the asset's condition as the actions do: its history row, the asset, and the audit row. */
  async function moveCondition(a: { id: number; tag: string; name: string; condition: Condition; status: string }, to: Condition, by: number, when: Date, reason: string) {
    if (to === a.condition || a.status === "disposed") return;
    await db.insert(s.assetConditionChange).values({ assetId: a.id, fromCondition: a.condition, toCondition: to, note: reason, changedBy: by, changedAt: when });
    await db.update(s.asset).set({ condition: to, updatedAt: when }).where(eq(s.asset.id, a.id));
    await db.insert(s.auditLog).values({
      at: when,
      userId: by,
      entity: "asset",
      entityId: a.id,
      patientId: null,
      action: "condition_changed",
      summary: `Condition of ${a.tag} ${a.name}: ${ASSET_CONDITION_LABEL[to]}`,
      changes: [{ field: "Condition", from: ASSET_CONDITION_LABEL[a.condition], to: ASSET_CONDITION_LABEL[to] }],
      reason,
    });
    a.condition = to;
  }
}
