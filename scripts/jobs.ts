/**
 * The offline background-job runner, for a hospital server with no internet
 * (and for running a job by hand anywhere). The same job code Vercel Cron
 * calls through GET /api/cron/jobs/<name> (@/lib/jobs/runner).
 *
 *   npm run jobs -- list                 every job, its schedule and whether it is due now
 *   npm run jobs -- <name>               run one job (once per period: a second call is a no-op)
 *   npm run jobs -- <name> --force       run it again within the period (alerts still dedupe)
 *   npm run jobs -- due                  run every job that is due now (schedule this every 15 min)
 *
 * `npm run jobs` reads .env.local; on the hospital server point it at that
 * server's env file instead. Exit code 1 when any job failed or the job
 * tables are missing (drizzle-draft/jobs.sql, migration 0035).
 *
 * Windows Task Scheduler, every 15 minutes, in the app folder:
 *   npm run jobs -- due
 * or a crontab on Linux:  *\/15 * * * *  cd /srv/rf-health && npm run jobs -- due
 */
import { failureMessage } from "@/lib/db/errors";
import { JOBS, isDue, offlineCron, scheduleText } from "@/lib/jobs/rules";
import { runJob, type RunReport } from "@/lib/jobs/runner";
import { checkDatabaseTarget } from "./database-target.mjs";

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const command = args.find((a) => !a.startsWith("--"));
  const now = new Date();

  if (!command || command === "list") {
    for (const j of JOBS)
      console.log(`${j.name.padEnd(22)} ${scheduleText(j).padEnd(32)} offline cron (IST) ${offlineCron(j).padEnd(14)} ${j.vercel ? "vercel+offline" : "offline only "} ${isDue(j, now) ? "due" : "not yet"}`);
    if (!command) process.exitCode = 1;
    process.exit();
  }

  checkDatabaseTarget();
  const reports: RunReport[] = [];
  if (command === "due") {
    for (const j of JOBS) if (isDue(j, now)) reports.push(await runJob(j.name, { trigger: "cli", now }));
  } else {
    reports.push(await runJob(command, { trigger: force ? "forced" : "cli", now }));
  }
  const bad = reports.filter((r) => r.outcome === "failed" || r.outcome === "not-set-up" || r.outcome === "unknown-job");
  console.log(`[jobs] ${reports.length} called: ${reports.filter((r) => r.outcome === "ran").length} ran, ${reports.filter((r) => r.outcome === "skipped").length} already done, ${bad.length} failed.`);
  process.exitCode = bad.length ? 1 : 0;
  process.exit();
}

main().catch((e) => {
  console.error(failureMessage(e));
  process.exit(1);
});
