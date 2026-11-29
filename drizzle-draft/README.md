# Background jobs: drafts for the coordinator

Branch `claude/jobs`. Nothing here is applied or deployed yet.

## 1. `jobs.sql` becomes migration 0035

Three new tables, already declared in `src/lib/db/schema.ts` (bottom, "Background
jobs") and listed first in `WIPE_ORDER` (`src/lib/db/bootstrap.ts`):

| Table | What it holds |
| --- | --- |
| `job_run` | One row per job per period. `UNIQUE (job, run_key)` is what makes a second call in the same period do nothing. |
| `job_alert` | Alerts the jobs raise, for a role or one login. Unique `dedupe_key`; shown until `expires_at`. |
| `bed_census_snapshot` | The nightly bed census, one row per ward per IST day. |

To turn it into 0035, after lane A's 0034:

1. `npm run db:generate -- --name background_jobs`. This writes the SQL, the
   journal entry and `0035_snapshot.json` from schema.ts.
2. Replace the SQL that generate drafted with `drizzle-draft/jobs.sql`. It adds the
   CHECKs, indexes, guarded foreign keys, RLS and REVOKEs. Keep the snapshot.
3. Add `drizzle/rollback/0035_background_jobs.down.sql`:
   `DROP TABLE IF EXISTS "job_alert", "job_run", "bed_census_snapshot";`
4. Update the counts in docs/CONVENTIONS.md, "Writing a migration": CHECKs
   277 + 13 = 290, indexes 147 + 3 = 150, and the list of tables closed by RLS.
5. Apply 0035 before (or together with) the deploy that carries this code.
   Reset Demo truncates `WIPE_ORDER`, and on a database without these tables
   that statement fails.

Until 0035 is applied, everything still runs safely. The runner answers
"not-set-up" and runs nothing, the cron route answers 503, the Background Jobs
page shows a notice above the job list, and the header bell shows its live
alerts only.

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
+    { "path": "/api/cron/jobs/cover-reminders", "schedule": "35 1 * * *" },
+    { "path": "/api/cron/jobs/stuck-requests", "schedule": "40 1 * * *" },
+    { "path": "/api/cron/jobs/turnaround", "schedule": "5 * * * *" },
+    { "path": "/api/cron/jobs/bed-census", "schedule": "25 18 * * *" },
+    { "path": "/api/cron/jobs/day-end-collections", "schedule": "20 18 * * *" },
+    { "path": "/api/cron/jobs/stock-alerts", "schedule": "45 1 * * *" },
+    { "path": "/api/cron/jobs/follow-up-reminders", "schedule": "30 10 * * *" },
+    { "path": "/api/cron/jobs/insurance-chase", "schedule": "50 1 * * *" },
+    { "path": "/api/cron/jobs/security-sweep", "schedule": "15 * * * *" },
+    { "path": "/api/cron/jobs/audit-archive-report", "schedule": "30 0 1 * *" }
+  ]
```

The schedules are in UTC. The IST times are in `src/lib/jobs/rules.ts` (`JOBS`),
and `tests/jobs-rules.spec.ts` checks every line above against them.
`nightly-backup` has no Vercel entry: it runs on the hospital server only.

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
5. **Day-end collections are an `info` alert.** Info alerts appear on the
   Background Jobs page, not in the bell. To show Accounts the report in the
   bell, the bell needs a neutral "report" style. Should we add it?
6. **Vercel plan.** The 15-minute and hourly jobs need Pro, or they run from the
   hospital server only (see section 2).
7. **The security sweep deletes expired sessions**, and nothing else. They are
   already refused at sign-in, and the backup never keeps them.
   `sign_in_failure` rows are left alone; sign-in clears them itself.
8. **Not done: monthly leave and payroll checks.** There is no obvious hook
   (for example, "last month's payroll is not finalised by the 5th"). Each needs
   a rule from the owner first.
