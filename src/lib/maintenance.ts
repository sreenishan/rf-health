import type { Tone } from "@/components/ui/badge";
import {
  MAINTENANCE_EVENT_ACTIONS,
  MAINTENANCE_PLAN_KINDS,
  MAINTENANCE_PRIORITIES,
  MAINTENANCE_TICKET_KINDS,
  MAINTENANCE_TICKET_STATUSES,
} from "@/lib/db/schema";
import { addIsoDays, daysUntil, ENDING_WITHIN_DAYS, type AssetCondition } from "@/lib/assets";
import { fmtIsoDate, isIsoDate } from "@/lib/staff";

/**
 * Equipment maintenance (owner decisions, 29 Nov 2026; migration 0033). Pure
 * rules with no server imports: the actions ask them under their locks, the
 * screens ask them to draw the lists, badges and buttons.
 *
 * Who:
 *  - Any signed-in staff member reports a breakdown of their own department's
 *    equipment (their login's staff record's department; an asset's
 *    department is asset.department_id). A login without a staff record
 *    reports nothing and is told why.
 *  - The maintenance team (logins granted the Maintenance module) and the
 *    administrator work the tickets, keep the preventive and calibration
 *    plans, record each job's cost and vendor, and read the reminders.
 *
 * A ticket's life: open (reported or raised from a plan), in progress, on
 * hold (waiting for parts or the vendor, with a reason), then resolved (what
 * was done, the cost, the vendor) or cancelled (with a reason). Resolved and
 * cancelled are final. Every step is a maintenance_event row.
 *
 * The asset's condition is kept in step with a breakdown, as the Assets
 * module records it (asset_condition_change): reporting a breakdown marks the
 * asset Needs repair, starting work Under repair, resolving it Good, or
 * Condemned when the resolver says it is beyond repair. A planned job only
 * changes the condition when it ends with the asset beyond repair. A disposed
 * asset's condition never changes.
 *
 * Every limit below matches a CHECK in drizzle/0033_operations_modules.sql,
 * so a user is told plainly instead of meeting a database error.
 */

export { MAINTENANCE_EVENT_ACTIONS, MAINTENANCE_PLAN_KINDS, MAINTENANCE_PRIORITIES, MAINTENANCE_TICKET_KINDS, MAINTENANCE_TICKET_STATUSES };
export type MaintenancePlanKind = (typeof MAINTENANCE_PLAN_KINDS)[number];
export type MaintenanceTicketKind = (typeof MAINTENANCE_TICKET_KINDS)[number];
export type MaintenanceTicketStatus = (typeof MAINTENANCE_TICKET_STATUSES)[number];
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];
export type MaintenanceEventAction = (typeof MAINTENANCE_EVENT_ACTIONS)[number];

/* ── Labels and tones ────────────────────────────────────────────────────── */

export const TICKET_KIND_LABEL: Record<MaintenanceTicketKind, string> = {
  breakdown: "Breakdown",
  preventive: "Preventive maintenance",
  calibration: "Calibration",
};

export const PLAN_KIND_LABEL: Record<MaintenancePlanKind, string> = {
  preventive: "Preventive maintenance",
  calibration: "Calibration",
};

export const TICKET_STATUS_LABEL: Record<MaintenanceTicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  on_hold: "On hold",
  resolved: "Resolved",
  cancelled: "Cancelled",
};

export const TICKET_STATUS_TONE: Record<MaintenanceTicketStatus, Tone> = {
  open: "critical",
  in_progress: "warn",
  on_hold: "info",
  resolved: "done",
  cancelled: "neutral",
};

export const PRIORITY_LABEL: Record<MaintenancePriority, string> = {
  low: "Low",
  normal: "Normal",
  urgent: "Urgent",
};

export const PRIORITY_TONE: Record<MaintenancePriority, Tone> = {
  low: "neutral",
  normal: "info",
  urgent: "critical",
};

export const EVENT_ACTION_LABEL: Record<MaintenanceEventAction, string> = {
  reported: "Reported",
  assigned: "Assigned",
  started: "Work started",
  on_hold: "Put on hold",
  resumed: "Work resumed",
  note: "Note",
  resolved: "Resolved",
  cancelled: "Cancelled",
};

export function isPlanKind(v: string): v is MaintenancePlanKind {
  return (MAINTENANCE_PLAN_KINDS as readonly string[]).includes(v);
}
export function isTicketKind(v: string): v is MaintenanceTicketKind {
  return (MAINTENANCE_TICKET_KINDS as readonly string[]).includes(v);
}
export function isTicketStatus(v: string): v is MaintenanceTicketStatus {
  return (MAINTENANCE_TICKET_STATUSES as readonly string[]).includes(v);
}
export function isPriority(v: string): v is MaintenancePriority {
  return (MAINTENANCE_PRIORITIES as readonly string[]).includes(v);
}

/* ── States and steps ────────────────────────────────────────────────────── */

/** Open, in progress and on hold are open: one open job per plan (maintenance_ticket_planned_open_unique), one open breakdown per asset (the actions, under the asset's lock). */
export const OPEN_TICKET_STATUSES: readonly MaintenanceTicketStatus[] = ["open", "in_progress", "on_hold"];

export function isOpenTicket(status: string): boolean {
  return (OPEN_TICKET_STATUSES as readonly string[]).includes(status);
}

/**
 * Where each status may go. Resolved and cancelled are final. An open ticket
 * may be resolved at once (a fault fixed on the first visit) and an on hold
 * one too (the part came and was fitted the same day).
 */
export const TICKET_TRANSITIONS: Record<MaintenanceTicketStatus, readonly MaintenanceTicketStatus[]> = {
  open: ["in_progress", "on_hold", "resolved", "cancelled"],
  in_progress: ["on_hold", "resolved", "cancelled"],
  on_hold: ["in_progress", "resolved", "cancelled"],
  resolved: [],
  cancelled: [],
};

export function canMove(from: string, to: string): boolean {
  return isTicketStatus(from) && isTicketStatus(to) && TICKET_TRANSITIONS[from].includes(to);
}

/** The steps of updateMaintenanceTicket (resolving is resolveMaintenanceTicket's). */
export const TICKET_STEPS = ["assign", "start", "hold", "resume", "note", "cancel"] as const;
export type TicketStep = (typeof TICKET_STEPS)[number];

export function isTicketStep(v: string): v is TicketStep {
  return (TICKET_STEPS as readonly string[]).includes(v);
}

/** Each step: the statuses it is taken from, the status it leaves (null: unchanged) and the event it writes. */
export const STEP_RULES: Record<TicketStep, { from: readonly MaintenanceTicketStatus[]; to: MaintenanceTicketStatus | null; event: MaintenanceEventAction }> = {
  assign: { from: OPEN_TICKET_STATUSES, to: null, event: "assigned" },
  start: { from: ["open"], to: "in_progress", event: "started" },
  hold: { from: ["open", "in_progress"], to: "on_hold", event: "on_hold" },
  resume: { from: ["on_hold"], to: "in_progress", event: "resumed" },
  note: { from: OPEN_TICKET_STATUSES, to: null, event: "note" },
  cancel: { from: OPEN_TICKET_STATUSES, to: "cancelled", event: "cancelled" },
};

/** The steps a ticket in this status offers, in the order the screen shows them. */
export function stepsFor(status: string): TicketStep[] {
  if (!isTicketStatus(status)) return [];
  return TICKET_STEPS.filter((s) => STEP_RULES[s].from.includes(status));
}

/** May this ticket be resolved now? Any open status (TICKET_TRANSITIONS). */
export function canResolve(status: string): boolean {
  return canMove(status, "resolved");
}

/** Why this step cannot be taken on a ticket in this status, or null when it can. */
export function stepRefusal(status: string, step: TicketStep): string | null {
  if (!isTicketStatus(status)) return "That ticket is not on record.";
  if (status === "resolved") return "This ticket is resolved already. Nothing was changed.";
  if (status === "cancelled") return "This ticket was cancelled. Nothing was changed.";
  if (STEP_RULES[step].from.includes(status)) return null;
  if (step === "start") return status === "on_hold" ? "This ticket is on hold. Resume it instead." : "Work on this ticket has started already. Nothing was changed.";
  if (step === "hold") return "This ticket is on hold already. Nothing was changed.";
  if (step === "resume") return "Only a ticket on hold is resumed. Nothing was changed.";
  return "That step does not apply to this ticket now. Nothing was changed.";
}

/** Steps that need a note: a reason to hold or cancel, and the note itself. */
export function stepNeedsNote(step: TicketStep): boolean {
  return step === "hold" || step === "cancel" || step === "note";
}

/* ── Text and amounts (each as its CHECK) ────────────────────────────────── */

/** Characters as Postgres counts them (char_length counts code points, not UTF-16 units). */
export function charLength(s: string): number {
  return [...s].length;
}

/** Free text as stored: trimmed, Windows line ends made plain. Empty is null. */
export function cleanText(v: string | null | undefined): string | null {
  const s = String(v ?? "").replace(/\r\n?/g, "\n").trim();
  return s ? s : null;
}

/** One line as stored: inner runs of space made one space, trimmed. Empty is null. */
export function cleanLine(v: string | null | undefined): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s ? s : null;
}

/** maintenance_ticket_problem_check and maintenance_ticket_resolution_check: 3 to 1000 characters. */
export const PROBLEM_MIN = 3;
export const PROBLEM_MAX = 1000;
/** maintenance_event_note_check: 1 to 1000 characters. */
export const NOTE_MAX = 1000;
/** maintenance_plan_vendor_check and maintenance_ticket_vendor_check: 1 to 120 characters. */
export const VENDOR_MAX = 120;
/** maintenance_plan_notes_check: 1 to 500 characters. */
export const PLAN_NOTES_MAX = 500;
/** maintenance_plan_interval_check: 1 to 3650 days. */
export const INTERVAL_MIN = 1;
export const INTERVAL_MAX = 3650;
/** maintenance_ticket_cost_check: 0 to ₹100,00,00,000. */
export const COST_MAX = 1_000_000_000;

/**
 * A cost in whole rupees as typed ("12,500", "₹ 800", "0"): the number, null
 * when blank, or an error. 0 is a job done under warranty or AMC.
 */
export function parseCost(raw: string | null | undefined): { ok: true; value: number | null } | { ok: false; error: string } {
  const s = String(raw ?? "").replace(/[,\s₹]/g, "");
  if (!s) return { ok: true, value: null };
  if (!/^\d{1,10}$/.test(s) || Number(s) > COST_MAX) {
    return { ok: false, error: "Enter the cost in whole rupees, without paise, from 0 (under warranty or AMC) to ₹1,00,00,00,000." };
  }
  return { ok: true, value: Number(s) };
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** An optional vendor: null, or 1 to 120 characters. */
function readVendor(raw: string | null | undefined): Read<string | null> {
  const vendor = cleanLine(raw);
  if (vendor && charLength(vendor) > VENDOR_MAX) return { ok: false, error: `Keep the vendor's name to ${VENDOR_MAX} characters.` };
  return { ok: true, value: vendor };
}

/** A fault report: the asset, what is wrong (3 to 1000 characters) and how urgent (Normal when not chosen). */
export function readReport(input: { assetId: number | null; problem: string | null | undefined; priority: string | null | undefined }): Read<{
  assetId: number;
  problem: string;
  priority: MaintenancePriority;
}> {
  if (!input.assetId) return { ok: false, error: "Choose the equipment that has the fault." };
  const problem = cleanText(input.problem);
  if (!problem || charLength(problem) < PROBLEM_MIN) return { ok: false, error: "Say what is wrong, in a few words at least." };
  if (charLength(problem) > PROBLEM_MAX) return { ok: false, error: `Keep the description to ${PROBLEM_MAX} characters.` };
  const priority = String(input.priority ?? "").trim() || "normal";
  if (!isPriority(priority)) return { ok: false, error: "Choose the priority: Low, Normal or Urgent." };
  return { ok: true, value: { assetId: input.assetId, problem, priority } };
}

export type PlanInput = {
  kind: MaintenancePlanKind;
  intervalDays: number;
  nextDue: string;
  vendor: string | null;
  notes: string | null;
};

/** A plan's fields: the kind, every how many days (1 to 3650), the next due date, and an optional vendor and notes. */
export function readPlan(input: {
  kind: string | null | undefined;
  intervalDays: string | null | undefined;
  nextDue: string | null | undefined;
  vendor?: string | null;
  notes?: string | null;
}): Read<PlanInput> {
  const kind = String(input.kind ?? "").trim();
  if (!isPlanKind(kind)) return { ok: false, error: "Choose the kind of plan: Preventive maintenance or Calibration." };
  const intervalRaw = String(input.intervalDays ?? "").trim();
  const intervalDays = Number(intervalRaw);
  if (!/^\d{1,4}$/.test(intervalRaw) || intervalDays < INTERVAL_MIN || intervalDays > INTERVAL_MAX) {
    return { ok: false, error: `Enter how often in whole days, from ${INTERVAL_MIN} to ${INTERVAL_MAX} (ten years).` };
  }
  const nextDue = String(input.nextDue ?? "").trim();
  if (!isIsoDate(nextDue)) return { ok: false, error: "Enter the date the next job is due." };
  const vendor = readVendor(input.vendor);
  if (!vendor.ok) return vendor;
  const notes = cleanText(input.notes);
  if (notes && charLength(notes) > PLAN_NOTES_MAX) return { ok: false, error: `Keep the notes to ${PLAN_NOTES_MAX} characters.` };
  return { ok: true, value: { kind, intervalDays, nextDue, vendor: vendor.value, notes } };
}

/**
 * A step's note: required to hold (the reason), to cancel (the reason) and
 * for a note; optional otherwise. 1 to 1000 characters when given.
 */
export function readStepNote(step: TicketStep, raw: string | null | undefined): Read<string | null> {
  const note = cleanText(raw);
  if (!note && stepNeedsNote(step)) {
    return {
      ok: false,
      error:
        step === "hold"
          ? "Give the reason it is on hold, e.g. waiting for a part. Nothing was changed."
          : step === "cancel"
            ? "Give the reason for cancelling the ticket. Nothing was changed."
            : "Write the note. Nothing was changed.",
    };
  }
  if (note && charLength(note) > NOTE_MAX) return { ok: false, error: `Keep the note to ${NOTE_MAX} characters.` };
  return { ok: true, value: note };
}

/** How a resolved job leaves the asset: working again, or beyond repair (Condemned). */
export const RESOLVE_OUTCOMES = ["working", "beyond_repair"] as const;
export type ResolveOutcome = (typeof RESOLVE_OUTCOMES)[number];

export const RESOLVE_OUTCOME_LABEL: Record<ResolveOutcome, string> = {
  working: "Working again",
  beyond_repair: "Beyond repair (condemn it)",
};

export type ResolveInput = { resolution: string; cost: number; vendor: string | null; outcome: ResolveOutcome };

/**
 * Resolving: what was done (3 to 1000 characters), the cost in whole rupees
 * (required: 0 under warranty or AMC), the vendor if one did it, and whether
 * the asset works again or is beyond repair.
 */
export function readResolve(input: {
  resolution: string | null | undefined;
  cost: string | null | undefined;
  vendor?: string | null;
  outcome?: string | null;
}): Read<ResolveInput> {
  const resolution = cleanText(input.resolution);
  if (!resolution || charLength(resolution) < PROBLEM_MIN) return { ok: false, error: "Say what was done, in a few words at least. Nothing was changed." };
  if (charLength(resolution) > PROBLEM_MAX) return { ok: false, error: `Keep what was done to ${PROBLEM_MAX} characters.` };
  const cost = parseCost(input.cost);
  if (!cost.ok) return cost;
  if (cost.value === null) return { ok: false, error: "Enter the cost in whole rupees. Enter 0 when it was done under warranty or AMC." };
  const vendor = readVendor(input.vendor);
  if (!vendor.ok) return vendor;
  const outcome = String(input.outcome ?? "").trim() || "working";
  if (!(RESOLVE_OUTCOMES as readonly string[]).includes(outcome)) return { ok: false, error: "Choose whether the equipment works again or is beyond repair." };
  return { ok: true, value: { resolution, cost: cost.value, vendor: vendor.value, outcome: outcome as ResolveOutcome } };
}

/* ── The asset's condition ───────────────────────────────────────────────── */

/**
 * The condition the asset moves to at this moment of a ticket, or null to
 * leave it as it is (already there, a disposed asset, or a step that does not
 * touch it). Breakdown: reported Needs repair; started or resumed Under
 * repair; resolved Good, or Condemned when beyond repair. A planned job
 * (preventive, calibration): only Condemned, when it ends beyond repair.
 * Holding, a note, assigning and cancelling never change it: a cancelled
 * breakdown leaves the condition for the Assets module to correct.
 */
export function conditionAfter(
  moment: "reported" | "started" | "resumed" | "resolved",
  ticket: { kind: string },
  a: { condition: string; status: string },
  outcome: ResolveOutcome = "working"
): AssetCondition | null {
  if (a.status === "disposed") return null;
  let to: AssetCondition | null = null;
  if (moment === "resolved" && outcome === "beyond_repair") to = "condemned";
  else if (ticket.kind === "breakdown") {
    to = moment === "reported" ? "needs_repair" : moment === "resolved" ? "good" : "under_repair";
  }
  return to && to !== a.condition ? to : null;
}

/** Why this staff member may not report a fault on this asset, or null when they may. */
export function reportRefusal(
  a: { status: string; departmentId: number },
  myDepartmentId: number,
  openBreakdown: { id: number; status: string } | null | undefined
): string | null {
  if (a.departmentId !== myDepartmentId) return "You report faults on your own department's equipment only. Nothing was reported.";
  if (a.status === "disposed") return "This equipment has been disposed of. Nothing was reported.";
  if (openBreakdown) {
    const s = isTicketStatus(openBreakdown.status) ? TICKET_STATUS_LABEL[openBreakdown.status].toLowerCase() : openBreakdown.status;
    return `A breakdown is already reported on this equipment (ticket #${openBreakdown.id}, ${s}). The maintenance team has it, so nothing new was reported.`;
  }
  return null;
}

/* ── Due dates ───────────────────────────────────────────────────────────── */

/** How far ahead a plan reads as due soon (owner: within 7 days). */
export const DUE_SOON_DAYS = 7;

export type DueStatus = "overdue" | "due_soon" | "ok";

export const DUE_STATUS_LABEL: Record<DueStatus, string> = { overdue: "Overdue", due_soon: "Due soon", ok: "Not due" };
export const DUE_STATUS_TONE: Record<DueStatus, Tone> = { overdue: "critical", due_soon: "warn", ok: "ok" };

/** A plan's due date against today: overdue (before today), due soon (today to 7 days on), or OK. Null when not a date. */
export function dueStatus(nextDue: string | null | undefined, today: string): DueStatus | null {
  const d = daysUntil(nextDue, today);
  if (d === null) return null;
  if (d < 0) return "overdue";
  if (d <= DUE_SOON_DAYS) return "due_soon";
  return "ok";
}

/** "Overdue by 3 days", "Due today", "Due tomorrow", "Due in 5 days", "Due 12 Mar 2027". */
export function dueText(nextDue: string, today: string): string {
  const d = daysUntil(nextDue, today);
  if (d === null) return nextDue;
  if (d < 0) return `Overdue by ${-d} ${-d === 1 ? "day" : "days"}`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  if (d <= DUE_SOON_DAYS) return `Due in ${d} days`;
  return `Due ${fmtIsoDate(nextDue)}`;
}

/** May a planned job be raised from this plan now? An active plan due within 7 days or overdue, with no open job. */
export function raiseRefusal(plan: { active: boolean; nextDue: string }, today: string, openJob: { id: number } | null | undefined): string | null {
  if (!plan.active) return "This plan has been deactivated. Nothing was raised.";
  if (openJob) return `This plan already has an open job (ticket #${openJob.id}). Nothing was raised.`;
  const s = dueStatus(plan.nextDue, today);
  if (s === "ok") return `This plan is not due until ${fmtIsoDate(plan.nextDue)}. A job is raised from ${DUE_SOON_DAYS} days before. Change the next due date to do it earlier.`;
  return null;
}

/**
 * The next due date after a planned job is resolved: the day it was done plus
 * the plan's interval (not the old due date plus the interval, so a late job
 * does not leave the next one already overdue).
 */
export function nextDueAfter(resolvedOn: string, intervalDays: number): string {
  return addIsoDays(resolvedOn, intervalDays);
}

/** The problem text of a job raised from a plan: "Calibration due 12 Dec 2026 (every 180 days)." */
export function plannedProblem(plan: { kind: MaintenancePlanKind; nextDue: string; intervalDays: number }): string {
  return `${PLAN_KIND_LABEL[plan.kind]} due ${fmtIsoDate(plan.nextDue)} (every ${plan.intervalDays} ${plan.intervalDays === 1 ? "day" : "days"}).`;
}

/* ── Warranty and AMC reminders ──────────────────────────────────────────── */

/** How far back an ended warranty is still a reminder (an ended AMC stays one until renewed). */
export const WARRANTY_ENDED_WITHIN_DAYS = 30;

export type CoverStatus = "ended" | "ending";

/**
 * Is this warranty or AMC end date a reminder today? "ending": today or within
 * the next 30 days (ENDING_WITHIN_DAYS, as the Assets list flags). "ended":
 * an AMC that has ended (until it is renewed with a new date), or a warranty
 * that ended within the last 30 days. Null otherwise, or for a disposed asset.
 */
export function coverStatus(kind: "warranty" | "amc", date: string | null | undefined, today: string, assetStatus = "in_use"): CoverStatus | null {
  if (assetStatus === "disposed") return null;
  const d = daysUntil(date, today);
  if (d === null) return null;
  if (d >= 0) return d <= ENDING_WITHIN_DAYS ? "ending" : null;
  if (kind === "amc") return "ended";
  return -d <= WARRANTY_ENDED_WITHIN_DAYS ? "ended" : null;
}

/** "AMC ends in 12 days", "Warranty ended 3 days ago", "AMC ends today". */
export function coverText(kind: "warranty" | "amc", date: string, today: string): string {
  const what = kind === "amc" ? "AMC" : "Warranty";
  const d = daysUntil(date, today);
  if (d === null) return `${what} ends ${date}`;
  if (d === 0) return `${what} ends today`;
  if (d === 1) return `${what} ends tomorrow`;
  if (d > 1) return `${what} ends in ${d} days`;
  if (d === -1) return `${what} ended yesterday`;
  return `${what} ended ${-d} days ago`;
}

/* ── Figures ─────────────────────────────────────────────────────────────── */

/** "₹12,500", Indian grouping; "Not recorded" when unknown. */
export function fmtCost(n: number | null | undefined): string {
  if (n === null || n === undefined) return "Not recorded";
  return `₹${n.toLocaleString("en-IN")}`;
}

/** The order of the open queue: urgent first, then normal, then low; oldest first within each. */
export const PRIORITY_RANK: Record<MaintenancePriority, number> = { urgent: 0, normal: 1, low: 2 };
