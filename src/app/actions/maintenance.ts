"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { asset, assetConditionChange, auditLog, db, first, maintenanceEvent, maintenancePlan, maintenanceTicket, one, staff, type AppUser } from "@/lib/db";
import type { Role } from "@/lib/access";
import { authorize, landingFor } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { diffFields, type Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { recordActionRefused } from "@/lib/security-log";
import { hasModule } from "@/lib/modules";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { staffOfLogin } from "@/lib/leave-data";
import { maintenanceTeam, openBreakdownOf, openJobOf } from "@/lib/maintenance-data";
import { ASSET_CONDITION_LABEL, type AssetCondition } from "@/lib/assets";
import {
  OPEN_TICKET_STATUSES,
  PLAN_KIND_LABEL,
  STEP_RULES,
  TICKET_KIND_LABEL,
  conditionAfter,
  fmtCost,
  isPriority,
  NOTE_MAX,
  charLength,
  isTicketStep,
  nextDueAfter,
  plannedProblem,
  raiseRefusal,
  readPlan,
  readReport,
  readResolve,
  readStepNote,
  reportRefusal,
  stepRefusal,
  type MaintenancePriority,
  type TicketStep,
} from "@/lib/maintenance";

/**
 * Equipment maintenance (owner decisions, 29 Nov 2026; migration 0033).
 *
 * Who: reportFault, any login with an active staff record, for its own
 * department's equipment (the staff record's department; the asset's
 * department_id). Every other action, the maintenance team: the
 * administrator and a login granted the Maintenance module. A module is not
 * a role, so each role check names every role (ACTION_ROLES) and the next
 * statement asks the real rule: requireMaintenance (hasModule, refused with a
 * security event, as a role check refuses) or the login's staff record.
 *
 * Every write runs in one transaction that locks the rows it decides on (the
 * ticket, then its plan, then the asset; a plan, then its asset), checks the
 * rules of @/lib/maintenance under those locks, claims the form's one-time
 * token, writes, and records the step as a maintenance_event row. A status
 * UPDATE is guarded on the status it expects and must change one row. The
 * asset's condition is kept in step as the Assets module records it
 * (asset_condition_change and an audit_log row on the asset): a breakdown
 * reported marks it Needs repair, work started Under repair, resolved Good,
 * or Condemned when beyond repair. A disposed asset is never changed.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Every role: the real check is the module or the staff record (see above). */
const ANY_LOGIN: Role[] = ["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

const DASHBOARD = "/maintenance";
const PLANS = "/maintenance/plans";
const REPORT = "/report-fault";
const ticketPath = (id: number) => `/maintenance/tickets/${id}`;
const assetPath = (id: number) => `/assets/${id}`;

/**
 * The second check, after the role check: the administrator, or a login
 * holding the Maintenance module now. Refused like a role check: a security
 * event naming the action, an error toast, and back to the login's landing.
 */
async function requireMaintenance(me: AppUser, action: string): Promise<void> {
  if (await hasModule(me, "maintenance")) return;
  await recordActionRefused(me, ["admin"], action);
  await flash("Maintenance is not among your modules. Ask the administrator to grant it on Module Access.", "error");
  redirect(landingFor(me.role));
}

/** Run `work`; a Refused becomes the message on `back`, a form sent twice says so. */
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

/** The asset, locked for this transaction; refused when it is not on record. */
async function lockAsset(tx: Tx, id: number) {
  const row = await tx.select().from(asset).where(eq(asset.id, id)).for("update").then(first);
  if (!row) throw new Refused("That equipment is not on record.");
  return row;
}

/** The ticket, locked for this transaction; refused when it is not on record. */
async function lockTicket(tx: Tx, id: number) {
  const row = await tx.select().from(maintenanceTicket).where(eq(maintenanceTicket.id, id)).for("update").then(first);
  if (!row) throw new Refused("That ticket is not on record.");
  return row;
}

/** The plan, locked for this transaction; refused when it is not on record. */
async function lockPlan(tx: Tx, id: number) {
  const row = await tx.select().from(maintenancePlan).where(eq(maintenancePlan.id, id)).for("update").then(first);
  if (!row) throw new Refused("That plan is not on record.");
  return row;
}

const assetLabel = (a: { assetTag: string; name: string }) => `${a.assetTag} ${a.name}`;

/** One step of a ticket, only ever inserted. */
async function event(tx: Tx, ticketId: number, action: (typeof STEP_RULES)[TicketStep]["event"] | "reported" | "resolved", byUser: number, at: Date, note: string | null) {
  await tx.insert(maintenanceEvent).values({ ticketId, action, note, byUser, at });
}

/**
 * Move the asset to `to`, as changeAssetCondition records it: a row in
 * asset_condition_change (the asset page's condition history), the asset
 * itself, and its audit_log row, naming the ticket.
 */
async function recordCondition(
  tx: Tx,
  a: { id: number; assetTag: string; name: string; condition: AssetCondition },
  to: AssetCondition,
  ticketId: number,
  byUser: number,
  at: Date
): Promise<void> {
  const note = `Maintenance ticket #${ticketId}`;
  await tx.insert(assetConditionChange).values({ assetId: a.id, fromCondition: a.condition, toCondition: to, note, changedBy: byUser, changedAt: at });
  await tx.update(asset).set({ condition: to, updatedAt: at }).where(eq(asset.id, a.id));
  await tx.insert(auditLog).values({
    at,
    userId: byUser,
    entity: "asset",
    entityId: a.id,
    patientId: null,
    action: "condition_changed",
    summary: `Condition of ${assetLabel(a)}: ${ASSET_CONDITION_LABEL[to]}`,
    changes: [{ field: "Condition", from: ASSET_CONDITION_LABEL[a.condition], to: ASSET_CONDITION_LABEL[to] }],
    reason: note,
  });
}

function refreshTicket(ticketId: number, assetId: number) {
  revalidatePath(DASHBOARD);
  revalidatePath(ticketPath(ticketId));
  revalidatePath(REPORT);
  revalidatePath(assetPath(assetId));
  revalidatePath("/assets");
}

/* ════════════════════════════════════════════════════════════════════════════
 * REPORT A FAULT
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Report a breakdown on one of your department's equipment: what is wrong
 * and how urgent. Any login with an active staff record. Under the staff
 * record's lock and the asset's: the asset is in the reporter's department
 * and not disposed, and has no open breakdown (if it has one, the reporter is
 * told so and nothing is duplicated). Writes the ticket, its "reported" step,
 * and marks the asset Needs repair.
 */
export async function reportFault(fd: FormData): Promise<void> {
  const me = await authorize(ANY_LOGIN, "reportFault");
  const mine = await staffOfLogin(me.id);
  if (!mine) {
    await flash("Your login has no staff record, so there is no department to report for. Ask the administrator to link your login to your staff record on Staff.", "error");
    redirect(REPORT);
  }
  const read = readReport({ assetId: idOf(fd, "assetId"), problem: str(fd, "problem"), priority: str(fd, "priority") });
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(REPORT);
  }
  const v = read.value;
  const sent = submissionOf(fd, "reportFault", me.id);

  const done = await refusing(REPORT, () =>
    db.transaction(async (tx) => {
      const person = await tx.select().from(staff).where(eq(staff.id, mine.id)).for("update").then(first);
      if (!person || person.userId !== me.id) throw new Refused("Your staff record changed at the same moment. Nothing was reported; try again.");
      if (person.status !== "active") throw new Refused("Your staff record is marked as left. Nothing was reported.");
      const a = await lockAsset(tx, v.assetId);
      const refusal = reportRefusal(a, person.departmentId, await openBreakdownOf(a.id, tx));
      if (refusal) throw new Refused(refusal);
      await claimSubmission(tx, sent);
      const now = new Date();
      const row = await tx
        .insert(maintenanceTicket)
        .values({
          assetId: a.id,
          planId: null,
          kind: "breakdown",
          status: "open",
          priority: v.priority,
          problem: v.problem,
          reportedBy: me.id,
          reportedAt: now,
          updatedAt: now,
        })
        .returning({ id: maintenanceTicket.id })
        .then(one);
      await event(tx, row.id, "reported", me.id, now, null);
      const to = conditionAfter("reported", { kind: "breakdown" }, a);
      if (to) await recordCondition(tx, a, to, row.id, me.id, now);
      return { id: row.id, assetId: a.id, label: assetLabel(a) };
    })
  );

  refreshTicket(done.id, done.assetId);
  await flash(`Fault reported on ${done.label}. The maintenance team has it as ticket #${done.id}.`);
  redirect(REPORT);
}

/* ════════════════════════════════════════════════════════════════════════════
 * PLANS
 * ════════════════════════════════════════════════════════════════════════════ */

const PLAN_LABELS = {
  asset: "Equipment",
  kind: "Kind",
  intervalDays: "Every (days)",
  nextDue: "Next due",
  vendor: "Vendor",
  notes: "Notes",
  active: "Active",
};

async function planAudit(tx: Tx, userId: number, planId: number, action: "created" | "updated", summary: string, changes: Change[], at: Date) {
  await tx.insert(auditLog).values({ at, userId, entity: "maintenance_plan", entityId: planId, patientId: null, action, summary, changes, reason: null });
}

/**
 * Add a preventive maintenance or calibration plan to an asset, change one
 * (how often, next due, vendor, notes; the asset and kind are fixed), or
 * deactivate it (intent "deactivate"). The maintenance team. A new plan:
 * under the asset's lock, not on a disposed asset, and not a second active
 * plan of the same kind on the asset (maintenance_plan_active_unique refuses
 * it again). A change or deactivation: under the plan's lock, on an active
 * plan only; a plan with an open job is not deactivated until the job is
 * resolved or cancelled. Audited (entity maintenance_plan).
 */
export async function saveMaintenancePlan(fd: FormData): Promise<void> {
  const me = await authorize(ANY_LOGIN, "saveMaintenancePlan");
  await requireMaintenance(me, "saveMaintenancePlan");
  const id = idOf(fd, "id");
  const back = id ? `${PLANS}/${id}` : `${PLANS}/new`;
  const deactivate = str(fd, "intent") === "deactivate";
  const sent = submissionOf(fd, "saveMaintenancePlan", me.id);

  if (deactivate) {
    if (!id) redirect(PLANS);
    await refusing(back, () =>
      db.transaction(async (tx) => {
        const p = await lockPlan(tx, id);
        if (!p.active) throw new Refused("This plan was deactivated already. Nothing was changed.");
        const job = await openJobOf(p.id, tx);
        if (job) throw new Refused(`This plan has an open job (ticket #${job.id}). Resolve or cancel it before deactivating the plan.`);
        const a = await tx.select().from(asset).where(eq(asset.id, p.assetId)).then(one);
        await claimSubmission(tx, sent);
        const now = new Date();
        await tx.update(maintenancePlan).set({ active: false, updatedAt: now }).where(eq(maintenancePlan.id, p.id));
        await planAudit(tx, me.id, p.id, "updated", `${PLAN_KIND_LABEL[p.kind]} plan for ${assetLabel(a)} deactivated`, [{ field: "Active", from: "Yes", to: "No" }], now);
      })
    );
    revalidatePath(DASHBOARD);
    revalidatePath(PLANS);
    await flash("Plan deactivated. It is kept with its history; no more jobs are raised from it.");
    redirect(PLANS);
  }

  const assetId = idOf(fd, "assetId");
  const read = readPlan({ kind: str(fd, "kind"), intervalDays: str(fd, "intervalDays"), nextDue: str(fd, "nextDue"), vendor: str(fd, "vendor"), notes: str(fd, "notes") });
  if (!id && !assetId) {
    await flash("Choose the equipment the plan is for.", "error");
    redirect(back);
  }
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;

  type Outcome = { kind: "saved" | "unchanged"; id: number };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const now = new Date();
        if (id) {
          const p = await lockPlan(tx, id);
          if (!p.active) throw new Refused("A deactivated plan is kept as it was. Add a new plan instead.");
          const a = await tx.select().from(asset).where(eq(asset.id, p.assetId)).then(one);
          const shown = (r: { intervalDays: number; nextDue: string; vendor: string | null; notes: string | null }) => ({
            intervalDays: r.intervalDays,
            nextDue: r.nextDue,
            vendor: r.vendor,
            notes: r.notes,
          });
          const changes = diffFields(shown(p), shown(v), PLAN_LABELS);
          if (changes.length === 0) return { kind: "unchanged", id: p.id };
          await claimSubmission(tx, sent);
          await tx
            .update(maintenancePlan)
            .set({ intervalDays: v.intervalDays, nextDue: v.nextDue, vendor: v.vendor, notes: v.notes, updatedAt: now })
            .where(eq(maintenancePlan.id, p.id));
          await planAudit(tx, me.id, p.id, "updated", `${PLAN_KIND_LABEL[p.kind]} plan for ${assetLabel(a)} changed`, changes, now);
          return { kind: "saved", id: p.id };
        }
        const a = await lockAsset(tx, assetId!);
        if (a.status === "disposed") throw new Refused("This equipment has been disposed of. No plan is made for it.");
        const existing = await tx
          .select({ id: maintenancePlan.id })
          .from(maintenancePlan)
          .where(and(eq(maintenancePlan.assetId, a.id), eq(maintenancePlan.kind, v.kind), eq(maintenancePlan.active, true)))
          .then(first);
        if (existing) throw new Refused(`${assetLabel(a)} already has an active ${PLAN_KIND_LABEL[v.kind].toLowerCase()} plan. Change that one instead.`);
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(maintenancePlan)
          .values({ assetId: a.id, kind: v.kind, intervalDays: v.intervalDays, nextDue: v.nextDue, vendor: v.vendor, notes: v.notes, active: true, createdBy: me.id, createdAt: now, updatedAt: now })
          .returning({ id: maintenancePlan.id })
          .then(one);
        await planAudit(
          tx,
          me.id,
          row.id,
          "created",
          `${PLAN_KIND_LABEL[v.kind]} plan added for ${assetLabel(a)}`,
          diffFields({}, { asset: assetLabel(a), kind: PLAN_KIND_LABEL[v.kind], intervalDays: v.intervalDays, nextDue: v.nextDue, vendor: v.vendor, notes: v.notes }, PLAN_LABELS),
          now
        );
        return { kind: "saved", id: row.id };
      })
    );
  } catch (e) {
    // Another plan of the same kind was added for the asset at the same moment.
    if (isUniqueViolation(e)) {
      await flash("That equipment already has an active plan of this kind. Change that one instead.", "error");
      redirect(back);
    }
    throw e;
  }

  revalidatePath(DASHBOARD);
  revalidatePath(PLANS);
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the plan already reads like that.", "info");
    redirect(PLANS);
  }
  await flash(id ? "Plan saved." : "Plan added.");
  redirect(PLANS);
}

/**
 * Raise the planned job of a due plan (due within 7 days or overdue): a
 * preventive maintenance or calibration ticket on the plan's asset. The
 * maintenance team. Under the plan's lock, then the asset's: the plan is
 * active, the asset is not disposed, and the plan has no open job
 * (maintenance_ticket_planned_open_unique refuses a second one again).
 */
export async function raisePlannedJob(fd: FormData): Promise<void> {
  const me = await authorize(ANY_LOGIN, "raisePlannedJob");
  await requireMaintenance(me, "raisePlannedJob");
  const planId = idOf(fd, "planId");
  if (!planId) redirect(DASHBOARD);
  const back = str(fd, "back") === "plans" ? PLANS : DASHBOARD;
  const priorityRaw = str(fd, "priority") || "normal";
  const priority: MaintenancePriority = isPriority(priorityRaw) ? priorityRaw : "normal";
  const sent = submissionOf(fd, "raisePlannedJob", me.id);

  let done: { id: number; assetId: number };
  try {
    done = await refusing(back, () =>
      db.transaction(async (tx) => {
        const p = await lockPlan(tx, planId);
        const today = isoDate(new Date());
        const refusal = raiseRefusal(p, today, await openJobOf(p.id, tx));
        if (refusal) throw new Refused(refusal);
        const a = await lockAsset(tx, p.assetId);
        if (a.status === "disposed") throw new Refused("This equipment has been disposed of. Deactivate its plan instead. Nothing was raised.");
        await claimSubmission(tx, sent);
        const now = new Date();
        const row = await tx
          .insert(maintenanceTicket)
          .values({
            assetId: a.id,
            planId: p.id,
            kind: p.kind,
            status: "open",
            priority,
            problem: plannedProblem(p),
            reportedBy: me.id,
            reportedAt: now,
            updatedAt: now,
          })
          .returning({ id: maintenanceTicket.id })
          .then(one);
        await event(tx, row.id, "reported", me.id, now, "Raised from the plan.");
        return { id: row.id, assetId: a.id };
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash("This plan already has an open job. Nothing was raised.", "error");
      redirect(back);
    }
    throw e;
  }

  refreshTicket(done.id, done.assetId);
  revalidatePath(PLANS);
  await flash(`Job raised as ticket #${done.id}.`);
  redirect(ticketPath(done.id));
}

/* ════════════════════════════════════════════════════════════════════════════
 * WORKING A TICKET
 * ════════════════════════════════════════════════════════════════════════════ */

const STEP_DONE: Record<TicketStep, string> = {
  assign: "Ticket assigned.",
  start: "Work started.",
  hold: "Ticket put on hold.",
  resume: "Work resumed.",
  note: "Note added.",
  cancel: "Ticket cancelled.",
};

/**
 * One step on an open ticket (STEP_RULES in @/lib/maintenance): assign it to
 * a maintenance team login, start work (assigning it to whoever starts it
 * when it has nobody), put it on hold with a reason, resume, add a note, or
 * cancel it with a reason. The maintenance team. Under the ticket's lock,
 * then the asset's: the step must apply to the ticket's status (stepRefusal),
 * the UPDATE is guarded on that status, and the step is written as an event.
 * Starting or resuming a breakdown marks the asset Under repair.
 */
export async function updateMaintenanceTicket(fd: FormData): Promise<void> {
  const me = await authorize(ANY_LOGIN, "updateMaintenanceTicket");
  await requireMaintenance(me, "updateMaintenanceTicket");
  const ticketId = idOf(fd, "ticketId");
  if (!ticketId) redirect(DASHBOARD);
  const back = ticketPath(ticketId);
  const stepRaw = str(fd, "step");
  if (!isTicketStep(stepRaw)) {
    await flash("Choose what to do with the ticket.", "error");
    redirect(back);
  }
  const step = stepRaw;
  const note = readStepNote(step, str(fd, "note"));
  if (!note.ok) {
    await flash(note.error, "error");
    redirect(back);
  }
  const assigneeId = step === "assign" ? idOf(fd, "assignedTo") : null;
  if (step === "assign" && !assigneeId) {
    await flash("Choose who on the maintenance team takes the ticket.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "updateMaintenanceTicket", me.id);

  const done = await refusing(back, () =>
    db.transaction(async (tx) => {
      const t = await lockTicket(tx, ticketId);
      const refusal = stepRefusal(t.status, step);
      if (refusal) throw new Refused(refusal);
      const a = await lockAsset(tx, t.assetId);
      const rule = STEP_RULES[step];
      let assignedTo = t.assignedTo;
      let eventNote = note.value;
      if (step === "assign") {
        const member = (await maintenanceTeam(tx)).find((m) => m.id === assigneeId);
        if (!member) throw new Refused("Choose someone on the maintenance team: the administrator or a login with the Maintenance module.");
        if (t.assignedTo === member.id) throw new Refused(`The ticket is with ${member.name} already. Nothing was changed.`);
        assignedTo = member.id;
        eventNote = note.value ? `To ${member.name}. ${note.value}` : `To ${member.name}.`;
        // The name goes in front of the note: the two together stay within maintenance_event_note_check.
        if (charLength(eventNote) > NOTE_MAX)
          throw new Refused(`Keep the note within ${NOTE_MAX - charLength(`To ${member.name}. `)} characters when assigning (the assignee's name is added in front). Nothing was changed.`);
      }
      if (step === "start" && assignedTo === null) assignedTo = me.id;
      await claimSubmission(tx, sent);
      const now = new Date();
      const updated = await tx
        .update(maintenanceTicket)
        .set({ status: rule.to ?? t.status, assignedTo, updatedAt: now })
        .where(and(eq(maintenanceTicket.id, t.id), eq(maintenanceTicket.status, t.status)));
      if (updated.rowCount !== 1) throw new Refused("The ticket changed at the same moment. Nothing was changed; look at it again.");
      if (step === "start" && t.assignedTo === null) await event(tx, t.id, "assigned", me.id, now, `To ${me.name}.`);
      await event(tx, t.id, rule.event, me.id, now, eventNote);
      if (step === "start" || step === "resume") {
        const to = conditionAfter(step === "start" ? "started" : "resumed", t, a);
        if (to) await recordCondition(tx, a, to, t.id, me.id, now);
      }
      return { assetId: a.id };
    })
  );

  refreshTicket(ticketId, done.assetId);
  await flash(STEP_DONE[step]);
  redirect(back);
}

/**
 * Resolve an open ticket: what was done, the cost in whole rupees (0 under
 * warranty or AMC), the vendor if one did it, and whether the asset works
 * again or is beyond repair. The maintenance team. Under the ticket's lock,
 * then its plan's, then the asset's. A breakdown leaves the asset Good;
 * beyond repair leaves any ticket's asset Condemned (and the screen suggests
 * a replacement request). A planned job moves its active plan's next due date
 * on from today by the plan's interval.
 */
export async function resolveMaintenanceTicket(fd: FormData): Promise<void> {
  const me = await authorize(ANY_LOGIN, "resolveMaintenanceTicket");
  await requireMaintenance(me, "resolveMaintenanceTicket");
  const ticketId = idOf(fd, "ticketId");
  if (!ticketId) redirect(DASHBOARD);
  const back = ticketPath(ticketId);
  const read = readResolve({ resolution: str(fd, "resolution"), cost: str(fd, "cost"), vendor: str(fd, "vendor"), outcome: str(fd, "outcome") });
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "resolveMaintenanceTicket", me.id);

  const done = await refusing(back, () =>
    db.transaction(async (tx) => {
      const t = await lockTicket(tx, ticketId);
      if (t.status === "resolved") throw new Refused("This ticket is resolved already. Nothing was changed.");
      if (t.status === "cancelled") throw new Refused("This ticket was cancelled. Nothing was changed.");
      const p = t.planId ? await lockPlan(tx, t.planId) : null;
      const a = await lockAsset(tx, t.assetId);
      await claimSubmission(tx, sent);
      const now = new Date();
      const updated = await tx
        .update(maintenanceTicket)
        .set({
          status: "resolved",
          resolution: v.resolution,
          cost: v.cost,
          vendor: v.vendor,
          resolvedBy: me.id,
          resolvedAt: now,
          assignedTo: t.assignedTo ?? me.id,
          updatedAt: now,
        })
        .where(and(eq(maintenanceTicket.id, t.id), inArray(maintenanceTicket.status, [...OPEN_TICKET_STATUSES])));
      if (updated.rowCount !== 1) throw new Refused("The ticket changed at the same moment. Nothing was changed; look at it again.");
      const costNote = `Cost ${fmtCost(v.cost)}${v.vendor ? `, by ${v.vendor}` : ""}.`;
      await event(tx, t.id, "resolved", me.id, now, [...`${v.resolution}\n${costNote}`].slice(0, NOTE_MAX).join(""));
      const to = conditionAfter("resolved", t, a, v.outcome);
      if (to) await recordCondition(tx, a, to, t.id, me.id, now);
      let nextDue: string | null = null;
      if (p?.active) {
        nextDue = nextDueAfter(isoDate(now), p.intervalDays);
        await tx.update(maintenancePlan).set({ nextDue, updatedAt: now }).where(eq(maintenancePlan.id, p.id));
        await planAudit(
          tx,
          me.id,
          p.id,
          "updated",
          `${PLAN_KIND_LABEL[p.kind]} plan for ${assetLabel(a)}: job #${t.id} done, next due moved on`,
          [{ field: PLAN_LABELS.nextDue, from: p.nextDue, to: nextDue }],
          now
        );
      }
      return { assetId: a.id, condemned: to === "condemned", disposed: a.status === "disposed", nextDue, kind: t.kind };
    })
  );

  refreshTicket(ticketId, done.assetId);
  revalidatePath(PLANS);
  const tail = done.condemned
    ? " The equipment is recorded as Condemned. Its department's head can raise a replacement request on Department Requests."
    : done.nextDue
      ? ` The next ${TICKET_KIND_LABEL[done.kind].toLowerCase()} is due ${fmtIsoDate(done.nextDue)}.`
      : "";
  await flash(`Ticket resolved.${tail}`);
  redirect(back);
}
