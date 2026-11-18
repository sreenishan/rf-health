-- Hospital feedback step 5f: staff and payroll (owner approval, 18 Nov 2026,
-- step 5 design note section 3; owner's decision: deductions are amounts
-- Accounts enters, the system calculates no PF, ESI, professional tax or
-- TDS). Additive: four new tables with their CHECKs and indexes. No existing
-- table, column, constraint or row is changed.
--
-- ORDER: apply 0025_admin_foundation (staff, department) and 0027_leave
-- (leave without pay, read when a month is generated) before this file, or
-- in the same db:migrate run. drizzle skips a migration whose journal 'when'
-- is older than the newest one already applied.
--
-- Every amount is whole rupees (integer).
--
-- salary_structure: one structure of one staff member, in force from
-- effective_from until the next one's. A raise is a new row, so the old one
-- stays as history. Corrected in place only until a finalised month has paid
-- from it (checked by the action: a CHECK cannot read payroll_line).
--   salary_structure_staff_effective_unique  UNIQUE (staff_id,
--                                    effective_from): one structure per staff
--                                    member per date
--   salary_structure_amounts_check   every earning and deduction is 0 to
--                                    1,00,00,000
--   salary_structure_gross_check     the earnings together are at least 1
--   salary_structure_note_check      a note is NULL or not blank
--   salary_structure_updated_check   updated_by and updated_at are both set
--                                    (a correction) or both NULL
--
-- payroll_month: one month of the salary register, by its first day.
--   payroll_month_month_unique       UNIQUE (month): a month is generated once
--   payroll_month_first_day_check    month is the first day of a month
--   payroll_month_days_check         days_in_month is that month's length
--   payroll_month_status_check       draft, finalised
--   payroll_month_finalised_check    finalised_by and finalised_at are set
--                                    exactly when finalised, not before it
--                                    was generated
--
-- payroll_line: one staff member's line in one month, the person and the
-- structure's figures copied onto it when generated (structure_id NULL:
-- structure not set, nothing paid).
--   payroll_line_month_staff_unique  UNIQUE (payroll_month_id, staff_id)
--   payroll_line_text_check          name, employee number, department and
--                                    designation are not blank
--   payroll_line_amounts_check       every full-rate amount is 0 to
--                                    1,00,00,000, every other figure 0 or more
--   payroll_line_days_check          28 to 31 days in the month; days not
--                                    employed 0 to the month; leave without
--                                    pay 0 or more in half-day steps; days
--                                    payable = days in month - days not
--                                    employed - leave without pay, never
--                                    below 0
--   payroll_line_earned_check        each earned figure is at most its full
--                                    rate, and gross_earned is their sum
--   payroll_line_deductions_check    deductions_total is the five fixed
--                                    deductions' sum
--   payroll_line_net_check           net_pay - unrecovered = gross_earned +
--                                    additions - deductions_total -
--                                    extra_deductions, and one of net_pay and
--                                    unrecovered is 0 (net pay never below 0)
--   payroll_line_not_set_check       a line with no structure has every
--                                    amount 0
--   Indexes: payroll_line_staff_idx (staff_id), a staff member's lines;
--   payroll_line_structure_idx (structure_id) WHERE structure_id IS NOT
--   NULL, whether a finalised month paid from a structure.
--
-- payroll_adjustment: an adjustment to one line of a draft month, only ever
-- inserted.
--   payroll_adjustment_kind_check    arrears, bonus, extra_deduction
--   payroll_adjustment_amount_check  1 to 1,00,00,000
--   payroll_adjustment_reason_check  the reason is not blank
--   Index: payroll_adjustment_line_idx (payroll_line_id, created_at), a
--   line's adjustments.
--
-- That a line's additions and extra_deductions are its adjustments' sums,
-- that only a draft month's lines change, and that a finalised month is
-- never regenerated cannot be CHECKed (a CHECK cannot read another row): the
-- actions (src/app/actions/payroll.ts) hold them under the month's row lock,
-- and finalising is guarded on status = 'draft'.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, payroll_adjustment_payroll_line_id_payroll_line_id_fk, is 54).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "salary_structure" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"effective_from" date NOT NULL,
	"basic" integer DEFAULT 0 NOT NULL,
	"hra" integer DEFAULT 0 NOT NULL,
	"conveyance" integer DEFAULT 0 NOT NULL,
	"other_allowance" integer DEFAULT 0 NOT NULL,
	"pf" integer DEFAULT 0 NOT NULL,
	"esi" integer DEFAULT 0 NOT NULL,
	"professional_tax" integer DEFAULT 0 NOT NULL,
	"tds" integer DEFAULT 0 NOT NULL,
	"other_deduction" integer DEFAULT 0 NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" integer,
	"updated_at" timestamp with time zone,
	CONSTRAINT "salary_structure_staff_effective_unique" UNIQUE("staff_id","effective_from"),
	CONSTRAINT "salary_structure_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "salary_structure_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "salary_structure_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "salary_structure_amounts_check" CHECK ("basic" BETWEEN 0 AND 10000000 AND "hra" BETWEEN 0 AND 10000000 AND "conveyance" BETWEEN 0 AND 10000000 AND "other_allowance" BETWEEN 0 AND 10000000 AND "pf" BETWEEN 0 AND 10000000 AND "esi" BETWEEN 0 AND 10000000 AND "professional_tax" BETWEEN 0 AND 10000000 AND "tds" BETWEEN 0 AND 10000000 AND "other_deduction" BETWEEN 0 AND 10000000),
	CONSTRAINT "salary_structure_gross_check" CHECK ("basic" + "hra" + "conveyance" + "other_allowance" >= 1),
	CONSTRAINT "salary_structure_note_check" CHECK ("note" IS NULL OR btrim("note") <> ''),
	CONSTRAINT "salary_structure_updated_check" CHECK (("updated_by" IS NULL) = ("updated_at" IS NULL))
);--> statement-breakpoint
ALTER TABLE "salary_structure" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "salary_structure" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "salary_structure_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payroll_month" (
	"id" serial PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"days_in_month" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"generated_by" integer NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"finalised_by" integer,
	"finalised_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_month_month_unique" UNIQUE("month"),
	CONSTRAINT "payroll_month_generated_by_app_user_id_fk" FOREIGN KEY ("generated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_month_finalised_by_app_user_id_fk" FOREIGN KEY ("finalised_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_month_first_day_check" CHECK (EXTRACT(DAY FROM "month") = 1),
	CONSTRAINT "payroll_month_days_check" CHECK ("days_in_month" = EXTRACT(DAY FROM ("month" + INTERVAL '1 month' - INTERVAL '1 day'))),
	CONSTRAINT "payroll_month_status_check" CHECK ("status" IN ('draft', 'finalised')),
	CONSTRAINT "payroll_month_finalised_check" CHECK (("status" = 'draft' AND "finalised_by" IS NULL AND "finalised_at" IS NULL) OR ("status" = 'finalised' AND "finalised_by" IS NOT NULL AND "finalised_at" IS NOT NULL AND "finalised_at" >= "generated_at"))
);--> statement-breakpoint
ALTER TABLE "payroll_month" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "payroll_month" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "payroll_month_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payroll_line" (
	"id" serial PRIMARY KEY NOT NULL,
	"payroll_month_id" integer NOT NULL,
	"staff_id" integer NOT NULL,
	"structure_id" integer,
	"employee_no" text NOT NULL,
	"staff_name" text NOT NULL,
	"department_name" text NOT NULL,
	"designation" text NOT NULL,
	"days_in_month" integer NOT NULL,
	"days_not_employed" integer DEFAULT 0 NOT NULL,
	"lwp_days" numeric(4, 1) DEFAULT 0 NOT NULL,
	"days_payable" numeric(4, 1) NOT NULL,
	"basic" integer DEFAULT 0 NOT NULL,
	"hra" integer DEFAULT 0 NOT NULL,
	"conveyance" integer DEFAULT 0 NOT NULL,
	"other_allowance" integer DEFAULT 0 NOT NULL,
	"earned_basic" integer DEFAULT 0 NOT NULL,
	"earned_hra" integer DEFAULT 0 NOT NULL,
	"earned_conveyance" integer DEFAULT 0 NOT NULL,
	"earned_other_allowance" integer DEFAULT 0 NOT NULL,
	"gross_earned" integer DEFAULT 0 NOT NULL,
	"pf" integer DEFAULT 0 NOT NULL,
	"esi" integer DEFAULT 0 NOT NULL,
	"professional_tax" integer DEFAULT 0 NOT NULL,
	"tds" integer DEFAULT 0 NOT NULL,
	"other_deduction" integer DEFAULT 0 NOT NULL,
	"deductions_total" integer DEFAULT 0 NOT NULL,
	"additions" integer DEFAULT 0 NOT NULL,
	"extra_deductions" integer DEFAULT 0 NOT NULL,
	"net_pay" integer DEFAULT 0 NOT NULL,
	"unrecovered" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_line_month_staff_unique" UNIQUE("payroll_month_id","staff_id"),
	CONSTRAINT "payroll_line_payroll_month_id_payroll_month_id_fk" FOREIGN KEY ("payroll_month_id") REFERENCES "public"."payroll_month"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_line_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_line_structure_id_salary_structure_id_fk" FOREIGN KEY ("structure_id") REFERENCES "public"."salary_structure"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_line_text_check" CHECK (btrim("employee_no") <> '' AND btrim("staff_name") <> '' AND btrim("department_name") <> '' AND btrim("designation") <> ''),
	CONSTRAINT "payroll_line_amounts_check" CHECK ("basic" BETWEEN 0 AND 10000000 AND "hra" BETWEEN 0 AND 10000000 AND "conveyance" BETWEEN 0 AND 10000000 AND "other_allowance" BETWEEN 0 AND 10000000 AND "pf" BETWEEN 0 AND 10000000 AND "esi" BETWEEN 0 AND 10000000 AND "professional_tax" BETWEEN 0 AND 10000000 AND "tds" BETWEEN 0 AND 10000000 AND "other_deduction" BETWEEN 0 AND 10000000 AND "earned_basic" >= 0 AND "earned_hra" >= 0 AND "earned_conveyance" >= 0 AND "earned_other_allowance" >= 0 AND "gross_earned" >= 0 AND "deductions_total" >= 0 AND "additions" >= 0 AND "extra_deductions" >= 0 AND "net_pay" >= 0 AND "unrecovered" >= 0),
	CONSTRAINT "payroll_line_days_check" CHECK ("days_in_month" BETWEEN 28 AND 31 AND "days_not_employed" BETWEEN 0 AND "days_in_month" AND "lwp_days" >= 0 AND "lwp_days" * 2 = trunc("lwp_days" * 2) AND "days_payable" = "days_in_month" - "days_not_employed" - "lwp_days" AND "days_payable" >= 0),
	CONSTRAINT "payroll_line_earned_check" CHECK ("earned_basic" <= "basic" AND "earned_hra" <= "hra" AND "earned_conveyance" <= "conveyance" AND "earned_other_allowance" <= "other_allowance" AND "gross_earned" = "earned_basic" + "earned_hra" + "earned_conveyance" + "earned_other_allowance"),
	CONSTRAINT "payroll_line_deductions_check" CHECK ("deductions_total" = "pf" + "esi" + "professional_tax" + "tds" + "other_deduction"),
	CONSTRAINT "payroll_line_net_check" CHECK ("net_pay" - "unrecovered" = "gross_earned" + "additions" - "deductions_total" - "extra_deductions" AND ("net_pay" = 0 OR "unrecovered" = 0)),
	CONSTRAINT "payroll_line_not_set_check" CHECK ("structure_id" IS NOT NULL OR ("basic" = 0 AND "hra" = 0 AND "conveyance" = 0 AND "other_allowance" = 0 AND "gross_earned" = 0 AND "deductions_total" = 0 AND "additions" = 0 AND "extra_deductions" = 0 AND "net_pay" = 0 AND "unrecovered" = 0))
);--> statement-breakpoint
ALTER TABLE "payroll_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "payroll_line" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "payroll_line_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payroll_adjustment" (
	"id" serial PRIMARY KEY NOT NULL,
	"payroll_line_id" integer NOT NULL,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payroll_adjustment_payroll_line_id_payroll_line_id_fk" FOREIGN KEY ("payroll_line_id") REFERENCES "public"."payroll_line"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_adjustment_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "payroll_adjustment_kind_check" CHECK ("kind" IN ('arrears', 'bonus', 'extra_deduction')),
	CONSTRAINT "payroll_adjustment_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000),
	CONSTRAINT "payroll_adjustment_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
ALTER TABLE "payroll_adjustment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "payroll_adjustment" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "payroll_adjustment_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_line_staff_idx" ON "payroll_line" ("staff_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_line_structure_idx" ON "payroll_line" ("structure_id") WHERE "structure_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_adjustment_line_idx" ON "payroll_adjustment" ("payroll_line_id", "created_at");
