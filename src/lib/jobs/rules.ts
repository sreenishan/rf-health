import { EXPIRY_WARNING_DAYS } from "@/app/(app)/pharmacy/_lib/batches";
import { addIsoDays, daysUntil } from "@/lib/assets";
import { PAYMENT_MODES } from "@/lib/db/schema";
import { DUE_SOON_DAYS } from "@/lib/maintenance";
import { OVERDUE_AFTER_MIN, OVERDUE_FLAG_HOURS, dueTimes, istDayKey, istDayStart, marLine } from "@/lib/mar";
import { fmtIsoDate } from "@/lib/staff";

/**
 * Background jobs: the registry and every job's decision, as pure functions
 * of rows already read and an injected `now`. No database, no server import,
 * so tests/jobs-rules.spec.ts reads the same rules the runner
 * (@/lib/jobs/runner) applies, whether it was started by Vercel Cron
 * (GET /api/cron/jobs/<name>) or by the offline runner on a hospital server
 * (npm run jobs -- <name>).
 *
 * Every job:
 *  - runs once per period (its run key: the IST quarter hour, hour, day or
 *    month), recorded as a job_run row whose UNIQUE (job, run_key) makes a
 *    second call in the same period do nothing;
 *  - reads at most JOB_ROW_LIMIT rows of any one kind and raises at most
 *    MAX_ALERTS_PER_RUN alerts;
 *  - never deletes clinical or financial data (the one delete in the set is
 *    expired sessions, which the backup already treats as ephemeral) and
 *    never moves a workflow on: it reports and alerts only;
 *  - writes its alerts to job_alert, which the header bell reads (info in a
 *    neutral style, warn and critical) and the Background Jobs page lists. An alert names no patient:
 *    counts, wards, request numbers and asset tags only.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const IST_OFFSET_MS = 330 * MIN;

/* ── Limits and thresholds (owner may change; see docs/BACKGROUND_JOBS.md) ── */

/** Rows of any one kind a job reads in one run. */
export const JOB_ROW_LIMIT = 1000;
/** Alerts one run raises, at most. */
export const MAX_ALERTS_PER_RUN = 50;
/** A run still marked running after this long is taken to have died, and the next call runs it again (the hospital server's runner). */
export const RUN_TIMEOUT_MIN = 30;
/**
 * The same on Vercel, where the cron route is killed at maxDuration (60 s):
 * a run still "running" after 2 minutes can only have been killed, so the
 * next call in the period takes it over instead of waiting half an hour.
 */
export const VERCEL_RUN_TIMEOUT_MIN = 2;
/** The nightly backup's own time limit: shorter than RUN_TIMEOUT_MIN, so a hung backup is stopped before its run is taken over. */
export const BACKUP_TIMEOUT_MIN = 25;
/**
 * Attempts per period for a job whose failure leaves something behind (the
 * backup's partial folder): after this many it waits for the next period (or
 * --force). Jobs not listed retry on every call until they succeed.
 */
export const MAX_ATTEMPTS: Partial<Record<JobName, number>> = { "nightly-backup": 3 };
/** A request waiting on one approver longer than this many days is escalated (alert only). */
export const STUCK_REQUEST_DAYS = 3;
/** A lab order with no released result this long after it was ordered is late. */
export const LAB_TAT_HOURS = 6;
/** An imaging study not reported this long after it was ordered is late. */
export const RADIOLOGY_TAT_HOURS = 24;
/** Orders older than this are not chased any more (a closed or abandoned visit's order). */
export const TAT_LOOKBACK_DAYS = 7;
/** Warranty and AMC reminders: when the end date is this many days away (or fewer). */
export const COVER_REMINDER_DAYS = [30, 15, 7] as const;
/** Pharmacy batches expiring within this many days (the pharmacy's own near-expiry window). */
export const STOCK_EXPIRY_DAYS = EXPIRY_WARNING_DAYS;
/** A pre-authorisation still awaiting the payer's decision after this many hours is chased. */
export const PREAUTH_CHASE_HOURS = 48;
/** A claim submitted (or queried) and not settled after this many days is chased. */
export const CLAIM_CHASE_DAYS = 30;
/** Refused sign-ins for one login within the last hour that make it a report line. */
export const FAILED_LOGIN_REPORT_MIN = 5;
/** The audit-log archive report counts rows older than this many months. Report only. */
export const AUDIT_ARCHIVE_MONTHS = 24;
/** An overdue dose this long past its due time makes the ward's alert critical. */
export const OVERDUE_DOSE_CRITICAL_HOURS = 4;

/* ── The registry ────────────────────────────────────────────────────────── */

export type Cadence = "quarter_hour" | "hourly" | "daily" | "monthly";

export type JobName =
  | "overdue-doses"
  | "maintenance-due"
  | "cover-reminders"
  | "stuck-requests"
  | "turnaround"
  | "bed-census"
  | "day-end-collections"
  | "stock-alerts"
  | "follow-up-reminders"
  | "insurance-chase"
  | "security-sweep"
  | "nightly-backup"
  | "audit-archive-report";

export type JobDef = {
  name: JobName;
  label: string;
  /** One sentence: what it reads and what it writes. */
  what: string;
  cadence: Cadence;
  /** IST wall-clock time (HH:MM) a daily or monthly job runs at; the minute past the hour for an hourly one. */
  at: string | null;
  /** Runs on Vercel (a cron route). False: the offline runner only (the backup writes local files). */
  vercel: boolean;
};

export const JOBS: readonly JobDef[] = [
  {
    name: "overdue-doses",
    label: "Overdue dose alert",
    what: "Reads open stays' medication charts (MAR); alerts each ward's nurses to doses more than 1 hour overdue.",
    cadence: "quarter_hour",
    at: null,
    vercel: true,
  },
  {
    name: "maintenance-due",
    label: "Maintenance due",
    what: "Reads active preventive and calibration plans; alerts the maintenance team to plans overdue or due within 7 days. Raises no ticket.",
    cadence: "daily",
    at: "07:00",
    vercel: true,
  },
  {
    name: "cover-reminders",
    label: "Warranty and AMC reminders",
    what: "Reads assets' warranty and AMC end dates; reminds the maintenance team at 30, 15 and 7 days before each ends.",
    cadence: "daily",
    at: "07:15",
    vercel: true,
  },
  {
    name: "stuck-requests",
    label: "Stuck request escalation",
    what: `Reads staff and department requests waiting on one approver more than ${STUCK_REQUEST_DAYS} days; alerts that approver and the administrator. Moves no approval.`,
    cadence: "daily",
    at: "07:30",
    vercel: true,
  },
  {
    name: "turnaround",
    label: "Lab and radiology turnaround",
    what: `Reads lab orders not released within ${LAB_TAT_HOURS} h and imaging not reported within ${RADIOLOGY_TAT_HOURS} h; alerts the laboratory and radiology.`,
    cadence: "hourly",
    at: "05",
    vercel: true,
  },
  {
    name: "bed-census",
    label: "Bed census snapshot",
    what: "Just after midnight, reads every bed's state; writes one census row per ward for the day that just ended (bed_census_snapshot).",
    cadence: "daily",
    at: "00:30",
    vercel: true,
  },
  {
    name: "day-end-collections",
    label: "Day-end collections",
    what: "Just after midnight, reads the day that just ended's receipts and refunds; reports collections by payment mode to Accounts and the administrator (read only).",
    cadence: "daily",
    at: "00:45",
    vercel: true,
  },
  {
    name: "stock-alerts",
    label: "Stock alerts",
    what: `Reads pharmacy batches and ward stock; alerts Pharmacy to drugs below reorder level or expiring within ${STOCK_EXPIRY_DAYS} days, and each ward to stock below its minimum.`,
    cadence: "daily",
    at: "07:45",
    vercel: true,
  },
  {
    name: "follow-up-reminders",
    label: "Follow-up reminders",
    what: "Reads open follow-ups due tomorrow; tells the front desk how many to call.",
    cadence: "daily",
    at: "16:00",
    vercel: true,
  },
  {
    name: "insurance-chase",
    label: "Insurance chase",
    what: `Reads pre-authorisations awaiting the payer over ${PREAUTH_CHASE_HOURS} h and claims unsettled over ${CLAIM_CHASE_DAYS} days; alerts Insurance.`,
    cadence: "daily",
    at: "08:00",
    vercel: true,
  },
  {
    name: "security-sweep",
    label: "Session and security sweep",
    what: `Deletes expired sessions (sessions only) and reports logins refused ${FAILED_LOGIN_REPORT_MIN} or more times in the last hour to the administrator.`,
    cadence: "hourly",
    at: "15",
    vercel: true,
  },
  {
    name: "nightly-backup",
    label: "Nightly backup",
    what: "Runs scripts/backup.ts on the hospital server (a folder of JSON files in ./backups). Offline runner only, never on Vercel.",
    cadence: "daily",
    at: "01:00",
    vercel: false,
  },
  {
    name: "audit-archive-report",
    label: "Audit-log archive report",
    what: `Counts audit and security rows older than ${AUDIT_ARCHIVE_MONTHS} months. Report only: nothing is moved or deleted (an owner decision).`,
    cadence: "monthly",
    at: "06:00",
    vercel: true,
  },
];

export function jobByName(name: string): JobDef | undefined {
  return JOBS.find((j) => j.name === name);
}

export const CADENCE_LABEL: Record<Cadence, string> = {
  quarter_hour: "Every 15 minutes",
  hourly: "Hourly",
  daily: "Daily",
  monthly: "Monthly",
};

/** "Daily at 07:00 IST", "Hourly at :05", "Every 15 minutes", "Monthly on the 1st at 06:00 IST". */
export function scheduleText(job: JobDef): string {
  if (job.cadence === "quarter_hour") return "Every 15 minutes";
  if (job.cadence === "hourly") return `Hourly at :${job.at ?? "00"}`;
  if (job.cadence === "daily") return `Daily at ${job.at} IST`;
  return `Monthly on the 1st at ${job.at} IST`;
}

/** IST wall clock of an instant, read off UTC getters. */
function ist(d: Date): Date {
  return new Date(d.getTime() + IST_OFFSET_MS);
}
const two = (n: number) => String(n).padStart(2, "0");

/** Minutes after midnight of "HH:MM", or null. */
function minutesOf(hhmm: string | null): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * The period a run belongs to, in IST: "2026-11-30T10:15" (quarter hour),
 * "2026-11-30T10" (hour), "2026-11-30" (day), "2026-11" (month). A job runs
 * once per run key.
 */
export function runKeyFor(cadence: Cadence, now: Date): string {
  const t = ist(now);
  const day = `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`;
  if (cadence === "monthly") return day.slice(0, 7);
  if (cadence === "daily") return day;
  if (cadence === "hourly") return `${day}T${two(t.getUTCHours())}`;
  return `${day}T${two(t.getUTCHours())}:${two(Math.floor(t.getUTCMinutes() / 15) * 15)}`;
}

/**
 * Is the job due at `now` (the offline runner's `due` mode, called every 15
 * minutes)? Quarter-hourly and hourly jobs always are (the run key keeps them
 * to once a period); a daily job from its IST time on; a monthly job from its
 * time on the 1st on (and on any later day of the month it has not run yet).
 */
export function isDue(job: JobDef, now: Date): boolean {
  if (job.cadence === "quarter_hour" || job.cadence === "hourly") return true;
  const at = minutesOf(job.at) ?? 0;
  const t = ist(now);
  const minute = t.getUTCHours() * 60 + t.getUTCMinutes();
  if (job.cadence === "daily") return minute >= at;
  return t.getUTCDate() > 1 || minute >= at;
}

/** How long a "running" run may last before it is taken to have died: short on Vercel (killed at maxDuration), long on the hospital server. */
export function runTimeoutMin(onVercel: boolean): number {
  return onVercel ? VERCEL_RUN_TIMEOUT_MIN : RUN_TIMEOUT_MIN;
}

/** A run still marked running past the timeout: it died (killed, crashed) and never finished. */
export function isStaleRun(run: { status: string; startedAt: Date }, now: Date, onVercel: boolean): boolean {
  return run.status === "running" && run.startedAt.getTime() < now.getTime() - runTimeoutMin(onVercel) * MIN;
}

/** The job's attempt cap per period, or null (retries until it succeeds). */
export function maxAttemptsFor(job: string): number | null {
  return MAX_ATTEMPTS[job as JobName] ?? null;
}

/**
 * May a call take over the period's earlier run? Only when it failed or died
 * (stale), and the job's attempt cap is not used up. The runner's claim
 * (ON CONFLICT ... WHERE) is this predicate in SQL.
 */
export function mayRetry(prev: { job: string; status: string; startedAt: Date; attempts: number }, now: Date, onVercel: boolean): boolean {
  const cap = maxAttemptsFor(prev.job);
  if (cap !== null && prev.attempts >= cap) return false;
  return prev.status === "failed" || isStaleRun(prev, now, onVercel);
}

/**
 * The job's Vercel Cron schedule (UTC, as vercel.json takes it), or null for
 * an offline-only job. A daily or monthly job's IST time is moved back 5 h 30.
 */
export function vercelCron(job: JobDef): string | null {
  if (!job.vercel) return null;
  if (job.cadence === "quarter_hour") return "*/15 * * * *";
  if (job.cadence === "hourly") return `${Number(job.at ?? "0")} * * * *`;
  const at = minutesOf(job.at) ?? 0;
  const utc = (at - 330 + 1440) % 1440;
  const [h, m] = [Math.floor(utc / 60), utc % 60];
  if (job.cadence === "daily") return `${m} ${h} * * *`;
  // Monthly: kept at or after 05:30 IST so the UTC day is the 1st too.
  return `${m} ${h} 1 * *`;
}

/** The job's offline schedule, as a crontab line's time fields in IST (the hospital server's clock). */
export function offlineCron(job: JobDef): string {
  if (job.cadence === "quarter_hour") return "*/15 * * * *";
  if (job.cadence === "hourly") return `${Number(job.at ?? "0")} * * * *`;
  const at = minutesOf(job.at) ?? 0;
  const [h, m] = [Math.floor(at / 60), at % 60];
  return job.cadence === "daily" ? `${m} ${h} * * *` : `${m} ${h} 1 * *`;
}

/* ── Alerts ──────────────────────────────────────────────────────────────── */

export type AlertSeverity = "info" | "warn" | "critical";
export type AlertAudience = { role: string } | { userId: number };

export type AlertDraft = {
  dedupeKey: string;
  audience: AlertAudience;
  severity: AlertSeverity;
  /** No patient names: counts, wards, request numbers, asset tags. */
  text: string;
  href: string | null;
  /** Shown for this long after it was raised (or last refreshed). */
  ttlHours: number;
  /** true: a later run with the same key updates it (and keeps it showing); false: raised once, left as it is. */
  refresh: boolean;
};

/** The audience as part of a dedupe key. */
export function audienceKey(a: AlertAudience): string {
  return "role" in a ? `r-${a.role}` : `u-${a.userId}`;
}

/** Caps a run's alerts at MAX_ALERTS_PER_RUN, critical first, and says how many were left out. */
export function capAlerts(alerts: AlertDraft[], max = MAX_ALERTS_PER_RUN): { kept: AlertDraft[]; dropped: number } {
  const rank: Record<AlertSeverity, number> = { critical: 0, warn: 1, info: 2 };
  const sorted = [...alerts].sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { kept: sorted.slice(0, max), dropped: Math.max(0, sorted.length - max) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "₹12,500": Indian grouping, whole rupees. */
export function inr(n: number): string {
  const sign = n < 0 ? "-" : "";
  const s = String(Math.abs(Math.trunc(n)));
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}₹${rest ? `${rest},${last3}` : last3}`;
}

/* ── 1. Overdue doses (MAR) ──────────────────────────────────────────────── */

export type MarStayInput = {
  admissionId: number;
  wardId: number | null;
  wardName: string | null;
  admittedAt: Date;
  dischargedAt: Date | null;
  /** The visit's OPD consultation signed at (consultedAt in @/lib/mar-data), or null. */
  consultedAt: Date | null;
  lines: { id: number; orderedAt: Date; frequency: string; duration: string; stoppedAt: Date | null }[];
  /** Scheduled doses already recorded, as `${prescriptionId}@${dueAt ms}`. */
  recorded: ReadonlySet<string>;
};

export type WardOverdue = { wardId: number | null; wardName: string; doses: number; patients: number; oldestDueAt: Date };

/**
 * Doses overdue now, by ward: exactly the chart's own reading (marChart's
 * overdue list): a scheduled or STAT dose due between OVERDUE_FLAG_HOURS and
 * OVERDUE_AFTER_MIN ago with no record, on a chart line (marLine).
 */
export function overdueDosesByWard(stays: readonly MarStayInput[], now: Date): WardOverdue[] {
  const from = new Date(now.getTime() - OVERDUE_FLAG_HOURS * HOUR);
  const to = new Date(now.getTime() - OVERDUE_AFTER_MIN * MIN + 1);
  const byWard = new Map<string, WardOverdue>();
  for (const s of stays) {
    const stay = { admittedAt: s.admittedAt, dischargedAt: s.dischargedAt };
    let doses = 0;
    let oldest: number | null = null;
    for (const line of s.lines) {
      if (!marLine(line, stay, s.consultedAt)) continue;
      for (const dueAt of dueTimes(line, stay, line.stoppedAt, from, to)) {
        if (s.recorded.has(`${line.id}@${dueAt.getTime()}`)) continue;
        doses++;
        oldest = oldest === null ? dueAt.getTime() : Math.min(oldest, dueAt.getTime());
      }
    }
    if (doses === 0 || oldest === null) continue;
    const key = String(s.wardId ?? "none");
    const w = byWard.get(key) ?? { wardId: s.wardId, wardName: s.wardName ?? "No bed assigned", doses: 0, patients: 0, oldestDueAt: new Date(oldest) };
    w.doses += doses;
    w.patients += 1;
    if (oldest < w.oldestDueAt.getTime()) w.oldestDueAt = new Date(oldest);
    byWard.set(key, w);
  }
  return [...byWard.values()].sort((a, b) => a.wardName.localeCompare(b.wardName));
}

export function overdueDoseAlerts(wards: readonly WardOverdue[], now: Date): AlertDraft[] {
  const day = istDayKey(now);
  return wards.map((w) => {
    const hours = Math.floor((now.getTime() - w.oldestDueAt.getTime()) / HOUR);
    return {
      dedupeKey: `overdue-doses:${day}:ward-${w.wardId ?? "none"}`,
      audience: { role: "nurse" },
      severity: hours >= OVERDUE_DOSE_CRITICAL_HOURS ? "critical" : "warn",
      text: `${w.wardName}: ${plural(w.doses, "dose")} for ${plural(w.patients, "patient")} more than 1 hour overdue (oldest ${hours} h)`,
      href: "/nurse",
      ttlHours: 0.5,
      refresh: true,
    } satisfies AlertDraft;
  });
}

/* ── 2. Maintenance due ──────────────────────────────────────────────────── */

export type PlanInput = { id: number; nextDue: string; openJobId: number | null };
export type MaintenanceDue = { overdue: number; dueSoon: number; withoutJob: number };

/** Active plans on held equipment (as duePlans reads them): overdue (before today) and due within DUE_SOON_DAYS. */
export function maintenanceDue(plans: readonly PlanInput[], today: string, soonDays = DUE_SOON_DAYS): MaintenanceDue {
  let overdue = 0;
  let dueSoon = 0;
  let withoutJob = 0;
  for (const p of plans) {
    const d = daysUntil(p.nextDue, today);
    if (d === null || d > soonDays) continue;
    if (d < 0) overdue++;
    else dueSoon++;
    if (p.openJobId === null) withoutJob++;
  }
  return { overdue, dueSoon, withoutJob };
}

export function maintenanceDueAlerts(due: MaintenanceDue, team: readonly number[], today: string): AlertDraft[] {
  if (due.overdue + due.dueSoon === 0) return [];
  const parts = [due.overdue ? `${plural(due.overdue, "plan")} overdue` : null, due.dueSoon ? `${due.dueSoon} due within ${DUE_SOON_DAYS} days` : null].filter(Boolean);
  const text = `Maintenance: ${parts.join(", ")}${due.withoutJob ? ` (${due.withoutJob} with no job raised)` : ""}`;
  return team.map((userId) => ({
    dedupeKey: `maintenance-due:${today}:u-${userId}`,
    audience: { userId },
    severity: due.overdue ? "critical" : "warn",
    text,
    href: "/maintenance",
    ttlHours: 26,
    refresh: true,
  }));
}

/* ── 3. Warranty and AMC reminders ───────────────────────────────────────── */

/** The reminder step a cover ending in `days` falls in: 7, 15 or 30 (the nearest step at or above), or null. */
export function coverBucket(days: number | null): 7 | 15 | 30 | null {
  if (days === null || days < 0) return null;
  for (const b of [...COVER_REMINDER_DAYS].sort((x, y) => x - y)) if (days <= b) return b as 7 | 15 | 30;
  return null;
}

export type CoverAssetInput = { id: number; assetTag: string; name: string; status: string; warrantyEnd: string | null; amcEnd: string | null };
export type CoverDue = { assetId: number; assetTag: string; name: string; kind: "warranty" | "amc"; date: string; days: number; bucket: 7 | 15 | 30 };

/**
 * Each warranty or AMC ending within 30 days on equipment still held. Each
 * reminder is keyed by its step, so it is raised once at 30 days, once at 15
 * and once at 7 (a run missed on the exact day still raises the step's
 * reminder the next day).
 */
export function coverReminders(assets: readonly CoverAssetInput[], today: string): CoverDue[] {
  const out: CoverDue[] = [];
  for (const a of assets) {
    if (a.status === "disposed") continue;
    for (const kind of ["warranty", "amc"] as const) {
      const date = kind === "warranty" ? a.warrantyEnd : a.amcEnd;
      const days = daysUntil(date, today);
      const bucket = coverBucket(days);
      if (!date || days === null || !bucket) continue;
      out.push({ assetId: a.id, assetTag: a.assetTag, name: a.name, kind, date, days, bucket });
    }
  }
  return out.sort((x, y) => x.days - y.days || x.assetTag.localeCompare(y.assetTag));
}

export function coverAlerts(due: readonly CoverDue[], team: readonly number[]): AlertDraft[] {
  const out: AlertDraft[] = [];
  for (const c of due) {
    const what = c.kind === "amc" ? "AMC" : "Warranty";
    const when = c.days === 0 ? "ends today" : c.days === 1 ? "ends tomorrow" : `ends in ${c.days} days`;
    for (const userId of team)
      out.push({
        dedupeKey: `cover:${c.kind}:${c.assetId}:${c.date}:${c.bucket}:u-${userId}`,
        audience: { userId },
        severity: c.bucket === 7 ? "critical" : "warn",
        text: `${what} for ${c.assetTag} (${c.name}) ${when}, on ${fmtIsoDate(c.date)}`,
        href: `/assets/${c.assetId}`,
        ttlHours: 72,
        refresh: false,
      });
  }
  return out;
}

/* ── 4. Stuck requests ───────────────────────────────────────────────────── */

export type StaffRequestInput = { id: number; status: string; currentApproverId: number | null; updatedAt: Date };
export type DeptRequestInput = { id: number; status: string; currentApprover: number | null; updatedAt: Date };

export type StuckRequest = {
  kind: "staff" | "dept";
  id: number;
  /** A login, the administrator, or the maintenance team (a replacement's check). */
  waitingOn: { userId: number } | "admin" | "maintenance";
  days: number;
};

/** Whole days since `since`. */
export function daysWaiting(since: Date, now: Date): number {
  return Math.floor((now.getTime() - since.getTime()) / DAY);
}

/**
 * Requests waiting on one approver more than `days` days since they last
 * moved (`updatedAt`, set by every step). A staff request is pending on
 * `currentApproverId` (null: the administrator); a department request is
 * pending on `currentApprover` (null: the administrator) or in its
 * maintenance check. Returned requests wait on the raiser and are not stuck.
 */
export function stuckRequests(
  staff: readonly StaffRequestInput[],
  dept: readonly DeptRequestInput[],
  now: Date,
  days = STUCK_REQUEST_DAYS,
): StuckRequest[] {
  const out: StuckRequest[] = [];
  for (const r of staff) {
    if (r.status !== "pending") continue;
    const d = daysWaiting(r.updatedAt, now);
    if (d <= days) continue;
    out.push({ kind: "staff", id: r.id, waitingOn: r.currentApproverId === null ? "admin" : { userId: r.currentApproverId }, days: d });
  }
  for (const r of dept) {
    if (r.status !== "pending" && r.status !== "maintenance_check") continue;
    const d = daysWaiting(r.updatedAt, now);
    if (d <= days) continue;
    const waitingOn = r.status === "maintenance_check" ? "maintenance" : r.currentApprover === null ? "admin" : { userId: r.currentApprover };
    out.push({ kind: "dept", id: r.id, waitingOn, days: d });
  }
  return out.sort((a, b) => b.days - a.days || a.id - b.id);
}

/**
 * The approver it waits on (a login, or each of the maintenance team) hears
 * of each request; the administrator gets one line per kind with the count.
 * Nothing is re-routed: escalating an approval is a workflow change for the owner.
 */
export function stuckAlerts(stuck: readonly StuckRequest[], team: readonly number[], now: Date, days = STUCK_REQUEST_DAYS): AlertDraft[] {
  const day = istDayKey(now);
  const out: AlertDraft[] = [];
  for (const s of stuck) {
    const label = s.kind === "staff" ? `Staff request #${s.id}` : `Department request #${s.id}`;
    const href = s.kind === "staff" ? `/requests/${s.id}` : `/dept-requests/${s.id}`;
    const users = s.waitingOn === "maintenance" ? team : s.waitingOn === "admin" ? [] : [s.waitingOn.userId];
    for (const userId of users)
      out.push({
        dedupeKey: `stuck:${s.kind}-${s.id}:${day}:u-${userId}`,
        audience: { userId },
        severity: "warn",
        text: `${label} has waited ${s.days} days for your ${s.waitingOn === "maintenance" ? "maintenance check" : "decision"}`,
        href,
        ttlHours: 26,
        refresh: true,
      });
  }
  for (const kind of ["staff", "dept"] as const) {
    const mine = stuck.filter((s) => s.kind === kind);
    if (mine.length === 0) continue;
    out.push({
      dedupeKey: `stuck:${kind}:${day}:r-admin`,
      audience: { role: "admin" },
      severity: "warn",
      text: `${plural(mine.length, kind === "staff" ? "staff request" : "department request")} waiting more than ${days} days on one approver (longest ${mine[0].days} days)`,
      href: kind === "staff" ? "/staff-requests" : "/all-department-requests",
      ttlHours: 26,
      refresh: true,
    });
  }
  return out;
}

/* ── 5. Lab and radiology turnaround ─────────────────────────────────────── */

export type Turnaround = { late: number; oldestHours: number };

/** Orders past `tatHours` and within the look-back, not yet reported (the caller passes only unreported ones). */
export function lateOrders(orders: readonly { orderedAt: Date }[], now: Date, tatHours: number, lookbackDays = TAT_LOOKBACK_DAYS): Turnaround {
  let late = 0;
  let oldest = 0;
  for (const o of orders) {
    const age = now.getTime() - o.orderedAt.getTime();
    if (age < tatHours * HOUR || age > lookbackDays * DAY) continue;
    late++;
    oldest = Math.max(oldest, Math.floor(age / HOUR));
  }
  return { late, oldestHours: oldest };
}

export function turnaroundAlerts(lab: Turnaround, rad: Turnaround, now: Date): AlertDraft[] {
  const day = istDayKey(now);
  const out: AlertDraft[] = [];
  if (lab.late)
    out.push({
      dedupeKey: `tat:lab:${day}`,
      audience: { role: "lab" },
      severity: lab.oldestHours >= 2 * LAB_TAT_HOURS ? "critical" : "warn",
      text: `${plural(lab.late, "lab order")} not released within ${LAB_TAT_HOURS} h (oldest ${lab.oldestHours} h)`,
      href: "/lab",
      ttlHours: 2,
      refresh: true,
    });
  if (rad.late)
    out.push({
      dedupeKey: `tat:radiology:${day}`,
      audience: { role: "radiology" },
      severity: rad.oldestHours >= 2 * RADIOLOGY_TAT_HOURS ? "critical" : "warn",
      text: `${plural(rad.late, "imaging study", "imaging studies")} not reported within ${RADIOLOGY_TAT_HOURS} h (oldest ${rad.oldestHours} h)`,
      href: "/radiology",
      ttlHours: 2,
      refresh: true,
    });
  return out;
}

/* ── 6. Bed census ───────────────────────────────────────────────────────── */

export const BED_STATES = ["occupied", "vacant", "reserved", "cleaning", "maintenance"] as const;
export type CensusRow = { wardId: number; wardName: string; total: number } & Record<(typeof BED_STATES)[number], number>;

/** One row per ward: its beds in each state. A state outside the list counts in the total only. */
export function censusByWard(beds: readonly { wardId: number; wardName: string; status: string }[]): CensusRow[] {
  const out = new Map<number, CensusRow>();
  for (const b of beds) {
    const row = out.get(b.wardId) ?? { wardId: b.wardId, wardName: b.wardName, total: 0, occupied: 0, vacant: 0, reserved: 0, cleaning: 0, maintenance: 0 };
    row.total++;
    if ((BED_STATES as readonly string[]).includes(b.status)) row[b.status as (typeof BED_STATES)[number]]++;
    out.set(b.wardId, row);
  }
  return [...out.values()].sort((a, b) => a.wardName.localeCompare(b.wardName));
}

/* ── 7. Day-end collections ──────────────────────────────────────────────── */

export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const MODE_LABEL: Record<PaymentMode, string> = { cash: "Cash", card: "Card", upi: "UPI", bank_transfer: "Bank transfer" };
export type Collections = {
  byMode: Record<PaymentMode, { received: number; refunded: number; net: number }>;
  received: number;
  refunded: number;
  net: number;
  receipts: number;
  cancelled: number;
};

/** The day's money by mode: receipts not cancelled, less refunds. A cancelled receipt is counted, not summed. */
export function collectionsByMode(
  receipts: readonly { mode: string; amount: number; cancelled: boolean }[],
  refunds: readonly { mode: string; amount: number }[],
): Collections {
  const byMode = Object.fromEntries(PAYMENT_MODES.map((m) => [m, { received: 0, refunded: 0, net: 0 }])) as Collections["byMode"];
  let count = 0;
  let cancelled = 0;
  for (const r of receipts) {
    if (r.cancelled) {
      cancelled++;
      continue;
    }
    count++;
    if (r.mode in byMode) byMode[r.mode as PaymentMode].received += r.amount;
  }
  for (const r of refunds) if (r.mode in byMode) byMode[r.mode as PaymentMode].refunded += r.amount;
  let received = 0;
  let refunded = 0;
  for (const m of PAYMENT_MODES) {
    byMode[m].net = byMode[m].received - byMode[m].refunded;
    received += byMode[m].received;
    refunded += byMode[m].refunded;
  }
  return { byMode, received, refunded, net: received - refunded, receipts: count, cancelled };
}

/** "Collections 30 Nov 2026: ₹48,200 net (Cash ₹20,000, UPI ₹28,200), 14 receipts". */
export function collectionsText(c: Collections, day: string): string {
  const modes = PAYMENT_MODES.filter((m) => c.byMode[m].received || c.byMode[m].refunded).map((m) => `${MODE_LABEL[m]} ${inr(c.byMode[m].net)}`);
  return `Collections ${fmtIsoDate(day)}: ${inr(c.net)} net${modes.length ? ` (${modes.join(", ")})` : ""}, ${plural(c.receipts, "receipt")}${c.refunded ? `, refunds ${inr(c.refunded)}` : ""}`;
}

/**
 * Accounts (billing) and the administrator read the day's report. It stays
 * "info" (a report, not something wrong): the bell shows info alerts too, in
 * a neutral style (@/lib/jobs/bell, BELL_SEVERITIES).
 */
export function collectionsAlerts(c: Collections, day: string): AlertDraft[] {
  return ["billing", "admin"].map((role) => ({
    dedupeKey: `collections:${day}:r-${role}`,
    audience: { role },
    severity: "info",
    text: collectionsText(c, day),
    href: "/billing/collections",
    ttlHours: 24,
    refresh: true,
  }));
}

/* ── 8. Stock alerts ─────────────────────────────────────────────────────── */

export type DrugStockInput = { id: number; reorderLevel: number; onHand: number; nearExpiryQty: number };
export type WardShortInput = { wardId: number; ward: string; drugId: number };
export type StockReport = { belowReorder: number; expiring: number; wardShort: { wardId: number; ward: string; items: number }[] };

/** As the Inventory Overview reads it: in-date stock under the reorder level (a level of 0 is never under), and in-date stock near expiry. */
export function stockReport(drugs: readonly DrugStockInput[], wardShort: readonly WardShortInput[]): StockReport {
  const byWard = new Map<number, { wardId: number; ward: string; items: number }>();
  for (const w of wardShort) {
    const row = byWard.get(w.wardId) ?? { wardId: w.wardId, ward: w.ward, items: 0 };
    row.items++;
    byWard.set(w.wardId, row);
  }
  return {
    belowReorder: drugs.filter((d) => d.reorderLevel > 0 && d.onHand < d.reorderLevel).length,
    expiring: drugs.filter((d) => d.nearExpiryQty > 0).length,
    wardShort: [...byWard.values()].sort((a, b) => a.ward.localeCompare(b.ward)),
  };
}

export function stockAlerts(r: StockReport, today: string): AlertDraft[] {
  const out: AlertDraft[] = [];
  const base = { ttlHours: 26, refresh: true } as const;
  if (r.belowReorder)
    out.push({ ...base, dedupeKey: `stock:reorder:${today}`, audience: { role: "pharmacy" }, severity: "warn", text: `${plural(r.belowReorder, "drug")} below reorder level`, href: "/pharmacy/stock" });
  if (r.expiring)
    out.push({ ...base, dedupeKey: `stock:expiry:${today}`, audience: { role: "pharmacy" }, severity: "warn", text: `${plural(r.expiring, "drug")} with stock expiring within ${STOCK_EXPIRY_DAYS} days`, href: "/pharmacy/stock" });
  for (const w of r.wardShort)
    out.push({ ...base, dedupeKey: `stock:ward-${w.wardId}:${today}`, audience: { role: "nurse" }, severity: "warn", text: `${w.ward}: ${plural(w.items, "ward stock item")} below minimum`, href: "/ward-stock" });
  const short = r.wardShort.reduce((n, w) => n + w.items, 0);
  if (short)
    out.push({ ...base, dedupeKey: `stock:wards:${today}`, audience: { role: "pharmacy" }, severity: "warn", text: `${plural(short, "ward stock item")} below minimum in ${plural(r.wardShort.length, "ward")}`, href: "/ward-stock" });
  return out;
}

/* ── 9. Follow-up reminders ──────────────────────────────────────────────── */

/** Tomorrow in IST: [start, end) and its yyyy-mm-dd. */
export function istTomorrow(now: Date): { day: string; start: Date; end: Date } {
  const today = istDayStart(istDayKey(now))!;
  const start = new Date(today.getTime() + DAY);
  return { day: istDayKey(start), start, end: new Date(start.getTime() + DAY) };
}

/** Open follow-ups (recommended or booked) due on the IST day after `now`. */
export function followUpsTomorrow(rows: readonly { dueOn: Date; status: string }[], now: Date): number {
  const { start, end } = istTomorrow(now);
  return rows.filter((r) => (r.status === "recommended" || r.status === "booked") && r.dueOn >= start && r.dueOn < end).length;
}

export function followUpAlerts(count: number, now: Date): AlertDraft[] {
  if (!count) return [];
  const { day } = istTomorrow(now);
  return [
    {
      dedupeKey: `follow-ups:${day}:r-front_desk`,
      audience: { role: "front_desk" },
      severity: "warn",
      text: `${plural(count, "follow-up")} due tomorrow (${fmtIsoDate(day)}): call to remind`,
      href: "/follow-ups?view=week",
      ttlHours: 20,
      refresh: true,
    },
  ];
}

/* ── 10. Insurance chase ─────────────────────────────────────────────────── */

export type InsuranceChase = { preauths: number; oldestPreauthHours: number; claims: number; oldestClaimDays: number };

/** Pre-authorisations still requested after PREAUTH_CHASE_HOURS; claims submitted or queried after CLAIM_CHASE_DAYS. */
export function insuranceChase(
  preauths: readonly { status: string; requestedAt: Date }[],
  claims: readonly { status: string; submittedAt: Date }[],
  now: Date,
): InsuranceChase {
  let p = 0;
  let pOld = 0;
  for (const r of preauths) {
    if (r.status !== "requested") continue;
    const h = Math.floor((now.getTime() - r.requestedAt.getTime()) / HOUR);
    if (h < PREAUTH_CHASE_HOURS) continue;
    p++;
    pOld = Math.max(pOld, h);
  }
  let c = 0;
  let cOld = 0;
  for (const r of claims) {
    if (r.status !== "submitted" && r.status !== "queried") continue;
    const d = daysWaiting(r.submittedAt, now);
    if (d < CLAIM_CHASE_DAYS) continue;
    c++;
    cOld = Math.max(cOld, d);
  }
  return { preauths: p, oldestPreauthHours: pOld, claims: c, oldestClaimDays: cOld };
}

export function insuranceAlerts(r: InsuranceChase, today: string): AlertDraft[] {
  const out: AlertDraft[] = [];
  if (r.preauths)
    out.push({
      dedupeKey: `insurance:preauth:${today}`,
      audience: { role: "insurance" },
      severity: "warn",
      text: `${plural(r.preauths, "pre-authorisation")} awaiting the payer over ${PREAUTH_CHASE_HOURS} h (oldest ${Math.floor(r.oldestPreauthHours / 24)} days)`,
      href: "/insurance",
      ttlHours: 26,
      refresh: true,
    });
  if (r.claims)
    out.push({
      dedupeKey: `insurance:claims:${today}`,
      audience: { role: "insurance" },
      severity: "warn",
      text: `${plural(r.claims, "claim")} unsettled over ${CLAIM_CHASE_DAYS} days (oldest ${r.oldestClaimDays} days)`,
      href: "/insurance/claims",
      ttlHours: 26,
      refresh: true,
    });
  return out;
}

/* ── 11. Security sweep ──────────────────────────────────────────────────── */

export type FailedLogins = { flagged: { userId: number; count: number }[]; unknown: number; total: number };

/** Refused sign-ins (security events "sign_in.refused") in the window, by login; null = a username matching no login. */
export function failedLoginReport(events: readonly { targetUserId: number | null }[], min = FAILED_LOGIN_REPORT_MIN): FailedLogins {
  const by = new Map<number, number>();
  let unknown = 0;
  for (const e of events) {
    if (e.targetUserId === null) unknown++;
    else by.set(e.targetUserId, (by.get(e.targetUserId) ?? 0) + 1);
  }
  const flagged = [...by.entries()].filter(([, n]) => n >= min).map(([userId, count]) => ({ userId, count })).sort((a, b) => b.count - a.count || a.userId - b.userId);
  return { flagged, unknown, total: events.length };
}

export function securityAlerts(r: FailedLogins, now: Date, min = FAILED_LOGIN_REPORT_MIN): AlertDraft[] {
  if (r.flagged.length === 0 && r.unknown < min) return [];
  const parts = [
    r.flagged.length ? `${plural(r.flagged.length, "login")} refused ${min} or more times` : null,
    r.unknown >= min ? `${r.unknown} refusals for usernames that match no login` : null,
  ].filter(Boolean);
  return [
    {
      dedupeKey: `security:${runKeyFor("hourly", now)}:r-admin`,
      audience: { role: "admin" },
      severity: "critical",
      text: `Sign-in: ${parts.join("; ")} in the last hour`,
      href: "/audit?view=security",
      ttlHours: 6,
      refresh: true,
    },
  ];
}

/* ── 13. Audit-log archive report ────────────────────────────────────────── */

/** The cut-off date of the archive report: `months` calendar months before today (IST), as yyyy-mm-dd. */
export function archiveCutoff(now: Date, months = AUDIT_ARCHIVE_MONTHS): string {
  const [y, m, d] = istDayKey(now).split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${two(mm)}-${two(Math.min(d, last))}`;
}

export function archiveText(counts: { audit: number; security: number }, cutoff: string): string {
  return `Archive report: ${counts.audit} audit rows and ${counts.security} security events are older than ${fmtIsoDate(cutoff)}. Nothing was moved or deleted (owner decision pending).`;
}

/* ── Shared ──────────────────────────────────────────────────────────────── */

/** The IST day before `now`'s, yyyy-mm-dd: the day that just ended, for a job run just after midnight. */
export function istYesterday(now: Date): string {
  return addIsoDays(istDayKey(now), -1);
}

/** The day the bed census (run just after midnight) records: the day that just ended. */
export function censusDayFor(now: Date): string {
  return istYesterday(now);
}

/** The day the day-end collections (run just after midnight) report: the day that just ended. */
export function collectionsDayFor(now: Date): string {
  return istYesterday(now);
}

/**
 * The severities the header bell shows. All three: an info alert (the
 * day-end collections report) shows in a neutral style, warn and critical as
 * before.
 */
export const BELL_SEVERITIES: readonly AlertSeverity[] = ["critical", "warn", "info"];

/** Does an alert reach this login's bell (its role, or the login itself, and a severity the bell shows)? The bell's query, as a predicate. */
export function bellReaches(alert: { audience: AlertAudience; severity: AlertSeverity }, user: { id: number; role: string }): boolean {
  if (!BELL_SEVERITIES.includes(alert.severity)) return false;
  return "role" in alert.audience ? alert.audience.role === user.role : alert.audience.userId === user.id;
}

/** Today in IST, yyyy-mm-dd. */
export function istToday(now: Date): string {
  return istDayKey(now);
}

/** The IST day's [start, end). */
export function istDayRange(day: string): { start: Date; end: Date } {
  const start = istDayStart(day)!;
  return { start, end: new Date(start.getTime() + DAY) };
}

export { addIsoDays };
