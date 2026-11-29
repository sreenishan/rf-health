import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import * as schema from "../src/lib/db/schema";
import { ACTION_ROLES } from "../src/lib/action-roles";
import {
  COST_MAX,
  DUE_SOON_DAYS,
  EVENT_ACTION_LABEL,
  INTERVAL_MAX,
  NOTE_MAX,
  OPEN_TICKET_STATUSES,
  PLAN_NOTES_MAX,
  PROBLEM_MAX,
  STEP_RULES,
  TICKET_STATUS_LABEL,
  TICKET_TRANSITIONS,
  TICKET_STEPS,
  VENDOR_MAX,
  canMove,
  canResolve,
  charLength,
  conditionAfter,
  coverStatus,
  coverText,
  dueStatus,
  dueText,
  isOpenTicket,
  nextDueAfter,
  parseCost,
  plannedProblem,
  raiseRefusal,
  readPlan,
  readReport,
  readResolve,
  readStepNote,
  reportRefusal,
  stepRefusal,
  stepsFor,
} from "../src/lib/maintenance";

/**
 * Equipment maintenance (owner decisions, 29 Nov 2026; migration 0033): the
 * pure rules of @/lib/maintenance, and source-level checks on the server
 * actions and screens. No server, no database, no browser. The journey in
 * the browser is tests/maintenance.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");
const TODAY = "2026-11-29";

/* ── States and steps ────────────────────────────────────────────────────── */

test("the schema's lists are the rules' lists, and every status and action has a label", () => {
  expect([...schema.MAINTENANCE_TICKET_STATUSES]).toEqual(["open", "in_progress", "on_hold", "resolved", "cancelled"]);
  expect([...schema.MAINTENANCE_PRIORITIES]).toEqual(["low", "normal", "urgent"]);
  expect([...schema.MAINTENANCE_PLAN_KINDS]).toEqual(["preventive", "calibration"]);
  expect([...schema.MAINTENANCE_TICKET_KINDS]).toEqual(["breakdown", "preventive", "calibration"]);
  for (const s of schema.MAINTENANCE_TICKET_STATUSES) expect(TICKET_STATUS_LABEL[s]).toBeTruthy();
  for (const a of schema.MAINTENANCE_EVENT_ACTIONS) expect(EVENT_ACTION_LABEL[a]).toBeTruthy();
  // Every step writes one of the schema's event actions.
  for (const s of TICKET_STEPS) expect(schema.MAINTENANCE_EVENT_ACTIONS).toContain(STEP_RULES[s].event);
  // The open statuses are those of maintenance_ticket_planned_open_unique.
  expect(read("drizzle/0033_operations_modules.sql")).toContain(`"status" IN ('${OPEN_TICKET_STATUSES.join("', '")}')`);
});

test("transitions: open, in progress and on hold move on; resolved and cancelled are final", () => {
  expect(canMove("open", "in_progress")).toBe(true);
  expect(canMove("open", "on_hold")).toBe(true);
  expect(canMove("open", "resolved")).toBe(true);
  expect(canMove("open", "cancelled")).toBe(true);
  expect(canMove("in_progress", "on_hold")).toBe(true);
  expect(canMove("in_progress", "resolved")).toBe(true);
  expect(canMove("on_hold", "in_progress")).toBe(true);
  expect(canMove("on_hold", "resolved")).toBe(true);
  expect(canMove("in_progress", "open")).toBe(false);
  expect(canMove("on_hold", "open")).toBe(false);
  for (const to of schema.MAINTENANCE_TICKET_STATUSES) {
    expect(canMove("resolved", to)).toBe(false);
    expect(canMove("cancelled", to)).toBe(false);
  }
  expect(canMove("nonsense", "open")).toBe(false);
  // Every step's from and to agree with the transitions.
  for (const s of TICKET_STEPS) {
    const { from, to } = STEP_RULES[s];
    for (const f of from) if (to) expect(TICKET_TRANSITIONS[f], `${s} from ${f}`).toContain(to);
  }
  expect(isOpenTicket("on_hold")).toBe(true);
  expect(isOpenTicket("resolved")).toBe(false);
  expect(canResolve("open")).toBe(true);
  expect(canResolve("on_hold")).toBe(true);
  expect(canResolve("cancelled")).toBe(false);
});

test("the steps each status offers, and the refusal for every other", () => {
  expect(stepsFor("open")).toEqual(["assign", "start", "hold", "note", "cancel"]);
  expect(stepsFor("in_progress")).toEqual(["assign", "hold", "note", "cancel"]);
  expect(stepsFor("on_hold")).toEqual(["assign", "resume", "note", "cancel"]);
  expect(stepsFor("resolved")).toEqual([]);
  expect(stepsFor("cancelled")).toEqual([]);
  expect(stepRefusal("open", "start")).toBeNull();
  expect(stepRefusal("in_progress", "start")).toMatch(/started already/);
  expect(stepRefusal("on_hold", "start")).toMatch(/Resume it instead/);
  expect(stepRefusal("on_hold", "hold")).toMatch(/on hold already/);
  expect(stepRefusal("open", "resume")).toMatch(/Only a ticket on hold/);
  expect(stepRefusal("resolved", "note")).toMatch(/resolved already/);
  expect(stepRefusal("cancelled", "assign")).toMatch(/cancelled/);
});

/* ── Validation, matching the CHECKs of 0033 ─────────────────────────────── */

test("the limits are the CHECKs of migration 0033", () => {
  const sql = read("drizzle/0033_operations_modules.sql");
  expect(sql).toContain(`CHECK (char_length(btrim("problem")) BETWEEN 3 AND ${PROBLEM_MAX})`);
  expect(sql).toContain(`CHECK ("resolution" IS NULL OR char_length(btrim("resolution")) BETWEEN 3 AND ${PROBLEM_MAX})`);
  expect(sql).toContain(`CHECK ("cost" IS NULL OR "cost" BETWEEN 0 AND ${COST_MAX})`);
  expect(sql).toContain(`CHECK ("vendor" IS NULL OR char_length(btrim("vendor")) BETWEEN 1 AND ${VENDOR_MAX})`);
  expect(sql).toContain(`CHECK ("interval_days" BETWEEN 1 AND ${INTERVAL_MAX})`);
  expect(sql).toContain(`CHECK ("notes" IS NULL OR char_length(btrim("notes")) BETWEEN 1 AND ${PLAN_NOTES_MAX})`);
  expect(sql).toContain(`CHECK ("note" IS NULL OR char_length(btrim("note")) BETWEEN 1 AND ${NOTE_MAX})`);
  expect(sql).toContain(`CHECK (("kind" = 'breakdown') = ("plan_id" IS NULL))`);
  expect(sql).toContain(`CHECK (("status" = 'resolved') = ("resolution" IS NOT NULL AND "resolved_by" IS NOT NULL AND "resolved_at" IS NOT NULL))`);
});

test("readReport: the equipment, 3 to 1000 characters of problem, and a priority (Normal when not chosen)", () => {
  expect(readReport({ assetId: 4, problem: "  Screen blank  ", priority: "" })).toEqual({ ok: true, value: { assetId: 4, problem: "Screen blank", priority: "normal" } });
  expect(readReport({ assetId: 4, problem: "Alarm", priority: "urgent" })).toMatchObject({ ok: true, value: { priority: "urgent" } });
  expect(readReport({ assetId: null, problem: "Alarm", priority: "low" })).toMatchObject({ ok: false, error: /Choose the equipment/ });
  expect(readReport({ assetId: 4, problem: "ab", priority: "low" })).toMatchObject({ ok: false });
  expect(readReport({ assetId: 4, problem: "   ", priority: "low" })).toMatchObject({ ok: false });
  expect(readReport({ assetId: 4, problem: "x".repeat(1000), priority: "low" }).ok).toBe(true);
  expect(readReport({ assetId: 4, problem: "x".repeat(1001), priority: "low" })).toMatchObject({ ok: false, error: /1000 characters/ });
  expect(readReport({ assetId: 4, problem: "Alarm", priority: "critical" })).toMatchObject({ ok: false, error: /priority/ });
  // Characters as Postgres counts them: an emoji is one, not two.
  expect(charLength("ab😀")).toBe(3);
  expect(readReport({ assetId: 4, problem: "😀".repeat(1000), priority: "low" }).ok).toBe(true);
});

test("readPlan: the kind, 1 to 3650 days, a real next due date, vendor up to 120 and notes up to 500", () => {
  const ok = readPlan({ kind: "calibration", intervalDays: "180", nextDue: "2027-01-15", vendor: "  Medisys   Biomedical ", notes: "" });
  expect(ok).toEqual({ ok: true, value: { kind: "calibration", intervalDays: 180, nextDue: "2027-01-15", vendor: "Medisys Biomedical", notes: null } });
  expect(readPlan({ kind: "repair", intervalDays: "30", nextDue: "2027-01-15" })).toMatchObject({ ok: false, error: /kind of plan/ });
  for (const bad of ["0", "3651", "-5", "1.5", "", "abc", "99999"]) {
    expect(readPlan({ kind: "preventive", intervalDays: bad, nextDue: "2027-01-15" }), bad).toMatchObject({ ok: false, error: /whole days/ });
  }
  expect(readPlan({ kind: "preventive", intervalDays: "1", nextDue: "2027-01-15" }).ok).toBe(true);
  expect(readPlan({ kind: "preventive", intervalDays: "3650", nextDue: "2027-01-15" }).ok).toBe(true);
  expect(readPlan({ kind: "preventive", intervalDays: "30", nextDue: "2027-02-30" })).toMatchObject({ ok: false, error: /next job is due/ });
  expect(readPlan({ kind: "preventive", intervalDays: "30", nextDue: "2027-01-15", vendor: "v".repeat(121) })).toMatchObject({ ok: false, error: /120/ });
  expect(readPlan({ kind: "preventive", intervalDays: "30", nextDue: "2027-01-15", notes: "n".repeat(501) })).toMatchObject({ ok: false, error: /500/ });
  expect(readPlan({ kind: "preventive", intervalDays: "30", nextDue: "2027-01-15", notes: "n".repeat(500) }).ok).toBe(true);
});

test("readStepNote: a reason to hold or cancel and the note itself are required; 1000 characters at most", () => {
  expect(readStepNote("hold", "")).toMatchObject({ ok: false, error: /reason it is on hold/ });
  expect(readStepNote("cancel", "  ")).toMatchObject({ ok: false, error: /reason for cancelling/ });
  expect(readStepNote("note", "")).toMatchObject({ ok: false, error: /Write the note/ });
  expect(readStepNote("start", "")).toEqual({ ok: true, value: null });
  expect(readStepNote("resume", " back on it ")).toEqual({ ok: true, value: "back on it" });
  expect(readStepNote("note", "n".repeat(1000)).ok).toBe(true);
  expect(readStepNote("note", "n".repeat(1001))).toMatchObject({ ok: false, error: /1000/ });
});

test("readResolve and parseCost: what was done, a cost from 0 to ₹100 crore (required), a vendor, and the outcome", () => {
  expect(parseCost("12,500")).toEqual({ ok: true, value: 12500 });
  expect(parseCost("₹ 800")).toEqual({ ok: true, value: 800 });
  expect(parseCost("0")).toEqual({ ok: true, value: 0 });
  expect(parseCost("")).toEqual({ ok: true, value: null });
  expect(parseCost(String(COST_MAX))).toEqual({ ok: true, value: COST_MAX });
  for (const bad of [String(COST_MAX + 1), "12.50", "-3", "ten"]) expect(parseCost(bad).ok, bad).toBe(false);

  expect(readResolve({ resolution: "Fan motor replaced", cost: "4,200", vendor: "Coldchain", outcome: "" })).toEqual({
    ok: true,
    value: { resolution: "Fan motor replaced", cost: 4200, vendor: "Coldchain", outcome: "working" },
  });
  expect(readResolve({ resolution: "Beyond repair", cost: "0", outcome: "beyond_repair" })).toMatchObject({ ok: true, value: { cost: 0, vendor: null, outcome: "beyond_repair" } });
  expect(readResolve({ resolution: "ok", cost: "10" })).toMatchObject({ ok: false, error: /what was done/ });
  expect(readResolve({ resolution: "Fixed it", cost: "" })).toMatchObject({ ok: false, error: /Enter 0/ });
  expect(readResolve({ resolution: "Fixed it", cost: "10", outcome: "maybe" })).toMatchObject({ ok: false, error: /works again or is beyond repair/ });
  expect(readResolve({ resolution: "r".repeat(1001), cost: "10" })).toMatchObject({ ok: false, error: /1000/ });
});

/* ── The asset's condition ───────────────────────────────────────────────── */

test("a breakdown keeps the asset's condition in step; a planned job only condemns; a disposed asset never changes", () => {
  const good = { condition: "good", status: "in_use" };
  const breakdown = { kind: "breakdown" };
  expect(conditionAfter("reported", breakdown, good)).toBe("needs_repair");
  expect(conditionAfter("started", breakdown, { condition: "needs_repair", status: "in_use" })).toBe("under_repair");
  expect(conditionAfter("resumed", breakdown, { condition: "under_repair", status: "in_use" })).toBeNull();
  expect(conditionAfter("resolved", breakdown, { condition: "under_repair", status: "in_use" })).toBe("good");
  expect(conditionAfter("resolved", breakdown, { condition: "under_repair", status: "in_use" }, "beyond_repair")).toBe("condemned");
  expect(conditionAfter("reported", breakdown, { condition: "needs_repair", status: "in_use" })).toBeNull();
  for (const kind of ["preventive", "calibration"]) {
    expect(conditionAfter("started", { kind }, good)).toBeNull();
    expect(conditionAfter("resolved", { kind }, { condition: "needs_repair", status: "in_use" })).toBeNull();
    expect(conditionAfter("resolved", { kind }, good, "beyond_repair")).toBe("condemned");
  }
  expect(conditionAfter("reported", breakdown, { condition: "good", status: "disposed" })).toBeNull();
  expect(conditionAfter("resolved", breakdown, { condition: "under_repair", status: "disposed" }, "beyond_repair")).toBeNull();
});

test("reportRefusal: own department only, not disposed, and one open breakdown per asset (said, not duplicated)", () => {
  expect(reportRefusal({ status: "in_use", departmentId: 2 }, 2, null)).toBeNull();
  expect(reportRefusal({ status: "in_use", departmentId: 3 }, 2, null)).toMatch(/your own department's equipment/);
  expect(reportRefusal({ status: "disposed", departmentId: 2 }, 2, null)).toMatch(/disposed/);
  expect(reportRefusal({ status: "in_use", departmentId: 2 }, 2, { id: 41, status: "in_progress" })).toMatch(/already reported .*ticket #41, in progress/);
});

/* ── Due dates ───────────────────────────────────────────────────────────── */

test("a plan is overdue before today, due soon from today to 7 days on, otherwise not due", () => {
  expect(DUE_SOON_DAYS).toBe(7);
  expect(dueStatus("2026-11-28", TODAY)).toBe("overdue");
  expect(dueStatus("2026-11-29", TODAY)).toBe("due_soon");
  expect(dueStatus("2026-12-06", TODAY)).toBe("due_soon");
  expect(dueStatus("2026-12-07", TODAY)).toBe("ok");
  expect(dueStatus("not a date", TODAY)).toBeNull();
  expect(dueText("2026-11-26", TODAY)).toBe("Overdue by 3 days");
  expect(dueText("2026-11-28", TODAY)).toBe("Overdue by 1 day");
  expect(dueText("2026-11-29", TODAY)).toBe("Due today");
  expect(dueText("2026-11-30", TODAY)).toBe("Due tomorrow");
  expect(dueText("2026-12-04", TODAY)).toBe("Due in 5 days");
  expect(dueText("2027-03-12", TODAY)).toBe("Due 12 Mar 2027");
});

test("a planned job is raised from an active plan due within 7 days or overdue, with no open job", () => {
  expect(raiseRefusal({ active: true, nextDue: "2026-11-20" }, TODAY, null)).toBeNull();
  expect(raiseRefusal({ active: true, nextDue: "2026-12-06" }, TODAY, null)).toBeNull();
  expect(raiseRefusal({ active: true, nextDue: "2026-12-07" }, TODAY, null)).toMatch(/not due until/);
  expect(raiseRefusal({ active: false, nextDue: "2026-11-20" }, TODAY, null)).toMatch(/deactivated/);
  expect(raiseRefusal({ active: true, nextDue: "2026-11-20" }, TODAY, { id: 9 })).toMatch(/open job \(ticket #9\)/);
  expect(plannedProblem({ kind: "calibration", nextDue: "2026-12-12", intervalDays: 180 })).toBe("Calibration due 12 Dec 2026 (every 180 days).");
  expect(plannedProblem({ kind: "preventive", nextDue: "2026-12-12", intervalDays: 1 }).length).toBeGreaterThanOrEqual(3);
});

test("the next due date after a planned job: the day it was done plus the interval, across months and years", () => {
  expect(nextDueAfter("2026-11-29", 90)).toBe("2027-02-27");
  expect(nextDueAfter("2026-12-31", 1)).toBe("2027-01-01");
  expect(nextDueAfter("2028-02-28", 1)).toBe("2028-02-29");
  expect(nextDueAfter("2026-11-29", 365)).toBe("2027-11-29");
  // A late job does not leave the next one overdue: it counts from the day done, not the old due date.
  expect(dueStatus(nextDueAfter(TODAY, 30), TODAY)).toBe("ok");
});

test("warranty and AMC reminders: ending within 30 days; an ended AMC until renewed; a warranty ended within 30 days", () => {
  expect(coverStatus("amc", "2026-12-29", TODAY)).toBe("ending");
  expect(coverStatus("amc", "2026-12-30", TODAY)).toBeNull();
  expect(coverStatus("warranty", "2026-11-29", TODAY)).toBe("ending");
  expect(coverStatus("amc", "2025-01-01", TODAY)).toBe("ended");
  expect(coverStatus("warranty", "2026-10-30", TODAY)).toBe("ended");
  expect(coverStatus("warranty", "2026-10-29", TODAY)).toBeNull();
  expect(coverStatus("amc", "2026-12-01", TODAY, "disposed")).toBeNull();
  expect(coverStatus("amc", null, TODAY)).toBeNull();
  expect(coverText("amc", "2026-12-11", TODAY)).toBe("AMC ends in 12 days");
  expect(coverText("warranty", "2026-11-26", TODAY)).toBe("Warranty ended 3 days ago");
  expect(coverText("amc", "2026-11-29", TODAY)).toBe("AMC ends today");
});

/* ── The actions, read from the source ───────────────────────────────────── */

const ACTIONS = read("src/app/actions/maintenance.ts");

/** One exported action's body, up to the next exported function. */
function bodyOf(name: string): string {
  const start = ACTIONS.indexOf(`export async function ${name}(`);
  expect(start, `${name} is exported`).toBeGreaterThan(-1);
  const next = ACTIONS.indexOf("\nexport async function ", start + 1);
  return ACTIONS.slice(start, next === -1 ? undefined : next);
}

const NAMES = ["reportFault", "saveMaintenancePlan", "raisePlannedJob", "updateMaintenanceTicket", "resolveMaintenanceTicket"] as const;

test("every action starts with its role check, named, as ACTION_ROLES has it (every role: the real rule follows)", () => {
  for (const name of NAMES) {
    const body = bodyOf(name);
    const first = body.slice(body.indexOf("{") + 1).trim().split("\n")[0];
    expect(first, name).toBe(`const me = await authorize(ANY_LOGIN, "${name}");`);
    // Every role, staff included (owner decision, 30 Nov 2026): a staff login reports a fault on its
    // department's equipment, and the Biomedical & Maintenance head (a staff login) works the tickets.
    expect([...ACTION_ROLES[name]].sort(), name).toEqual(["admin", "billing", "doctor", "front_desk", "insurance", "lab", "mrd", "nurse", "pharmacy", "radiology", "refractionist", "staff"]);
  }
  expect(ACTIONS).toMatch(/const ANY_LOGIN: Role\[\] = \["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"\];/);
});

test("reportFault checks the login's staff record; the team's actions check the Maintenance module next", () => {
  const report = bodyOf("reportFault");
  expect(report).toMatch(/const mine = await staffOfLogin\(me\.id\);\n\s+if \(!mine\) \{/);
  expect(report).toContain("reportRefusal(a, person.departmentId, await openBreakdownOf(a.id, tx))");
  expect(report).not.toContain("requireMaintenance");
  for (const name of NAMES.filter((n) => n !== "reportFault")) {
    const lines = bodyOf(name).split("\n").map((l) => l.trim());
    expect(lines[2], name).toBe(`await requireMaintenance(me, "${name}");`);
  }
  // The module check is hasModule, refused as a role check is.
  expect(ACTIONS).toMatch(/async function requireMaintenance[\s\S]*?if \(await hasModule\(me, "maintenance"\)\) return;\n\s+await recordActionRefused\(me, \["admin"\], action\);/);
});

test("every action locks what it decides on, claims the one-time token, and writes an event for every ticket step", () => {
  for (const name of NAMES) {
    const body = bodyOf(name);
    expect(body, `${name} reads its token`).toContain(`submissionOf(fd, "${name}", me.id)`);
    expect(body, `${name} claims it`).toContain("await claimSubmission(tx, sent)");
    expect(body, `${name} runs one transaction, refusals and replays answered`).toMatch(/refusing\([^,]+, \(\) =>\n\s+db\.transaction/);
  }
  expect(ACTIONS).toMatch(/async function lockAsset[\s\S]*?\.for\("update"\)/);
  expect(ACTIONS).toMatch(/async function lockTicket[\s\S]*?\.for\("update"\)/);
  expect(ACTIONS).toMatch(/async function lockPlan[\s\S]*?\.for\("update"\)/);
  expect(bodyOf("reportFault")).toContain("await lockAsset(tx, v.assetId)");
  expect(bodyOf("reportFault")).toMatch(/\.from\(staff\)\.where\(eq\(staff\.id, mine\.id\)\)\.for\("update"\)/);
  expect(bodyOf("saveMaintenancePlan")).toContain("await lockPlan(tx, id)");
  expect(bodyOf("saveMaintenancePlan")).toContain("await lockAsset(tx, assetId!)");
  expect(bodyOf("raisePlannedJob")).toMatch(/await lockPlan\(tx, planId\)[\s\S]*await lockAsset\(tx, p\.assetId\)/);
  expect(bodyOf("updateMaintenanceTicket")).toMatch(/await lockTicket\(tx, ticketId\)[\s\S]*await lockAsset\(tx, t\.assetId\)/);
  expect(bodyOf("resolveMaintenanceTicket")).toMatch(/await lockTicket\(tx, ticketId\)[\s\S]*await lockPlan\(tx, t\.planId\)[\s\S]*await lockAsset\(tx, t\.assetId\)/);
  // Each ticket step is a maintenance_event row.
  expect(bodyOf("reportFault")).toContain('await event(tx, row.id, "reported"');
  expect(bodyOf("raisePlannedJob")).toContain('await event(tx, row.id, "reported"');
  expect(bodyOf("updateMaintenanceTicket")).toContain("await event(tx, t.id, rule.event");
  expect(bodyOf("resolveMaintenanceTicket")).toContain('await event(tx, t.id, "resolved"');
  expect(ACTIONS).toMatch(/async function event[\s\S]*?tx\.insert\(maintenanceEvent\)/);
  // A status change is guarded on the status it expects.
  expect(bodyOf("updateMaintenanceTicket")).toMatch(/eq\(maintenanceTicket\.status, t\.status\)\)\);\n\s+if \(updated\.rowCount !== 1\)/);
  expect(bodyOf("resolveMaintenanceTicket")).toMatch(/inArray\(maintenanceTicket\.status, \[\.\.\.OPEN_TICKET_STATUSES\]\)\)\);\n\s+if \(updated\.rowCount !== 1\)/);
});

test("the asset's condition is recorded as the Assets module records it, and a planned job moves its plan on", () => {
  expect(ACTIONS).toMatch(/async function recordCondition[\s\S]*?tx\.insert\(assetConditionChange\)[\s\S]*?tx\.update\(asset\)\.set\(\{ condition: to[\s\S]*?action: "condition_changed"/);
  expect(bodyOf("reportFault")).toContain('conditionAfter("reported"');
  expect(bodyOf("updateMaintenanceTicket")).toContain('conditionAfter(step === "start" ? "started" : "resumed"');
  expect(bodyOf("resolveMaintenanceTicket")).toContain('conditionAfter("resolved", t, a, v.outcome)');
  expect(bodyOf("resolveMaintenanceTicket")).toContain("nextDue = nextDueAfter(isoDate(now), p.intervalDays)");
  // The open-job and one-active-plan indexes are answered plainly when a race reaches them.
  expect(bodyOf("raisePlannedJob")).toContain("isUniqueViolation(e)");
  expect(bodyOf("saveMaintenancePlan")).toContain("isUniqueViolation(e)");
});

test("the screens guard themselves and every form carries NoImplicitSubmit and a one-time token", () => {
  const pages = [
    "src/app/(app)/maintenance/page.tsx",
    "src/app/(app)/maintenance/tickets/[id]/page.tsx",
    "src/app/(app)/maintenance/plans/page.tsx",
    "src/app/(app)/maintenance/plans/new/page.tsx",
    "src/app/(app)/maintenance/plans/[id]/page.tsx",
    "src/app/(app)/report-fault/page.tsx",
  ];
  for (const p of pages) expect(read(p), p).toContain("await requirePageAccess()");
  expect(read("src/app/(app)/report-fault/page.tsx")).toContain("const mine = await staffOfLogin(me.id);");
  for (const p of [...pages, "src/app/(app)/maintenance/_components/plan-form.tsx"]) {
    const src = read(p);
    const posting = src.split("<form action=").length - 1;
    expect(src.split("<NoImplicitSubmit />").length - 1, `${p}: a guard per form`).toBe(posting);
    expect(src.split("<SubmissionToken />").length - 1, `${p}: a token per form`).toBe(posting);
  }
  // The replacement checks are another screen's; Maintenance only links to it.
  expect(read("src/app/(app)/maintenance/_components/maintenance-tabs.tsx")).toContain('href: "/maintenance/replacement-checks"');
  // No em dash anywhere a user reads.
  for (const p of [...pages, "src/lib/maintenance.ts", "src/app/actions/maintenance.ts"]) expect(read(p), p).not.toContain("—");
});
