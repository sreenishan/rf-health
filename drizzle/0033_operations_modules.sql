-- Operations modules (owner decisions, 29 Nov 2026): equipment maintenance,
-- department requests, and the Head of Department on each department.
--
-- Additive, with one widened CHECK: five new tables, two new nullable columns
-- on department, and module_access_grant_module_check widened to the two new
-- modules (the five existing modules stay allowed, so no existing grant row
-- can fail it). No existing column or row is changed, and nothing is
-- backfilled: no department has a head until the administrator names one.
--
-- ORDER: apply after 0032_medication_administration (or in the same db:migrate
-- run). drizzle skips a migration whose journal 'when' is older than the
-- newest one already applied.
--
-- department.head_staff_id / deputy_staff_id: the Head of Department and an
-- optional deputy, named by the administrator.
--   department_head_deputy_check          never the same staff record
--   the two foreign keys to staff are DEFERRABLE INITIALLY DEFERRED:
--   staff.department_id already points at department, so the two tables now
--   point at each other, and a restore (scripts/backup.ts, one transaction,
--   departments before staff) needs the head and deputy checked at commit
--   (that each is a staff record of the department is checked by the action,
--   under a lock: a CHECK cannot read another table)
--
-- module_access_grant_module_check: now also 'maintenance' and
-- 'department_requests'. The payroll CHECK is unchanged.
--
-- maintenance_plan: a recurring preventive or calibration job on an asset.
--   maintenance_plan_kind_check           preventive or calibration
--   maintenance_plan_interval_check       1 to 3650 days
--   maintenance_plan_vendor_check         1 to 120 characters
--   maintenance_plan_notes_check          1 to 500 characters
--   maintenance_plan_active_unique        one active plan per asset and kind
--   maintenance_plan_due_idx              the due list, active plans by date
--
-- maintenance_ticket: one maintenance job on an asset.
--   maintenance_ticket_kind_check         breakdown, preventive or calibration
--   maintenance_ticket_status_check       open, in_progress, on_hold,
--                                         resolved or cancelled
--   maintenance_ticket_priority_check     low, normal or urgent
--   maintenance_ticket_problem_check      3 to 1000 characters
--   maintenance_ticket_plan_check         a planned job has its plan; a
--                                         breakdown has none
--   maintenance_ticket_resolved_check     resolved has what was done, who and
--                                         when; nothing else has them
--   maintenance_ticket_resolution_check   3 to 1000 characters
--   maintenance_ticket_cost_check         0 to 100,00,00,000 rupees
--   maintenance_ticket_vendor_check       1 to 120 characters
--   maintenance_ticket_planned_open_unique  one open job per plan
--   maintenance_ticket_asset_idx          an asset's history
--   maintenance_ticket_status_idx         the open queue
--
-- maintenance_event: every step of a ticket, only ever inserted.
--   maintenance_event_action_check        one of the eight actions
--   maintenance_event_note_check          1 to 1000 characters
--   maintenance_event_ticket_idx          a ticket's history
--
-- department_request: a Head of Department's replace or add request.
--   department_request_kind_check         replacement or new_item
--   department_request_asset_check        a replacement names its asset; a
--                                         new item names none
--   department_request_status_check       one of the six states
--   department_request_urgency_check      routine or urgent
--   department_request_item_check         2 to 160 characters
--   department_request_quantity_check     1 to 10,000
--   department_request_amount_check       1 to 100,00,00,000 rupees
--   department_request_justification_check  10 to 1000 characters
--   department_request_decided_check      a closed request has its decision
--                                         time; an open one has none
--   department_request_department_idx     a department's requests
--   department_request_approver_idx       the requests waiting on a login
--
-- department_request_step: every step of a request, only ever inserted.
--   department_request_step_action_check  one of the eight actions
--   department_request_step_role_check    raiser, maintenance, manager or admin
--   department_request_step_comment_check 1 to 1000 characters
--   department_request_step_request_idx   a request's history
--
-- RLS on, and Supabase's public API roles revoked from the five new tables and
-- their sequences (docs/CONVENTIONS.md).
CREATE TABLE IF NOT EXISTS "department_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"department_id" integer NOT NULL,
	"kind" text NOT NULL,
	"asset_id" integer,
	"item_name" text NOT NULL,
	"quantity" integer NOT NULL,
	"estimated_amount" integer NOT NULL,
	"justification" text NOT NULL,
	"urgency" text NOT NULL,
	"status" text NOT NULL,
	"current_approver" integer,
	"raised_by" integer NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "department_request_kind_check" CHECK ("kind" IN ('replacement', 'new_item')),
	CONSTRAINT "department_request_asset_check" CHECK (("kind" = 'replacement' AND "asset_id" IS NOT NULL) OR ("kind" = 'new_item' AND "asset_id" IS NULL)),
	CONSTRAINT "department_request_status_check" CHECK ("status" IN ('maintenance_check', 'pending', 'returned', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "department_request_urgency_check" CHECK ("urgency" IN ('routine', 'urgent')),
	CONSTRAINT "department_request_item_check" CHECK (char_length(btrim("item_name")) BETWEEN 2 AND 160),
	CONSTRAINT "department_request_quantity_check" CHECK ("quantity" BETWEEN 1 AND 10000),
	CONSTRAINT "department_request_amount_check" CHECK ("estimated_amount" BETWEEN 1 AND 1000000000),
	CONSTRAINT "department_request_justification_check" CHECK (char_length(btrim("justification")) BETWEEN 10 AND 1000),
	CONSTRAINT "department_request_decided_check" CHECK (("status" IN ('approved', 'rejected', 'withdrawn')) = ("decided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "department_request_step" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"action" text NOT NULL,
	"role" text NOT NULL,
	"comment" text,
	"by_user" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "department_request_step_action_check" CHECK ("action" IN ('raised', 'resubmitted', 'replace_confirmed', 'repairable', 'approved', 'rejected', 'returned', 'withdrawn')),
	CONSTRAINT "department_request_step_role_check" CHECK ("role" IN ('raiser', 'maintenance', 'manager', 'admin')),
	CONSTRAINT "department_request_step_comment_check" CHECK ("comment" IS NULL OR char_length(btrim("comment")) BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" integer NOT NULL,
	"action" text NOT NULL,
	"note" text,
	"by_user" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "maintenance_event_action_check" CHECK ("action" IN ('reported', 'assigned', 'started', 'on_hold', 'resumed', 'note', 'resolved', 'cancelled')),
	CONSTRAINT "maintenance_event_note_check" CHECK ("note" IS NULL OR char_length(btrim("note")) BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_plan" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"kind" text NOT NULL,
	"interval_days" integer NOT NULL,
	"next_due" date NOT NULL,
	"vendor" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "maintenance_plan_kind_check" CHECK ("kind" IN ('preventive', 'calibration')),
	CONSTRAINT "maintenance_plan_interval_check" CHECK ("interval_days" BETWEEN 1 AND 3650),
	CONSTRAINT "maintenance_plan_vendor_check" CHECK ("vendor" IS NULL OR char_length(btrim("vendor")) BETWEEN 1 AND 120),
	CONSTRAINT "maintenance_plan_notes_check" CHECK ("notes" IS NULL OR char_length(btrim("notes")) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_ticket" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"plan_id" integer,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"priority" text NOT NULL,
	"problem" text NOT NULL,
	"reported_by" integer NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"assigned_to" integer,
	"resolution" text,
	"cost" integer,
	"vendor" text,
	"resolved_by" integer,
	"resolved_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "maintenance_ticket_kind_check" CHECK ("kind" IN ('breakdown', 'preventive', 'calibration')),
	CONSTRAINT "maintenance_ticket_status_check" CHECK ("status" IN ('open', 'in_progress', 'on_hold', 'resolved', 'cancelled')),
	CONSTRAINT "maintenance_ticket_priority_check" CHECK ("priority" IN ('low', 'normal', 'urgent')),
	CONSTRAINT "maintenance_ticket_problem_check" CHECK (char_length(btrim("problem")) BETWEEN 3 AND 1000),
	CONSTRAINT "maintenance_ticket_plan_check" CHECK (("kind" = 'breakdown') = ("plan_id" IS NULL)),
	CONSTRAINT "maintenance_ticket_resolved_check" CHECK (("status" = 'resolved') = ("resolution" IS NOT NULL AND "resolved_by" IS NOT NULL AND "resolved_at" IS NOT NULL)),
	CONSTRAINT "maintenance_ticket_resolution_check" CHECK ("resolution" IS NULL OR char_length(btrim("resolution")) BETWEEN 3 AND 1000),
	CONSTRAINT "maintenance_ticket_cost_check" CHECK ("cost" IS NULL OR "cost" BETWEEN 0 AND 1000000000),
	CONSTRAINT "maintenance_ticket_vendor_check" CHECK ("vendor" IS NULL OR char_length(btrim("vendor")) BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "department" ADD COLUMN IF NOT EXISTS "head_staff_id" integer;--> statement-breakpoint
ALTER TABLE "department" ADD COLUMN IF NOT EXISTS "deputy_staff_id" integer;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_head_deputy_check" CHECK ("head_staff_id" IS NULL OR "deputy_staff_id" IS NULL OR "head_staff_id" <> "deputy_staff_id");--> statement-breakpoint
ALTER TABLE "module_access_grant" DROP CONSTRAINT "module_access_grant_module_check";--> statement-breakpoint
ALTER TABLE "module_access_grant" ADD CONSTRAINT "module_access_grant_module_check" CHECK ("module" IN ('assets', 'inventory_overview', 'payroll', 'leave', 'requests', 'maintenance', 'department_requests'));--> statement-breakpoint
ALTER TABLE "department_request" ADD CONSTRAINT "department_request_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_request" ADD CONSTRAINT "department_request_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_request" ADD CONSTRAINT "department_request_current_approver_app_user_id_fk" FOREIGN KEY ("current_approver") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_request" ADD CONSTRAINT "department_request_raised_by_app_user_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_request_step" ADD CONSTRAINT "department_request_step_request_id_department_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."department_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_request_step" ADD CONSTRAINT "department_request_step_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_event" ADD CONSTRAINT "maintenance_event_ticket_id_maintenance_ticket_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_ticket"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_event" ADD CONSTRAINT "maintenance_event_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_plan_id_maintenance_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."maintenance_plan"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_reported_by_app_user_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_assigned_to_app_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_resolved_by_app_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_head_staff_id_staff_id_fk" FOREIGN KEY ("head_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_deputy_staff_id_staff_id_fk" FOREIGN KEY ("deputy_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "maintenance_plan_active_unique" ON "maintenance_plan" ("asset_id", "kind") WHERE "active";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_plan_due_idx" ON "maintenance_plan" ("next_due") WHERE "active";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "maintenance_ticket_planned_open_unique" ON "maintenance_ticket" ("plan_id") WHERE "plan_id" IS NOT NULL AND "status" IN ('open', 'in_progress', 'on_hold');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_ticket_asset_idx" ON "maintenance_ticket" ("asset_id", "reported_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_ticket_status_idx" ON "maintenance_ticket" ("status", "priority");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_event_ticket_idx" ON "maintenance_event" ("ticket_id", "at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "department_request_department_idx" ON "department_request" ("department_id", "raised_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "department_request_approver_idx" ON "department_request" ("current_approver") WHERE "current_approver" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "department_request_step_request_idx" ON "department_request_step" ("request_id", "at");--> statement-breakpoint
ALTER TABLE "maintenance_plan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "maintenance_plan" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "maintenance_plan_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "maintenance_ticket" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "maintenance_ticket" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "maintenance_ticket_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "maintenance_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "maintenance_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "maintenance_event_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "department_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "department_request" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "department_request_id_seq" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "department_request_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "department_request_step" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "department_request_step_id_seq" FROM anon, authenticated;
