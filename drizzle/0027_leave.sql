-- Hospital feedback step 5d: leave management (owner approval, 18 Nov 2026,
-- step 5 design note section 4). Additive: three new tables with their
-- CHECKs and indexes. No existing table, column or row is changed.
--
-- ORDER: apply 0022_calendar_event and 0025_admin_foundation before this
-- file, or in the same db:migrate run (leave_balance and leave_request refer
-- to staff; leave_request to calendar_event). drizzle skips a migration
-- whose journal 'when' is older than the newest one already applied.
--
-- leave_type: a kind of leave, kept in Masters (Casual, Sick, Earned, Leave
-- without pay). Never deleted: an inactive type is not offered for new
-- applications.
--   leave_type_name_check         the name is not blank
--   leave_type_entitlement_check  a type that tracks a balance has an annual
--                                 entitlement of 0 to 366 days in half-day
--                                 steps; one that does not (Leave without
--                                 pay) has none
--
-- leave_balance: one staff member's days of one leave type for one calendar
-- year. Set or adjusted by the administrator or a Leave-granted login (each
-- change audited with old and new values and a reason); `used` moves with
-- approvals and cancellations, under the row's lock.
--   leave_balance_year_check      a year from 2000 to 2100
--   leave_balance_days_check      allotted and used are not negative, in
--                                 half-day steps, and used never exceeds
--                                 allotted (no balance goes below nought)
--   UNIQUE (staff_id, leave_type_id, year): one balance per staff member,
--   type and year.
--
-- leave_request: one application for leave. Pending, then approved or
-- rejected (with a comment; required to reject), or cancelled with a reason
-- (while pending, or once approved before it starts).
--   leave_request_dates_check     to_date is on or after from_date, in the
--                                 same calendar year (a balance is per year)
--   leave_request_days_check      half_day only when from_date = to_date;
--                                 days is 0.5 for a half day, else the
--                                 calendar days from and to inclusive (so
--                                 always above nought)
--   leave_request_reason_check    the reason is not blank
--   leave_request_status_check    pending, approved, rejected, cancelled
--   leave_request_decided_check   a pending request has no decision; an
--                                 approved or rejected one has decided_by
--                                 and decided_at, not before it was applied;
--                                 a cancelled one has both or neither (it
--                                 was cancelled before or after approval)
--   leave_request_rejected_check  a rejection gives a non-blank comment
--   leave_request_cancelled_check cancelled exactly when cancelled_by,
--                                 cancelled_at (not before it was applied)
--                                 and a non-blank cancel_reason are all set
--   leave_request_event_check     a Calendar event is linked only to an
--                                 approved or a cancelled request
--   Indexes: leave_request_staff_idx (staff_id, from_date), a person's leave
--   and the overlap check; leave_request_status_idx (status, from_date), the
--   lists and the team calendar; leave_request_event_uniq UNIQUE
--   (calendar_event_id) WHERE calendar_event_id IS NOT NULL, one request per
--   Calendar event.
--
-- Overlapping leave for one staff member, a decision by the staff member
-- themselves and a deduction beyond the balance cannot be CHECKed (a CHECK
-- cannot read another row): the actions (src/app/actions/leave.ts) refuse
-- them under the staff record's and the balance's row locks, and
-- leave_balance_days_check refuses a balance below nought again.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, leave_request_calendar_event_id_calendar_event_id_fk, is 52).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "leave_type" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tracks_balance" boolean DEFAULT true NOT NULL,
	"annual_entitlement" numeric(4, 1),
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_type_name_unique" UNIQUE("name"),
	CONSTRAINT "leave_type_name_check" CHECK (btrim("name") <> ''),
	CONSTRAINT "leave_type_entitlement_check" CHECK (("tracks_balance" AND "annual_entitlement" IS NOT NULL AND "annual_entitlement" >= 0 AND "annual_entitlement" <= 366 AND "annual_entitlement" * 2 = trunc("annual_entitlement" * 2)) OR (NOT "tracks_balance" AND "annual_entitlement" IS NULL))
);--> statement-breakpoint
ALTER TABLE "leave_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "leave_type" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "leave_type_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_balance" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"leave_type_id" integer NOT NULL,
	"year" integer NOT NULL,
	"allotted" numeric(4, 1) NOT NULL,
	"used" numeric(4, 1) DEFAULT 0 NOT NULL,
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_balance_staff_type_year_unique" UNIQUE("staff_id","leave_type_id","year"),
	CONSTRAINT "leave_balance_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_balance_leave_type_id_leave_type_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."leave_type"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_balance_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_balance_year_check" CHECK ("year" BETWEEN 2000 AND 2100),
	CONSTRAINT "leave_balance_days_check" CHECK ("allotted" >= 0 AND "used" >= 0 AND "used" <= "allotted" AND "allotted" * 2 = trunc("allotted" * 2) AND "used" * 2 = trunc("used" * 2))
);--> statement-breakpoint
ALTER TABLE "leave_balance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "leave_balance" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "leave_balance_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"leave_type_id" integer NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"half_day" boolean DEFAULT false NOT NULL,
	"days" numeric(4, 1) NOT NULL,
	"reason" text NOT NULL,
	"retrospective" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"applied_by" integer NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"cancelled_by" integer,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"calendar_event_id" integer,
	CONSTRAINT "leave_request_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_leave_type_id_leave_type_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."leave_type"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_applied_by_app_user_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_cancelled_by_app_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_calendar_event_id_calendar_event_id_fk" FOREIGN KEY ("calendar_event_id") REFERENCES "public"."calendar_event"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "leave_request_dates_check" CHECK ("to_date" >= "from_date" AND date_part('year', "to_date") = date_part('year', "from_date")),
	CONSTRAINT "leave_request_days_check" CHECK (("half_day" AND "from_date" = "to_date" AND "days" = 0.5) OR (NOT "half_day" AND "days" = ("to_date" - "from_date" + 1))),
	CONSTRAINT "leave_request_reason_check" CHECK (btrim("reason") <> ''),
	CONSTRAINT "leave_request_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "leave_request_decided_check" CHECK (("status" = 'pending' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "decision_comment" IS NULL) OR ("status" IN ('approved', 'rejected') AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "decided_at" >= "applied_at") OR ("status" = 'cancelled' AND (("decided_by" IS NULL AND "decided_at" IS NULL AND "decision_comment" IS NULL) OR ("decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "decided_at" >= "applied_at")))),
	CONSTRAINT "leave_request_rejected_check" CHECK ("status" <> 'rejected' OR ("decision_comment" IS NOT NULL AND btrim("decision_comment") <> '')),
	CONSTRAINT "leave_request_cancelled_check" CHECK (("status" = 'cancelled' AND "cancelled_by" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancelled_at" >= "applied_at" AND "cancel_reason" IS NOT NULL AND btrim("cancel_reason") <> '') OR ("status" <> 'cancelled' AND "cancelled_by" IS NULL AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL)),
	CONSTRAINT "leave_request_event_check" CHECK ("calendar_event_id" IS NULL OR "status" IN ('approved', 'cancelled'))
);--> statement-breakpoint
ALTER TABLE "leave_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "leave_request" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "leave_request_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_request_staff_idx" ON "leave_request" ("staff_id", "from_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_request_status_idx" ON "leave_request" ("status", "from_date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leave_request_event_uniq" ON "leave_request" ("calendar_event_id") WHERE "calendar_event_id" IS NOT NULL;
