# Background jobs

The runner, its 13 jobs, the proposed Vercel schedules, the offline runner and
the owner decisions still open.

## 1. The tables: migration 0034

`drizzle/0034_background_jobs.sql` creates three tables, declared in
`src/lib/db/schema.ts` (bottom, "Background jobs") and listed first in
`WIPE_ORDER` (`src/lib/db/bootstrap.ts`). Rollback:
`drizzle/rollback/0034_background_jobs.down.sql`.

| Table | What it holds |
| --- | --- |
| `job_run` | One row per job per period. `UNIQUE (job, run_key)` is what makes a second call in the same period do nothing. |
| `job_alert` | Alerts the jobs raise, for a role or one login. Unique `dedupe_key`; shown until `expires_at`. |
| `bed_census_snapshot` | The nightly bed census, one row per ward per IST day. |

Apply 0034 before (or together with) the deploy that carries this code. Reset
Demo truncates `WIPE_ORDER`, and on a database without these tables that
statement fails.

Until 0034 is applied, everything else still runs safely. The runner answers
"not-set-up" and runs nothing, the cron route answers 503, the Background Jobs
page shows a notice above the job list, and the header bell shows its live
alerts only. Once applied, the tables stay empty until a job runs: nothing
calls the jobs until the crons below (or the offline runner) are set up, and
the page and the bell show "never run" and no job alerts.

## 2. Proposed `vercel.json` change (NOT applied; production config)

**Vercel Hobby runs a cron job at most once a day.** The quarter-hourly and
hourly entries (`overdue-doses`, `turnaround`, `security-sweep`) need Pro.
On Hobby, leave those three out and run them from the hospital server's runner.
Each call is authorised by the project's existing `CRON_SECRET`, which Vercel
sends by itself.

```diff
-  "crons": [{ "path": "/api/cron/reset-demo", "schedule": "30 20 * * *" }]
+  "crons": [
+    { "path": "/api/cron/reset-demo", "schedule": "30 20 * * *" },
+    { "path": "/api/cron/jobs/overdue-doses", "schedule": "*/15 * * * *" },
+    { "path": "/api/cron/jobs/maintenance-due", "schedule": "30 1 * * *" },
+    { "path": "/api/cron/jobs/cover-reminders", "schedule": "45 1 * * *" },
+    { "path": "/api/cron/jobs/stuck-requests", "schedule": "0 2 * * *" },
+    { "path": "/api/cron/jobs/turnaround", "schedule": "5 * * * *" },
+    { "path": "/api/cron/jobs/bed-census", "schedule": "0 19 * * *" },
+    { "path": "/api/cron/jobs/day-end-collections", "schedule": "15 19 * * *" },
+    { "path": "/api/cron/jobs/stock-alerts", "schedule": "15 2 * * *" },
+    { "path": "/api/cron/jobs/follow-up-reminders", "schedule": "30 10 * * *" },
+    { "path": "/api/cron/jobs/insurance-chase", "schedule": "30 2 * * *" },
+    { "path": "/api/cron/jobs/security-sweep", "schedule": "15 * * * *" },
+    { "path": "/api/cron/jobs/audit-archive-report", "schedule": "30 0 1 * *" }
+  ]
```

The schedules are in UTC. The IST times are in `src/lib/jobs/rules.ts` (`JOBS`),
and `tests/jobs-rules.spec.ts` checks every line above against them.
`nightly-backup` has no Vercel entry: it runs on the hospital server only.

**Every daily and monthly time is on the 15-minute grid** (07:00, 07:15...),
so the offline runner's `due` call every 15 minutes reaches each one. A test
checks this.

**The bed census and the day-end collections run just after midnight IST**
(00:30 and 00:45) and record the day that just ended: the census is filed
under yesterday's IST date, and the collections cover yesterday's receipts
and refunds, 00:00 to 24:00 IST. Their UTC schedules (19:00 and 19:15) fall
in the UTC hour that starts at 00:30 IST, so even on Vercel Hobby, which may
call a cron job at any minute of its scheduled hour, the call lands after IST
midnight and before the backup (01:00). A call that comes late (or a retry
later in the day) still reports yesterday; the day's run key keeps it to one
run.

**A run that dies.** The cron route stops at 60 seconds (`maxDuration`). A
run Vercel killed stays "running" in `job_run`; after 2 minutes on Vercel (30
on the hospital server, `RUN_TIMEOUT_MIN`) the next call in the period takes
it over, and the Background Jobs page shows it as "Did not finish". Vercel
calls a daily job once, so a killed daily run is re-run by the next call
only: `npm run jobs -- <name>` (or the hospital server's runner).

**The nightly backup tries 3 times a night at most** (`MAX_ATTEMPTS`). A
failed backup can leave a partial folder in `./backups`, so the runner does
not retry it every 15 minutes all day: after 3 failed attempts it waits for
the next night (or `npm run jobs -- nightly-backup --force`). The backup
itself is stopped at 25 minutes (`BACKUP_TIMEOUT_MIN`), before the runner's
30-minute timeout could hand its run to a second copy.

When this diff is applied, update the `vercel.json` expectations in
`tests/phase0-rules.spec.ts` and `tests/jobs-rules.spec.ts` to match.

## 3. The offline runner (hospital server)

```
npm run jobs -- list            # every job, its schedule, and whether it is due now
npm run jobs -- due             # run whatever is due; schedule this every 15 minutes
npm run jobs -- <name>          # one job (once per period)
npm run jobs -- <name> --force  # run it again within the period; alerts still dedupe
```

`npm run jobs` reads `.env.local`. On the server, point it at that server's
env file. To schedule it on Windows, use Task Scheduler every 15 minutes in the
app folder. On Linux, use a crontab line:
`*/15 * * * * cd /srv/rf-health && npm run jobs -- due`.
The exit code is 1 when any job failed.

## 4. Owner decisions to confirm

1. **Thresholds**, all constants in `src/lib/jobs/rules.ts`:
   - Stuck requests: 3 days.
   - Turnaround: lab 6 h, imaging 24 h, with a 7-day look-back.
   - Pre-authorisation chase: 48 h.
   - Claim chase: 30 days.
   - Failed sign-ins: 5 in an hour.
   - Audit archive cut-off: 24 months.
   - Overdue dose turns critical at 4 h.
2. **Stuck-request escalation alerts only.** It never re-routes or
   auto-approves. Moving a stuck approval up the line is a workflow change and
   needs the owner's approval.
3. **Maintenance due raises no tickets.** It alerts the maintenance team only;
   raising the planned job stays a person's click (`raisePlannedJob`).
4. **Audit-log archive is a report only.** It counts audit and security rows
   older than the cut-off. Moving or deleting rows needs an owner decision on
   retention.
5. **Day-end collections reach Accounts in the bell, as a report.** The alert
   stays `info` (one of the three severities 0034 allows: it reports the day,
   nothing is wrong), and the bell now shows `info` alerts addressed to the
   login's role in a neutral style: an "i" icon, labelled "Report", that never
   turns the badge amber or red. Accounts (billing) and the administrator each
   get "Collections <date>: ₹X net (Cash ₹a, UPI ₹b...)" for 24 hours. Only
   this job raises `info` alerts today; a future `info` alert would reach the
   bell the same way. Making it `warn` instead was rejected: an amber "follow
   up" badge every morning for a routine report.
6. **Vercel plan.** The 15-minute and hourly jobs need Pro, or they run from the
   hospital server only (see section 2).
7. **The security sweep deletes expired sessions**, and nothing else. They are
   already refused at sign-in, and the backup never keeps them.
   `sign_in_failure` rows are left alone; sign-in clears them itself.
8. **Not done: monthly leave and payroll checks.** There is no obvious hook
   (for example, "last month's payroll is not finalised by the 5th"). Each needs
   a rule from the owner first.
