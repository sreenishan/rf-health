import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess } from "../src/lib/access";
import { ROLE_LABEL } from "../src/lib/role-labels";
import { bearerMatches } from "../src/lib/cron-auth";
import {
  BACKUP_TIMEOUT_MIN,
  BELL_SEVERITIES,
  CLAIM_CHASE_DAYS,
  FAILED_LOGIN_REPORT_MIN,
  JOBS,
  LAB_TAT_HOURS,
  MAX_ALERTS_PER_RUN,
  PREAUTH_CHASE_HOURS,
  RADIOLOGY_TAT_HOURS,
  RUN_TIMEOUT_MIN,
  STUCK_REQUEST_DAYS,
  VERCEL_RUN_TIMEOUT_MIN,
  archiveCutoff,
  bellReaches,
  censusDayFor,
  collectionsDayFor,
  isStaleRun,
  maxAttemptsFor,
  mayRetry,
  runTimeoutMin,
  capAlerts,
  censusByWard,
  collectionsAlerts,
  collectionsByMode,
  collectionsText,
  coverAlerts,
  coverBucket,
  coverReminders,
  failedLoginReport,
  followUpAlerts,
  followUpsTomorrow,
  inr,
  insuranceAlerts,
  insuranceChase,
  isDue,
  istTomorrow,
  jobByName,
  lateOrders,
  maintenanceDue,
  maintenanceDueAlerts,
  offlineCron,
  overdueDoseAlerts,
  overdueDosesByWard,
  runKeyFor,
  securityAlerts,
  stockAlerts,
  stockReport,
  stuckAlerts,
  stuckRequests,
  turnaroundAlerts,
  vercelCron,
  type AlertDraft,
  type MarStayInput,
} from "../src/lib/jobs/rules";

/**
 * The background jobs' rules (src/lib/jobs/rules.ts), pure: every decision
 * is a function of rows and an injected `now`, so these run with no server
 * and no database. The handlers only read the rows; the runner only records
 * the run and writes the alerts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8");

/** An IST wall-clock time as an instant: ist("2026-11-30T10:20"). */
const ist = (local: string) => new Date(`${local}:00+05:30`);
const H = 3_600_000;
const D = 24 * H;

test.describe("registry and schedules", () => {
  test("thirteen jobs, unique names, the backup offline only", () => {
    expect(JOBS.map((j) => j.name)).toEqual([
      "overdue-doses",
      "maintenance-due",
      "cover-reminders",
      "stuck-requests",
      "turnaround",
      "bed-census",
      "day-end-collections",
      "stock-alerts",
      "follow-up-reminders",
      "insurance-chase",
      "security-sweep",
      "nightly-backup",
      "audit-archive-report",
    ]);
    expect(JOBS.filter((j) => !j.vercel).map((j) => j.name)).toEqual(["nightly-backup"]);
    expect(jobByName("nope")).toBeUndefined();
  });

  test("run keys are the IST period", () => {
    const now = ist("2026-11-30T10:29");
    expect(runKeyFor("quarter_hour", now)).toBe("2026-11-30T10:15");
    expect(runKeyFor("hourly", now)).toBe("2026-11-30T10");
    expect(runKeyFor("daily", now)).toBe("2026-11-30");
    expect(runKeyFor("monthly", now)).toBe("2026-11");
    // 00:10 IST on 1 Dec is still 30 Nov in UTC: the key is the hospital's day.
    expect(runKeyFor("daily", ist("2026-12-01T00:10"))).toBe("2026-12-01");
    // Two calls in one period share the key (the runner's idempotency).
    expect(runKeyFor("quarter_hour", ist("2026-11-30T10:15"))).toBe(runKeyFor("quarter_hour", ist("2026-11-30T10:29")));
  });

  test("due: daily from its IST time, monthly from the 1st", () => {
    const daily = jobByName("maintenance-due")!; // 07:00 IST
    expect(isDue(daily, ist("2026-11-30T06:59"))).toBe(false);
    expect(isDue(daily, ist("2026-11-30T07:00"))).toBe(true);
    const monthly = jobByName("audit-archive-report")!; // 1st, 06:00 IST
    expect(isDue(monthly, ist("2026-12-01T05:59"))).toBe(false);
    expect(isDue(monthly, ist("2026-12-01T06:00"))).toBe(true);
    expect(isDue(monthly, ist("2026-12-02T01:00"))).toBe(true);
    expect(isDue(jobByName("overdue-doses")!, ist("2026-11-30T03:00"))).toBe(true);
  });

  test("Vercel schedules are UTC; offline ones IST; the backup has no Vercel schedule", () => {
    expect(vercelCron(jobByName("maintenance-due")!)).toBe("30 1 * * *");
    expect(vercelCron(jobByName("bed-census")!)).toBe("0 19 * * *");
    expect(vercelCron(jobByName("day-end-collections")!)).toBe("15 19 * * *");
    expect(vercelCron(jobByName("overdue-doses")!)).toBe("*/15 * * * *");
    expect(vercelCron(jobByName("turnaround")!)).toBe("5 * * * *");
    expect(vercelCron(jobByName("audit-archive-report")!)).toBe("30 0 1 * *");
    expect(vercelCron(jobByName("nightly-backup")!)).toBeNull();
    expect(offlineCron(jobByName("nightly-backup")!)).toBe("0 1 * * *");
    expect(offlineCron(jobByName("follow-up-reminders")!)).toBe("0 16 * * *");
  });

  test("every daily and monthly time is on the 15-minute grid, so the offline runner's */15 ticks reach it", () => {
    for (const j of JOBS.filter((j) => j.cadence === "daily" || j.cadence === "monthly")) {
      const [h, m] = j.at!.split(":").map(Number);
      expect(m % 15, `${j.name} at ${j.at}`).toBe(0);
      // Due at its own tick (on the 1st, for a monthly job), not at the tick before.
      const day = j.cadence === "monthly" ? "2026-12-01" : "2026-11-30";
      const tick = ist(`${day}T${j.at}`);
      expect(isDue(j, tick), `${j.name} due at ${j.at}`).toBe(true);
      if (h * 60 + m >= 15) expect(isDue(j, new Date(tick.getTime() - 15 * 60_000)), `${j.name} not due before ${j.at}`).toBe(false);
    }
  });

  test("bed census and day-end collections run just after IST midnight and report the day that just ended", () => {
    for (const name of ["bed-census", "day-end-collections"] as const) {
      const j = jobByName(name)!;
      expect(Number(j.at!.split(":")[0]), name).toBe(0);
      // Reached by the */15 runner the same night.
      expect(isDue(j, ist(`2026-12-01T${j.at}`)), name).toBe(true);
      // Vercel Hobby may call at any minute of the scheduled UTC hour: all of
      // that hour is after IST midnight and before the 01:30 mark.
      const utcHour = Number(vercelCron(j)!.split(" ")[1]);
      const istStart = (utcHour * 60 + 330) % 1440;
      expect(istStart + 59, name).toBeLessThan(90);
    }
    for (const dayFor of [censusDayFor, collectionsDayFor]) {
      expect(dayFor(ist("2026-12-01T00:30"))).toBe("2026-11-30");
      expect(dayFor(ist("2026-12-01T00:45"))).toBe("2026-11-30");
      // A late call (or a retry) the same IST day still reports yesterday.
      expect(dayFor(ist("2026-12-01T23:59"))).toBe("2026-11-30");
      // 00:30 IST on 1 Jan is 19:00 UTC on 31 Dec: the day that ended is 31 Dec.
      expect(dayFor(ist("2027-01-01T00:30"))).toBe("2026-12-31");
      expect(dayFor(ist("2026-03-01T00:30"))).toBe("2026-02-28");
    }
    const handlers = read("src/lib/jobs/handlers.ts").replace(/\r\n/g, "\n"); // a Windows checkout has CRLF
    const fn = (name: string) => {
      const at = handlers.indexOf(`async function ${name}(`);
      return handlers.slice(at, handlers.indexOf("\n}\n", at));
    };
    expect(fn("bedCensus")).toMatch(/const day = censusDayFor\(now\);/);
    expect(fn("dayEndCollections")).toMatch(/const day = collectionsDayFor\(now\);/);
    expect(fn("bedCensus")).not.toMatch(/istToday/);
    expect(fn("dayEndCollections")).not.toMatch(/istToday/);
  });

  test("a run still running past the timeout died: 2 minutes on Vercel, 30 on the hospital server", () => {
    expect(runTimeoutMin(true)).toBe(VERCEL_RUN_TIMEOUT_MIN);
    expect(runTimeoutMin(false)).toBe(RUN_TIMEOUT_MIN);
    expect(VERCEL_RUN_TIMEOUT_MIN).toBe(2);
    expect(RUN_TIMEOUT_MIN).toBe(30);
    // Longer than the route's maxDuration, so a live run is never taken over.
    const route = read("src/app/api/cron/jobs/[job]/route.ts");
    const maxDuration = Number(/export const maxDuration = (\d+);/.exec(route)?.[1]);
    expect(VERCEL_RUN_TIMEOUT_MIN * 60).toBeGreaterThan(maxDuration);
    const now = ist("2026-11-30T10:00");
    const run = (minAgo: number, status = "running") => ({ status, startedAt: new Date(now.getTime() - minAgo * 60_000) });
    expect(isStaleRun(run(3), now, true)).toBe(true);
    expect(isStaleRun(run(1), now, true)).toBe(false);
    expect(isStaleRun(run(3), now, false)).toBe(false);
    expect(isStaleRun(run(31), now, false)).toBe(true);
    expect(isStaleRun(run(90, "ok"), now, true)).toBe(false);
    expect(isStaleRun(run(90, "failed"), now, false)).toBe(false);
    expect(read("src/lib/jobs/runner.ts")).toMatch(/runTimeoutMin\(Boolean\(process\.env\.VERCEL\)\)/);
    const page = read("src/app/(app)/background-jobs/page.tsx");
    expect(page).toMatch(/isStaleRun\(run, now, Boolean\(process\.env\.VERCEL\)\)\) return <Badge tone="warn">Did not finish<\/Badge>/);
    expect(page).not.toMatch(/<Badge tone=\{RUN_TONE\[(last|r)\.status\]\}/);
  });

  test("the nightly backup tries 3 times a period at most; its own limit is under the run timeout", () => {
    const now = ist("2026-12-01T03:00");
    const prev = (job: string, attempts: number, status = "failed", minAgo = 10) => ({ job, attempts, status, startedAt: new Date(now.getTime() - minAgo * 60_000) });
    expect(maxAttemptsFor("nightly-backup")).toBe(3);
    expect(maxAttemptsFor("stock-alerts")).toBeNull();
    expect(mayRetry(prev("nightly-backup", 1), now, false)).toBe(true);
    expect(mayRetry(prev("nightly-backup", 2), now, false)).toBe(true);
    expect(mayRetry(prev("nightly-backup", 3), now, false)).toBe(false);
    expect(mayRetry(prev("nightly-backup", 3, "running", 45), now, false)).toBe(false);
    expect(mayRetry(prev("nightly-backup", 1, "running", 10), now, false)).toBe(false);
    expect(mayRetry(prev("nightly-backup", 1, "running", 45), now, false)).toBe(true);
    expect(mayRetry(prev("nightly-backup", 1, "ok"), now, false)).toBe(false);
    // Other jobs retry until they succeed.
    expect(mayRetry(prev("stock-alerts", 12), now, false)).toBe(true);
    expect(BACKUP_TIMEOUT_MIN).toBeLessThan(RUN_TIMEOUT_MIN);
    expect(read("src/lib/jobs/handlers.ts")).toMatch(/spawnSync\([^;]*timeout: BACKUP_TIMEOUT_MIN \* 60_000 \}\)/);
    const runner = read("src/lib/jobs/runner.ts");
    expect(runner).toMatch(/const cap = maxAttemptsFor\(def\.name\);/);
    expect(runner).toMatch(/setWhere: cap === null \? retryable : sql`\$\{retryable\} and \$\{jobRun\.attempts\} < \$\{cap\}`/);
  });

  test("the proposed vercel.json diff lists every Vercel job at its schedule; vercel.json itself is unchanged", () => {
    const readme = read("docs/BACKGROUND_JOBS.md");
    for (const j of JOBS) {
      const line = `{ "path": "/api/cron/jobs/${j.name}", "schedule": "${vercelCron(j)}" }`;
      if (j.vercel) expect(readme, j.name).toContain(line);
      else expect(readme).not.toContain(`/api/cron/jobs/${j.name}"`);
    }
    const config = JSON.parse(read("vercel.json")) as { crons?: { path: string }[] };
    expect(config.crons).toEqual([{ path: "/api/cron/reset-demo", schedule: "30 20 * * *" }]);
  });
});

test.describe("alerts never name a patient and are capped", () => {
  test("cap keeps critical first", () => {
    const a = (severity: AlertDraft["severity"], i: number): AlertDraft => ({ dedupeKey: `k${i}`, audience: { role: "admin" }, severity, text: "x", href: null, ttlHours: 1, refresh: true });
    const list = [...Array.from({ length: 60 }, (_, i) => a("warn", i)), a("critical", 99)];
    const { kept, dropped } = capAlerts(list);
    expect(kept).toHaveLength(MAX_ALERTS_PER_RUN);
    expect(dropped).toBe(11);
    expect(kept[0].severity).toBe("critical");
  });

  test("rupees in Indian grouping", () => {
    expect(inr(0)).toBe("₹0");
    expect(inr(950)).toBe("₹950");
    expect(inr(12500)).toBe("₹12,500");
    expect(inr(1234567)).toBe("₹12,34,567");
    expect(inr(-4000)).toBe("-₹4,000");
  });
});

test.describe("1. overdue doses", () => {
  const now = ist("2026-11-30T10:30");
  const stay = (over: Partial<MarStayInput> = {}): MarStayInput => ({
    admissionId: 1,
    wardId: 3,
    wardName: "General Ward",
    admittedAt: ist("2026-11-29T09:00"),
    dischargedAt: null,
    consultedAt: null,
    lines: [{ id: 11, orderedAt: ist("2026-11-29T09:30"), frequency: "1-0-1", duration: "5 days", stoppedAt: null }],
    recorded: new Set(),
    ...over,
  });

  test("an unrecorded 08:00 dose is overdue at 10:30 (1 h past); last night's 20:00 too", () => {
    const [w] = overdueDosesByWard([stay()], now);
    expect(w).toMatchObject({ wardId: 3, wardName: "General Ward", doses: 2, patients: 1 });
    expect(w.oldestDueAt).toEqual(ist("2026-11-29T20:00"));
    const [alert] = overdueDoseAlerts([w], now);
    expect(alert).toMatchObject({ audience: { role: "nurse" }, severity: "critical", href: "/nurse", refresh: true });
    expect(alert.text).toBe("General Ward: 2 doses for 1 patient more than 1 hour overdue (oldest 14 h)");
    expect(alert.dedupeKey).toBe("overdue-doses:2026-11-30:ward-3");
  });

  test("recorded doses, doses within the hour and stopped lines are not overdue", () => {
    const recorded = new Set([`11@${ist("2026-11-29T20:00").getTime()}`, `11@${ist("2026-11-30T08:00").getTime()}`]);
    expect(overdueDosesByWard([stay({ recorded })], now)).toEqual([]);
    // At 08:59 the 08:00 dose is due, not overdue; only last night's is.
    expect(overdueDosesByWard([stay()], ist("2026-11-30T08:59"))[0].doses).toBe(1);
    const stopped = stay({ lines: [{ id: 11, orderedAt: ist("2026-11-29T09:30"), frequency: "1-0-1", duration: "5 days", stoppedAt: ist("2026-11-29T19:00") }] });
    expect(overdueDosesByWard([stopped], now)).toEqual([]);
  });

  test("the take-home prescription (before the consultation was signed) is off the chart, as the MAR reads it", () => {
    const takeHome = stay({ consultedAt: ist("2026-11-29T09:45") });
    expect(overdueDosesByWard([takeHome], now)).toEqual([]);
  });

  test("SOS lines have no due times; wards are grouped and patients counted", () => {
    expect(overdueDosesByWard([stay({ lines: [{ id: 12, orderedAt: ist("2026-11-29T09:30"), frequency: "SOS", duration: "5 days", stoppedAt: null }] })], now)).toEqual([]);
    const two = overdueDosesByWard([stay(), stay({ admissionId: 2 }), stay({ admissionId: 3, wardId: null, wardName: null })], now);
    expect(two.map((w) => [w.wardName, w.patients, w.doses])).toEqual([
      ["General Ward", 2, 4],
      ["No bed assigned", 1, 2],
    ]);
  });
});

test.describe("2 and 3. maintenance and covers", () => {
  const today = "2026-11-30";

  test("plans overdue and due within 7 days; no ticket raised, the team alerted", () => {
    const due = maintenanceDue(
      [
        { id: 1, nextDue: "2026-11-20", openJobId: null },
        { id: 2, nextDue: "2026-12-05", openJobId: 9 },
        { id: 3, nextDue: "2026-12-25", openJobId: null },
      ],
      today,
    );
    expect(due).toEqual({ overdue: 1, dueSoon: 1, withoutJob: 1 });
    const alerts = maintenanceDueAlerts(due, [4, 7], today);
    expect(alerts.map((a) => a.audience)).toEqual([{ userId: 4 }, { userId: 7 }]);
    expect(alerts[0]).toMatchObject({ severity: "critical", href: "/maintenance", text: "Maintenance: 1 plan overdue, 1 due within 7 days (1 with no job raised)" });
    expect(maintenanceDueAlerts({ overdue: 0, dueSoon: 0, withoutJob: 0 }, [4], today)).toEqual([]);
  });

  test("cover steps 30, 15 and 7, each raised once per step", () => {
    expect([31, 30, 16, 15, 8, 7, 0, -1].map(coverBucket)).toEqual([null, 30, 30, 15, 15, 7, 7, null]);
    const due = coverReminders(
      [
        { id: 1, assetTag: "EQP-0001", name: "ECG machine", status: "in_use", warrantyEnd: "2026-12-30", amcEnd: "2026-12-07" },
        { id: 2, assetTag: "EQP-0002", name: "Ventilator", status: "disposed", warrantyEnd: "2026-12-05", amcEnd: null },
        { id: 3, assetTag: "EQP-0003", name: "Monitor", status: "in_store", warrantyEnd: "2027-03-01", amcEnd: null },
      ],
      today,
    );
    expect(due.map((d) => [d.assetTag, d.kind, d.days, d.bucket])).toEqual([
      ["EQP-0001", "amc", 7, 7],
      ["EQP-0001", "warranty", 30, 30],
    ]);
    const alerts = coverAlerts(due, [4]);
    expect(alerts[0]).toMatchObject({ severity: "critical", refresh: false, href: "/assets/1", dedupeKey: "cover:amc:1:2026-12-07:7:u-4" });
    expect(alerts[0].text).toBe("AMC for EQP-0001 (ECG machine) ends in 7 days, on 7 Dec 2026");
    // A day later, still in the 30-day step: the same key, so no second reminder.
    const tomorrow = coverAlerts(coverReminders([{ id: 1, assetTag: "EQP-0001", name: "ECG machine", status: "in_use", warrantyEnd: "2026-12-30", amcEnd: null }], "2026-12-01"), [4]);
    expect(tomorrow[0].dedupeKey).toBe(alerts[1].dedupeKey);
  });
});

test.describe("4. stuck requests", () => {
  const now = ist("2026-11-30T07:10");
  test(`waiting more than ${STUCK_REQUEST_DAYS} days on one approver; returned ones wait on the raiser`, () => {
    const stuck = stuckRequests(
      [
        { id: 1, status: "pending", currentApproverId: 8, updatedAt: new Date(now.getTime() - 5 * D) },
        { id: 2, status: "pending", currentApproverId: null, updatedAt: new Date(now.getTime() - 4 * D) },
        { id: 3, status: "pending", currentApproverId: 8, updatedAt: new Date(now.getTime() - 3 * D) },
        { id: 4, status: "returned", currentApproverId: null, updatedAt: new Date(now.getTime() - 9 * D) },
      ],
      [
        { id: 7, status: "maintenance_check", currentApprover: null, updatedAt: new Date(now.getTime() - 6 * D) },
        { id: 8, status: "approved", currentApprover: null, updatedAt: new Date(now.getTime() - 9 * D) },
      ],
      now,
    );
    expect(stuck.map((s) => [s.kind, s.id, s.days, s.waitingOn])).toEqual([
      ["dept", 7, 6, "maintenance"],
      ["staff", 1, 5, { userId: 8 }],
      ["staff", 2, 4, "admin"],
    ]);
    const alerts = stuckAlerts(stuck, [4, 5], now);
    expect(alerts.filter((a) => "userId" in a.audience).map((a) => [a.dedupeKey, a.href])).toEqual([
      ["stuck:dept-7:2026-11-30:u-4", "/dept-requests/7"],
      ["stuck:dept-7:2026-11-30:u-5", "/dept-requests/7"],
      ["stuck:staff-1:2026-11-30:u-8", "/requests/1"],
    ]);
    const admin = alerts.filter((a) => "role" in a.audience);
    expect(admin.map((a) => a.text)).toEqual([
      "2 staff requests waiting more than 3 days on one approver (longest 5 days)",
      "1 department request waiting more than 3 days on one approver (longest 6 days)",
    ]);
  });

  test("the job escalates by alert only: the runner and handlers write no request table", () => {
    const code = read("src/lib/jobs/handlers.ts") + read("src/lib/jobs/runner.ts");
    expect(code).not.toMatch(/(update|insert)\((approvalRequest|departmentRequest|maintenanceTicket|approvalRequestStep|departmentRequestStep)\b/);
  });
});

test.describe("5. turnaround", () => {
  const now = ist("2026-11-30T12:05");
  test(`lab past ${LAB_TAT_HOURS} h and radiology past ${RADIOLOGY_TAT_HOURS} h, within the look-back`, () => {
    const lab = lateOrders([{ orderedAt: new Date(now.getTime() - 5 * H) }, { orderedAt: new Date(now.getTime() - 13 * H) }, { orderedAt: new Date(now.getTime() - 8 * D) }], now, LAB_TAT_HOURS);
    expect(lab).toEqual({ late: 1, oldestHours: 13 });
    const rad = lateOrders([{ orderedAt: new Date(now.getTime() - 25 * H) }], now, RADIOLOGY_TAT_HOURS);
    const alerts = turnaroundAlerts(lab, rad, now);
    expect(alerts.map((a) => [a.audience, a.severity, a.text])).toEqual([
      [{ role: "lab" }, "critical", "1 lab order not released within 6 h (oldest 13 h)"],
      [{ role: "radiology" }, "warn", "1 imaging study not reported within 24 h (oldest 25 h)"],
    ]);
    expect(turnaroundAlerts({ late: 0, oldestHours: 0 }, { late: 0, oldestHours: 0 }, now)).toEqual([]);
  });
});

test.describe("6 and 7. census and collections", () => {
  test("census by ward", () => {
    const rows = censusByWard([
      { wardId: 2, wardName: "ICU", status: "occupied" },
      { wardId: 1, wardName: "General Ward", status: "vacant" },
      { wardId: 2, wardName: "ICU", status: "cleaning" },
      { wardId: 2, wardName: "ICU", status: "occupied" },
    ]);
    expect(rows).toEqual([
      { wardId: 1, wardName: "General Ward", total: 1, occupied: 0, vacant: 1, reserved: 0, cleaning: 0, maintenance: 0 },
      { wardId: 2, wardName: "ICU", total: 3, occupied: 2, vacant: 0, reserved: 0, cleaning: 1, maintenance: 0 },
    ]);
  });

  test("collections by mode: cancelled receipts counted, not summed; refunds netted", () => {
    const c = collectionsByMode(
      [
        { mode: "cash", amount: 2000, cancelled: false },
        { mode: "upi", amount: 15500, cancelled: false },
        { mode: "cash", amount: 900, cancelled: true },
      ],
      [{ mode: "cash", amount: 500 }],
    );
    expect(c.byMode.cash).toEqual({ received: 2000, refunded: 500, net: 1500 });
    expect(c).toMatchObject({ received: 17500, refunded: 500, net: 17000, receipts: 2, cancelled: 1 });
    expect(collectionsText(c, "2026-11-30")).toBe("Collections 30 Nov 2026: ₹17,000 net (Cash ₹1,500, UPI ₹15,500), 2 receipts, refunds ₹500");
    const alerts = collectionsAlerts(c, "2026-11-30");
    expect(alerts.map((a) => [a.audience, a.severity])).toEqual([
      [{ role: "billing" }, "info"],
      [{ role: "admin" }, "info"],
    ]);
  });

  test("a billing login's bell receives the day-end collections report (info, in the bell's neutral style)", () => {
    const c = collectionsByMode([{ mode: "card", amount: 4200, cancelled: false }], []);
    const [billing, admin] = collectionsAlerts(c, "2026-11-30");
    expect(BELL_SEVERITIES).toContain("info");
    expect(bellReaches(billing, { id: 41, role: "billing" })).toBe(true);
    expect(bellReaches(admin, { id: 1, role: "admin" })).toBe(true);
    expect(bellReaches(billing, { id: 41, role: "front_desk" })).toBe(false);
    expect(bellReaches(billing, { id: 1, role: "admin" })).toBe(false);
    expect(billing.text).toBe("Collections 30 Nov 2026: ₹4,200 net (Card ₹4,200), 1 receipt");
    // The bell's query reads exactly these severities and hands info to the header as info.
    const bell = read("src/lib/jobs/bell.ts");
    expect(bell).toMatch(/inArray\(jobAlert\.severity, \[\.\.\.BELL_SEVERITIES\]\)/);
    expect(bell).toMatch(/r\.severity === "info" \? "info"/);
    const header = read("src/components/header-menus.tsx");
    expect(header).toMatch(/severity: "critical" \| "warn" \| "info"/);
    expect(header).toMatch(/info \? "bg-info-soft text-info"/);
  });
});

test.describe("8 to 11", () => {
  test("stock: below reorder (a level of 0 never), expiring, ward shortfalls", () => {
    const r = stockReport(
      [
        { id: 1, reorderLevel: 50, onHand: 20, nearExpiryQty: 0 },
        { id: 2, reorderLevel: 0, onHand: 0, nearExpiryQty: 10 },
        { id: 3, reorderLevel: 10, onHand: 10, nearExpiryQty: 0 },
      ],
      [
        { wardId: 1, ward: "General Ward", drugId: 1 },
        { wardId: 1, ward: "General Ward", drugId: 2 },
      ],
    );
    expect(r).toEqual({ belowReorder: 1, expiring: 1, wardShort: [{ wardId: 1, ward: "General Ward", items: 2 }] });
    expect(stockAlerts(r, "2026-11-30").map((a) => [a.audience, a.text])).toEqual([
      [{ role: "pharmacy" }, "1 drug below reorder level"],
      [{ role: "pharmacy" }, "1 drug with stock expiring within 90 days"],
      [{ role: "nurse" }, "General Ward: 2 ward stock items below minimum"],
      [{ role: "pharmacy" }, "2 ward stock items below minimum in 1 ward"],
    ]);
  });

  test("follow-ups due tomorrow in IST, open ones only", () => {
    const now = ist("2026-11-30T16:00");
    expect(istTomorrow(now).day).toBe("2026-12-01");
    const n = followUpsTomorrow(
      [
        { dueOn: ist("2026-12-01T00:00"), status: "recommended" },
        { dueOn: ist("2026-12-01T23:59"), status: "booked" },
        { dueOn: ist("2026-12-01T10:00"), status: "cancelled" },
        { dueOn: ist("2026-12-02T00:00"), status: "recommended" },
        { dueOn: ist("2026-11-30T23:59"), status: "recommended" },
      ],
      now,
    );
    expect(n).toBe(2);
    expect(followUpAlerts(n, now)[0]).toMatchObject({ audience: { role: "front_desk" }, text: "2 follow-ups due tomorrow (1 Dec 2026): call to remind" });
    expect(followUpAlerts(0, now)).toEqual([]);
  });

  test(`insurance: pre-auths over ${PREAUTH_CHASE_HOURS} h, claims over ${CLAIM_CHASE_DAYS} days`, () => {
    const now = ist("2026-11-30T07:20");
    const r = insuranceChase(
      [
        { status: "requested", requestedAt: new Date(now.getTime() - 50 * H) },
        { status: "requested", requestedAt: new Date(now.getTime() - 47 * H) },
        { status: "approved", requestedAt: new Date(now.getTime() - 99 * H) },
      ],
      [
        { status: "queried", submittedAt: new Date(now.getTime() - 40 * D) },
        { status: "settled", submittedAt: new Date(now.getTime() - 90 * D) },
      ],
      now,
    );
    expect(r).toEqual({ preauths: 1, oldestPreauthHours: 50, claims: 1, oldestClaimDays: 40 });
    expect(insuranceAlerts(r, "2026-11-30").map((a) => a.href)).toEqual(["/insurance", "/insurance/claims"]);
  });

  test(`security: logins refused ${FAILED_LOGIN_REPORT_MIN}+ times in the hour reach the administrator`, () => {
    const events = [...Array(5).fill({ targetUserId: 3 }), ...Array(2).fill({ targetUserId: 4 }), ...Array(5).fill({ targetUserId: null })];
    const r = failedLoginReport(events);
    expect(r).toEqual({ flagged: [{ userId: 3, count: 5 }], unknown: 5, total: 12 });
    const [a] = securityAlerts(r, ist("2026-11-30T10:15"));
    expect(a).toMatchObject({ audience: { role: "admin" }, severity: "critical", dedupeKey: "security:2026-11-30T10:r-admin" });
    expect(a.text).toBe("Sign-in: 1 login refused 5 or more times; 5 refusals for usernames that match no login in the last hour");
    expect(securityAlerts(failedLoginReport([{ targetUserId: 3 }]), ist("2026-11-30T10:15"))).toEqual([]);
  });

  test("the sweep deletes sessions only, and nothing else in the job code deletes", () => {
    const code = read("src/lib/jobs/handlers.ts") + read("src/lib/jobs/runner.ts");
    const deletes = [...code.matchAll(/\.delete\((\w+)\)/g)].map((m) => m[1]);
    expect(deletes).toEqual(["session"]);
    expect(code).toMatch(/lt\(session\.expiresAt, now\)/);
  });
});

test.describe("13. audit archive: report only", () => {
  test("cut-off is N calendar months back, clamped to the month's end", () => {
    expect(archiveCutoff(ist("2026-11-30T06:00"), 24)).toBe("2024-11-30");
    expect(archiveCutoff(ist("2026-03-31T06:00"), 1)).toBe("2026-02-28");
    expect(archiveCutoff(ist("2026-01-15T06:00"), 13)).toBe("2024-12-15");
  });
  test("the archive job only counts", () => {
    const handlers = read("src/lib/jobs/handlers.ts").replace(/\r\n/g, "\n"); // a Windows checkout has CRLF
    const fn = handlers.slice(handlers.indexOf("async function auditArchiveReport"), handlers.indexOf("export const HANDLERS"));
    expect(fn).toMatch(/count\(\)/);
    expect(fn).not.toMatch(/delete|update|insert/);
  });
});

test.describe("routes, page and access", () => {
  test("the cron route checks CRON_SECRET first, as the reset does", () => {
    const route = read("src/app/api/cron/jobs/[job]/route.ts");
    const body = route.slice(route.indexOf("export async function GET"));
    expect(body.indexOf("bearerMatches(")).toBeGreaterThan(-1);
    expect(body.indexOf("bearerMatches(")).toBeLessThan(body.indexOf("runJob("));
    expect(route).toMatch(/process\.env\.CRON_SECRET/);
    expect(route).not.toMatch(/console\.\w+\([^)]*CRON_SECRET/);
    expect(bearerMatches("Bearer s3cret-for-tests", "s3cret-for-tests")).toBe(true);
    expect(bearerMatches("Bearer guess", "s3cret-for-tests")).toBe(false);
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
  });

  test("Background Jobs is the administrator's only, in its menu", () => {
    expect(NAV_BY_ROLE.admin.some((i) => i.href === "/background-jobs" && i.label === "Background Jobs" && i.icon === "Timer")).toBe(true);
    for (const role of Object.keys(NAV_BY_ROLE)) expect(canAccess(role, "/background-jobs"), role).toBe(role === "admin");
    expect(read("src/app/(app)/background-jobs/page.tsx")).toMatch(/await requirePageAccess\(\)/);
    expect(read("src/components/nav-icons.ts")).toMatch(/\bTimer,/);
  });

  test("the bell survives the job tables being absent, and a failing job-alert read never fails /api/alerts", () => {
    const bell = read("src/lib/jobs/bell.ts");
    expect(bell).toMatch(/isUndefinedTable\(e\)\) return \[\]/);
    const route = read("src/app/api/alerts/route.ts");
    expect(route).toMatch(/const jobs = await jobNotesOrNone\(user, now\);/);
    const helper = route.slice(route.indexOf("async function jobNotesOrNone"));
    expect(helper).toMatch(/try \{\s*return await jobBellNotes\(user, now\);\s*\} catch \(e\) \{/);
    expect(helper).toMatch(/return \[\];\s*\}\s*\}/);
    // Logs the error code only: never the error object or its message (a query's parameters).
    expect(helper).not.toMatch(/console\.\w+\([^)]*\b(e|err)\b\s*[,)]/);
    expect(helper).not.toMatch(/\.message|failureMessage/);
  });

  test("migration 0034 closes every new table to Supabase's API roles and allows every role as an audience", () => {
    const sql = read("drizzle/0034_background_jobs.sql");
    for (const t of ["job_run", "job_alert", "bed_census_snapshot"]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
      expect(sql).toContain(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON TABLE "${t}" FROM anon, authenticated;`);
      expect(sql).toContain(`REVOKE ALL ON SEQUENCE "${t}_id_seq" FROM anon, authenticated;`);
    }
    // job_alert.audience_role holds an app_user.role: every role there is, and nothing else.
    const roles = sql.match(/"job_alert_role_check" CHECK \("audience_role" IS NULL OR "audience_role" IN \(([^)]*)\)\)/)?.[1];
    expect(roles, "job_alert_role_check").toBeTruthy();
    expect(roles!.split(",").map((r) => r.trim().replace(/^'|'$/g, "")).sort()).toEqual(Object.keys(ROLE_LABEL).sort());
    expect(Object.keys(ROLE_LABEL).sort()).toEqual(Object.keys(NAV_BY_ROLE).sort());
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: { tag: string }[] };
    expect(journal.entries.map((e) => e.tag)).toContain("0034_background_jobs");
    expect(read("drizzle/rollback/0034_background_jobs.down.sql")).toMatch(/DROP TABLE IF EXISTS "job_alert"/);
    expect(fs.existsSync(path.join(REPO, "drizzle-draft")), "the draft lives in the migration now").toBe(false);
  });
});
