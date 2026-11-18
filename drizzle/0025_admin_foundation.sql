-- Hospital feedback step 5a: the administration foundation (owner approval,
-- 18 Nov 2026, step 5 design note section 0): departments, staff records with
-- their reporting lines, and the administrator's module access grants.
-- Additive: three new tables with their CHECKs and indexes. No existing
-- table, column or row is changed. Assets, leave, requests and payroll come in
-- later releases and will refer to department and staff.
--
-- ORDER: apply 0024_medicine_request before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- department: a department of the hospital (where staff work; not a clinical
-- specialty), kept in Masters. Never deleted: an inactive one is no longer
-- offered for new staff.
--   department_name_check        the name is not blank
--   department_name_lower_uniq   UNIQUE (lower(name)): "Nursing" and
--                                "nursing" are one department (the plain
--                                UNIQUE (name) is kept as generate drafts it)
--
-- staff: one record per employee, with or without a login. reports_to is
-- another staff record (the reporting manager); user_id links the record to
-- a login, at most one record per login (UNIQUE; NULLs are not equal, so many
-- records may have none). A staff member who leaves keeps the record.
--   staff_name_check             name, employee number and designation are
--                                not blank
--   staff_status_check           status is active or left
--   staff_left_check             an active record has no left_on; a left one
--                                has it, on or after the joining date
--   staff_reports_to_self_check  nobody reports to themselves. A longer loop
--                                (A to B to A) cannot be seen by a CHECK:
--                                saveStaff walks the chain under a lock on
--                                the staff table and refuses it.
--   Indexes: staff_department_idx (department_id, status), the Staff list and
--   the reporting-line view per department; staff_reports_to_idx
--   (reports_to), a manager's reports.
--
-- module_access_grant: the administrator's grant of one administration
-- module (assets, inventory_overview, payroll, leave, requests) to one login.
-- The administrator has every module without a row. A revoked grant is kept
-- with who revoked it and when; a later grant is a new row.
--   module_access_grant_module_check    the module is one of the five
--   module_access_grant_role_check      grantee_role (the login's role when
--                                       granted) is not blank and not admin
--   module_access_grant_payroll_check   payroll is never granted to a
--                                       clinical role (doctor, nurse, lab,
--                                       radiology, pharmacy, refractionist).
--                                       A CHECK cannot read app_user, so it
--                                       reads grantee_role, which
--                                       grantModuleAccess writes from the
--                                       login it locked; the action refuses
--                                       it first, and hasModule (src/lib/
--                                       modules.ts) refuses payroll to a
--                                       clinical role whatever the rows say,
--                                       should a login's role change later.
--   module_access_grant_revoked_check   revoked_by and revoked_at are set
--                                       together, not before the grant
--   Index: module_access_grant_active_uniq UNIQUE (user_id, module) WHERE
--   revoked_at IS NULL: one active grant per login and module.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, module_access_grant_revoked_by_app_user_id_fk, is 46).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "department" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_name_unique" UNIQUE("name"),
	CONSTRAINT "department_name_check" CHECK (btrim("name") <> '')
);--> statement-breakpoint
ALTER TABLE "department" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "department" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "department_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "department_name_lower_uniq" ON "department" (lower("name"));--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"employee_no" text NOT NULL,
	"department_id" integer NOT NULL,
	"designation" text NOT NULL,
	"joining_date" date NOT NULL,
	"phone" text,
	"status" text DEFAULT 'active' NOT NULL,
	"left_on" date,
	"reports_to" integer,
	"user_id" integer,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_employee_no_unique" UNIQUE("employee_no"),
	CONSTRAINT "staff_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "staff_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "staff_reports_to_staff_id_fk" FOREIGN KEY ("reports_to") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "staff_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "staff_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "staff_name_check" CHECK (btrim("name") <> '' AND btrim("employee_no") <> '' AND btrim("designation") <> ''),
	CONSTRAINT "staff_status_check" CHECK ("status" IN ('active', 'left')),
	CONSTRAINT "staff_left_check" CHECK (("status" = 'active' AND "left_on" IS NULL) OR ("status" = 'left' AND "left_on" IS NOT NULL AND "left_on" >= "joining_date")),
	CONSTRAINT "staff_reports_to_self_check" CHECK ("reports_to" IS NULL OR "reports_to" <> "id")
);--> statement-breakpoint
ALTER TABLE "staff" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "staff" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "staff_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_department_idx" ON "staff" ("department_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_reports_to_idx" ON "staff" ("reports_to");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "module_access_grant" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"module" text NOT NULL,
	"grantee_role" text NOT NULL,
	"granted_by" integer NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"revoked_by" integer,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "module_access_grant_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "module_access_grant_granted_by_app_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "module_access_grant_revoked_by_app_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "module_access_grant_module_check" CHECK ("module" IN ('assets', 'inventory_overview', 'payroll', 'leave', 'requests')),
	CONSTRAINT "module_access_grant_role_check" CHECK (btrim("grantee_role") <> '' AND "grantee_role" <> 'admin'),
	CONSTRAINT "module_access_grant_payroll_check" CHECK ("module" <> 'payroll' OR "grantee_role" NOT IN ('doctor', 'nurse', 'lab', 'radiology', 'pharmacy', 'refractionist')),
	CONSTRAINT "module_access_grant_revoked_check" CHECK (("revoked_by" IS NULL AND "revoked_at" IS NULL) OR ("revoked_by" IS NOT NULL AND "revoked_at" IS NOT NULL AND "revoked_at" >= "granted_at"))
);--> statement-breakpoint
ALTER TABLE "module_access_grant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "module_access_grant" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "module_access_grant_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "module_access_grant_active_uniq" ON "module_access_grant" ("user_id", "module") WHERE "revoked_at" IS NULL;
