import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, jobAlert, jobRun } from "@/lib/db";
import { failureMessage, isUndefinedTable } from "@/lib/db/errors";
import { HANDLERS } from "@/lib/jobs/handlers";
import { capAlerts, jobByName, maxAttemptsFor, runKeyFor, runTimeoutMin, type AlertDraft, type JobName } from "@/lib/jobs/rules";

/**
 * Runs one background job, the same way from Vercel Cron (GET
 * /api/cron/jobs/<name>) and from the offline runner (scripts/jobs.ts):
 *
 *  1. claims the period: INSERT a job_run row for (job, run key) ON CONFLICT
 *     takes it over only when the earlier attempt failed or has been
 *     running past runTimeoutMin (2 minutes on Vercel, whose route is killed
 *     at 60 s; 30 on the hospital server), and the job's attempt cap
 *     (MAX_ATTEMPTS: the backup's 3) is not used up (mayRetry, in SQL).
 *     Otherwise the period is already done (or under way, or out of
 *     attempts) and nothing runs: a second call is a no-op;
 *  2. runs the job's handler (@/lib/jobs/handlers);
 *  3. writes its alerts (capped) to job_alert by dedupe key, and closes the
 *     run with its one-line summary, or as failed with the error's message
 *     (no query parameters: failureMessage).
 *
 * Prints one line per call: `[jobs] <name> <run key> <outcome>: <summary>`.
 * Until migration 0034 is applied the claim meets a missing
 * table and the answer is "not-set-up": nothing ran.
 */

export type Trigger = "cron" | "cli" | "forced";
export type RunOutcome = "ran" | "skipped" | "failed" | "not-set-up" | "unknown-job" | "offline-only";
export type RunReport = { job: string; runKey: string | null; outcome: RunOutcome; summary: string; alerts: number; ms: number };

const MS_HOUR = 3_600_000;

export async function runJob(name: string, opts: { trigger: Trigger; now?: Date; onVercel?: boolean } = { trigger: "cli" }): Promise<RunReport> {
  const t0 = Date.now();
  const now = opts.now ?? new Date();
  const def = jobByName(name);
  const report = (r: Omit<RunReport, "job" | "ms">): RunReport => {
    const out = { job: name, ms: Date.now() - t0, ...r };
    const line = `[jobs] ${name} ${out.runKey ?? "-"} ${out.outcome}: ${out.summary}${out.alerts ? ` (${out.alerts} alerts)` : ""} in ${out.ms} ms`;
    if (out.outcome === "failed" || out.outcome === "not-set-up") console.error(line);
    else console.warn(line);
    return out;
  };
  if (!def) return report({ runKey: null, outcome: "unknown-job", summary: "No such job.", alerts: 0 });
  if (!def.vercel && opts.onVercel) return report({ runKey: null, outcome: "offline-only", summary: "Runs on the hospital server's offline runner only.", alerts: 0 });

  const period = runKeyFor(def.cadence, now);
  // --force runs again within the period under its own key; alerts still dedupe.
  const runKey = opts.trigger === "forced" ? `${period}#forced-${now.getTime()}` : period;

  const staleBefore = new Date(now.getTime() - runTimeoutMin(Boolean(process.env.VERCEL)) * 60_000);
  const cap = maxAttemptsFor(def.name);
  const retryable = sql`(${jobRun.status} = 'failed' or (${jobRun.status} = 'running' and ${jobRun.startedAt} < ${staleBefore}))`;
  let runId: number;
  try {
    const claimed = await db
      .insert(jobRun)
      .values({ job: def.name, runKey, trigger: opts.trigger, status: "running", attempts: 1, startedAt: now })
      .onConflictDoUpdate({
        target: [jobRun.job, jobRun.runKey],
        set: { status: "running", trigger: opts.trigger, attempts: sql`${jobRun.attempts} + 1`, startedAt: now, finishedAt: null, summary: null },
        setWhere: cap === null ? retryable : sql`${retryable} and ${jobRun.attempts} < ${cap}`,
      })
      .returning({ id: jobRun.id });
    if (claimed.length === 0) return report({ runKey, outcome: "skipped", summary: cap === null ? "Already run (or running) for this period." : `Already run (or running, or out of its ${cap} attempts) for this period.`, alerts: 0 });
    runId = claimed[0].id;
  } catch (e) {
    if (isUndefinedTable(e)) return report({ runKey, outcome: "not-set-up", summary: "The job tables are not in this database yet (migration 0034_background_jobs). Nothing ran.", alerts: 0 });
    return report({ runKey, outcome: "failed", summary: `Could not record the run: ${String(failureMessage(e))}`, alerts: 0 });
  }

  try {
    const result = await HANDLERS[def.name as JobName]({ now });
    const { kept, dropped } = capAlerts(result.alerts);
    await writeAlerts(def.name, runId, kept, now);
    const summary = dropped ? `${result.summary} (${dropped} more alerts not raised: the cap per run)` : result.summary;
    await db
      .update(jobRun)
      .set({ status: "ok", finishedAt: new Date(), summary, alerts: kept.length, details: result.details ?? null })
      .where(eq(jobRun.id, runId));
    return report({ runKey, outcome: "ran", summary, alerts: kept.length });
  } catch (e) {
    const why = String(failureMessage(e)).slice(0, 500);
    await db
      .update(jobRun)
      .set({ status: "failed", finishedAt: new Date(), summary: `Failed: ${why}` })
      .where(eq(jobRun.id, runId))
      .catch(() => undefined);
    return report({ runKey, outcome: "failed", summary: why, alerts: 0 });
  }
}

/**
 * Upserts the run's alerts by dedupe key: a refreshing alert takes the new
 * text, severity and expiry (one row per condition, kept showing while it
 * lasts); a one-off reminder is left as first raised.
 */
async function writeAlerts(job: string, runId: number, alerts: AlertDraft[], now: Date): Promise<void> {
  const row = (a: AlertDraft) => ({
    job,
    dedupeKey: a.dedupeKey,
    audienceRole: "role" in a.audience ? a.audience.role : null,
    audienceUserId: "userId" in a.audience ? a.audience.userId : null,
    severity: a.severity,
    text: a.text,
    href: a.href,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + a.ttlHours * MS_HOUR),
    runId,
  });
  // One dedupe key per statement row: a key twice in one INSERT ... ON CONFLICT DO UPDATE is an error.
  const unique = (list: AlertDraft[]) => [...new Map(list.map((a) => [a.dedupeKey, a])).values()];
  const refresh = unique(alerts.filter((a) => a.refresh));
  const once = unique(alerts.filter((a) => !a.refresh));
  if (refresh.length)
    await db
      .insert(jobAlert)
      .values(refresh.map(row))
      .onConflictDoUpdate({
        target: jobAlert.dedupeKey,
        set: {
          severity: sql`excluded.severity`,
          text: sql`excluded.text`,
          href: sql`excluded.href`,
          updatedAt: sql`excluded.updated_at`,
          expiresAt: sql`excluded.expires_at`,
          runId: sql`excluded.run_id`,
        },
      });
  if (once.length) await db.insert(jobAlert).values(once.map(row)).onConflictDoNothing({ target: jobAlert.dedupeKey });
}
