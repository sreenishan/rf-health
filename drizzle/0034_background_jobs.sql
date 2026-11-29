-- Background jobs (jobs lane, 30 Nov 2026): one runner for Vercel Cron and the
-- hospital server, each run recorded once per period, the alerts the jobs
-- raise for the header bell, and the nightly bed census.
--
-- Additive only: three new tables. No existing table, column or row is
-- changed, and nothing is backfilled. Until a job runs (Vercel Cron, the
-- hospital server's `npm run jobs`, or a call to /api/cron/jobs/<name> with
-- CRON_SECRET) the three tables stay empty: the Background Jobs page shows
-- "never run" and the bell shows only the live alerts.
--
-- ORDER: apply after 0033_operations_modules (or in the same db:migrate run).
-- drizzle skips a migration whose journal 'when' is older than the newest one
-- already applied. Apply before (or with) the deploy that carries this code:
-- Reset Demo truncates WIPE_ORDER, which lists these tables.
--
-- job_run: one run of one job for one period (IST quarter hour, hour, day or
-- month).
--   job_run_job_run_key_unique            the idempotency: one row per job and
--                                         period
--   job_run_job_check                     a job name, 1 to 40 characters,
--                                         kebab-case
--   job_run_run_key_check                 1 to 80 characters
--   job_run_trigger_check                 cron, cli or forced
--   job_run_status_check                  running, ok or failed
--   job_run_attempts_check                1 or more
--   job_run_finished_check                a finished run (ok, failed) has
--                                         finished_at, at or after started_at;
--                                         a running one has none
--   job_run_summary_check                 up to 2000 characters
--   job_run_alerts_check                  0 or more
--   job_run_job_started_idx               each job's latest run (the
--                                         Background Jobs page)
--
-- job_alert: an alert a job raised, for a role or one login.
--   job_alert_dedupe_key_unique           one row per condition (refreshed or
--                                         left by the job)
--   job_alert_audience_check              exactly one of audience_role,
--                                         audience_user_id
--   job_alert_role_check                  a role of app_user.role (staff
--                                         included)
--   job_alert_severity_check              info, warn or critical
--   job_alert_text_check                  1 to 500 characters
--   job_alert_href_check                  an in-app path (starts with one
--                                         "/"), up to 300 characters
--   job_alert_expires_check               expires after it was last raised,
--                                         raised no later than updated
--   job_alert_showing_role_idx            the bell's read: alerts still
--                                         showing for a role
--   job_alert_showing_user_idx            the bell's read: alerts still
--                                         showing for a login
--
-- bed_census_snapshot: one row per ward per IST day.
--   bed_census_snapshot_day_ward_unique   one row per ward and day (a re-run
--                                         replaces it)
--   bed_census_snapshot_counts_check      every count 0 or more, the states
--                                         summing to at most the total
--
-- RLS on, and Supabase's public API roles revoked from the three new tables
-- and their sequences (docs/CONVENTIONS.md).
CREATE TABLE IF NOT EXISTS "bed_census_snapshot" (
	"id" serial PRIMARY KEY NOT NULL,
	"day" date NOT NULL,
	"ward_id" integer NOT NULL,
	"ward_name" text NOT NULL,
	"total" integer NOT NULL,
	"occupied" integer NOT NULL,
	"vacant" integer NOT NULL,
	"reserved" integer NOT NULL,
	"cleaning" integer NOT NULL,
	"maintenance" integer NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bed_census_snapshot_day_ward_unique" UNIQUE("day","ward_id"),
	CONSTRAINT "bed_census_snapshot_counts_check" CHECK ("occupied" >= 0 AND "vacant" >= 0 AND "reserved" >= 0 AND "cleaning" >= 0 AND "maintenance" >= 0 AND "occupied" + "vacant" + "reserved" + "cleaning" + "maintenance" <= "total")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_alert" (
	"id" serial PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"audience_role" text,
	"audience_user_id" integer,
	"severity" text NOT NULL,
	"text" text NOT NULL,
	"href" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"run_id" integer,
	CONSTRAINT "job_alert_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "job_alert_audience_check" CHECK (("audience_role" IS NULL) <> ("audience_user_id" IS NULL)),
	CONSTRAINT "job_alert_role_check" CHECK ("audience_role" IS NULL OR "audience_role" IN ('front_desk', 'doctor', 'nurse', 'billing', 'lab', 'radiology', 'pharmacy', 'insurance', 'mrd', 'admin', 'refractionist', 'staff')),
	CONSTRAINT "job_alert_severity_check" CHECK ("severity" IN ('info', 'warn', 'critical')),
	CONSTRAINT "job_alert_text_check" CHECK (char_length(btrim("text")) BETWEEN 1 AND 500),
	CONSTRAINT "job_alert_href_check" CHECK ("href" IS NULL OR ("href" ~ '^/[^/]' AND char_length("href") <= 300)),
	CONSTRAINT "job_alert_expires_check" CHECK ("expires_at" > "updated_at" AND "updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_run" (
	"id" serial PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"run_key" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"summary" text,
	"alerts" integer DEFAULT 0 NOT NULL,
	"details" jsonb,
	CONSTRAINT "job_run_job_run_key_unique" UNIQUE("job","run_key"),
	CONSTRAINT "job_run_job_check" CHECK ("job" ~ '^[a-z][a-z0-9-]{0,39}$'),
	CONSTRAINT "job_run_run_key_check" CHECK (char_length("run_key") BETWEEN 1 AND 80),
	CONSTRAINT "job_run_trigger_check" CHECK ("trigger" IN ('cron', 'cli', 'forced')),
	CONSTRAINT "job_run_status_check" CHECK ("status" IN ('running', 'ok', 'failed')),
	CONSTRAINT "job_run_attempts_check" CHECK ("attempts" >= 1),
	CONSTRAINT "job_run_finished_check" CHECK (("status" = 'running' AND "finished_at" IS NULL) OR ("status" IN ('ok', 'failed') AND "finished_at" IS NOT NULL AND "finished_at" >= "started_at")),
	CONSTRAINT "job_run_summary_check" CHECK ("summary" IS NULL OR char_length("summary") <= 2000),
	CONSTRAINT "job_run_alerts_check" CHECK ("alerts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bed_census_snapshot" ADD CONSTRAINT "bed_census_snapshot_ward_id_ward_id_fk" FOREIGN KEY ("ward_id") REFERENCES "public"."ward"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_alert" ADD CONSTRAINT "job_alert_audience_user_id_app_user_id_fk" FOREIGN KEY ("audience_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_alert" ADD CONSTRAINT "job_alert_run_id_job_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."job_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_run_job_started_idx" ON "job_run" ("job", "started_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_alert_showing_role_idx" ON "job_alert" ("audience_role", "expires_at") WHERE "audience_role" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_alert_showing_user_idx" ON "job_alert" ("audience_user_id", "expires_at") WHERE "audience_user_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "job_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "job_run" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "job_run_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "job_alert" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "job_alert" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "job_alert_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "bed_census_snapshot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "bed_census_snapshot" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "bed_census_snapshot_id_seq" FROM anon, authenticated;
