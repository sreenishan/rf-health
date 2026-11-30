import "server-only";
import { desc, gt, sql } from "drizzle-orm";
import { db, jobAlert, jobRun, type JobAlert, type JobRun } from "@/lib/db";
import { isUndefinedTable } from "@/lib/db/errors";

/** Reads for the Background Jobs page: nothing here writes. */

export type JobsOverview =
  | { ready: false }
  | { ready: true; last: Map<string, JobRun>; recent: JobRun[]; alerts: JobAlert[] };

/** Each job's latest run, the 40 latest runs of any job, and the alerts still showing. Not ready until 0034 is applied. */
export async function jobsOverview(now: Date): Promise<JobsOverview> {
  try {
    const latest = await db
      .selectDistinctOn([jobRun.job])
      .from(jobRun)
      .orderBy(jobRun.job, desc(jobRun.startedAt), desc(jobRun.id));
    const recent = await db.select().from(jobRun).orderBy(desc(jobRun.startedAt), desc(jobRun.id)).limit(40);
    const alerts = await db
      .select()
      .from(jobAlert)
      .where(gt(jobAlert.expiresAt, now))
      .orderBy(sql`case ${jobAlert.severity} when 'critical' then 0 when 'warn' then 1 else 2 end`, desc(jobAlert.updatedAt), desc(jobAlert.id))
      .limit(100);
    return { ready: true, last: new Map(latest.map((r) => [r.job, r])), recent, alerts };
  } catch (e) {
    if (isUndefinedTable(e)) return { ready: false };
    throw e;
  }
}
