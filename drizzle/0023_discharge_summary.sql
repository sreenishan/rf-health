-- Hospital feedback step 3: Summaries (owner approval, 17 Nov 2026).
-- Additive: three new tables with their CHECKs and two indexes. No existing
-- table, column or row is changed: stays discharged before 0023 keep their
-- discharge summary as a signed clinical_note (template 'discharge-summary')
-- and admission.discharge_type keeps its free-text values; nothing is
-- migrated.
--
-- ORDER: apply 0022_calendar_event before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- discharge_summary: the discharge summary of one stay, one per admission
-- (UNIQUE admission_id). A doctor saves it as a draft at any time during the
-- stay (updated in place, each save written to audit_log), signs it (locked
-- from then on; a correction is an addendum), and dischargePatient refuses a
-- stay whose summary is not signed. The first time a print-capable role opens
-- the signed summary's print page records first_printed_by/at and moves the
-- status to printed (one write). Structured fields, no template payload.
-- CHECKs:
--   discharge_summary_status_check   status is draft, signed or printed
--   discharge_summary_type_check     discharge_type is empty (a draft not yet
--                                    decided) or normal, on_request, lama,
--                                    referred, absconded or death
--   discharge_summary_death_check    a death has its date and time and both
--                                    causes (not blank); any other type has
--                                    none of the three
--   discharge_summary_signed_check   a draft has no signer; a signed or
--                                    printed summary has its signer, time,
--                                    discharge type, final diagnosis and
--                                    course in hospital
--   discharge_summary_printed_check  first_printed_by/at are both set exactly
--                                    when the status is printed
--
-- discharge_medication: the take-home medicines of a summary, shaped as a
-- prescription line (drug as printed, drug master item when the name is one,
-- dose, frequency, duration, notes, sort order). Replaced as a set while the
-- summary is a draft; never changed once it is signed.
--   discharge_medication_line_check  drug, dose, frequency and duration not blank
--   Index: discharge_medication_summary_sort_idx UNIQUE (discharge_summary_id,
--   sort_order), the read of one summary's lines in order.
--
-- discharge_summary_addendum: a signed correction to a signed summary (text,
-- reason, doctor, time). Only ever inserted, audited in its transaction.
--   discharge_summary_addendum_text_check  text and reason not blank
--   Index: discharge_summary_addendum_summary_idx (discharge_summary_id).
--
-- Two foreign keys are named by hand in schema.ts (drizzle-kit's own names
-- are 65 and 71 characters, past the 63 Postgres keeps):
-- discharge_medication_summary_fk and discharge_summary_addendum_summary_fk.
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "discharge_summary" (
	"id" serial PRIMARY KEY NOT NULL,
	"admission_id" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"final_diagnosis" text,
	"treatment_given" text,
	"course_in_hospital" text,
	"procedures" text,
	"condition_at_discharge" text,
	"investigations_summary" text,
	"advice" text,
	"diet" text,
	"red_flags" text,
	"follow_up_date" date,
	"follow_up_consultant_id" integer,
	"discharge_type" text,
	"death_at" timestamp with time zone,
	"death_immediate_cause" text,
	"death_underlying_cause" text,
	"signed_by" integer,
	"signed_at" timestamp with time zone,
	"first_printed_by" integer,
	"first_printed_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discharge_summary_admission_id_unique" UNIQUE("admission_id"),
	CONSTRAINT "discharge_summary_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_follow_up_consultant_id_consultant_id_fk" FOREIGN KEY ("follow_up_consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_signed_by_app_user_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_first_printed_by_app_user_id_fk" FOREIGN KEY ("first_printed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_status_check" CHECK ("status" IN ('draft', 'signed', 'printed')),
	CONSTRAINT "discharge_summary_type_check" CHECK ("discharge_type" IS NULL OR "discharge_type" IN ('normal', 'on_request', 'lama', 'referred', 'absconded', 'death')),
	CONSTRAINT "discharge_summary_death_check" CHECK (("discharge_type" = 'death' AND "death_at" IS NOT NULL AND btrim(coalesce("death_immediate_cause", '')) <> '' AND btrim(coalesce("death_underlying_cause", '')) <> '') OR ("discharge_type" IS DISTINCT FROM 'death' AND "death_at" IS NULL AND "death_immediate_cause" IS NULL AND "death_underlying_cause" IS NULL)),
	CONSTRAINT "discharge_summary_signed_check" CHECK (("status" = 'draft' AND "signed_by" IS NULL AND "signed_at" IS NULL) OR ("status" IN ('signed', 'printed') AND "signed_by" IS NOT NULL AND "signed_at" IS NOT NULL AND "discharge_type" IS NOT NULL AND btrim(coalesce("final_diagnosis", '')) <> '' AND btrim(coalesce("course_in_hospital", '')) <> '')),
	CONSTRAINT "discharge_summary_printed_check" CHECK (("status" <> 'printed' AND "first_printed_by" IS NULL AND "first_printed_at" IS NULL) OR ("status" = 'printed' AND "first_printed_by" IS NOT NULL AND "first_printed_at" IS NOT NULL))
);--> statement-breakpoint
ALTER TABLE "discharge_summary" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "discharge_summary" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "discharge_summary_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discharge_medication" (
	"id" serial PRIMARY KEY NOT NULL,
	"discharge_summary_id" integer NOT NULL,
	"drug_name" text NOT NULL,
	"drug_id" integer,
	"dose" text NOT NULL,
	"frequency" text NOT NULL,
	"duration" text NOT NULL,
	"notes" text,
	"sort_order" integer NOT NULL,
	CONSTRAINT "discharge_medication_summary_fk" FOREIGN KEY ("discharge_summary_id") REFERENCES "public"."discharge_summary"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_medication_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_medication_line_check" CHECK (btrim("drug_name") <> '' AND btrim("dose") <> '' AND btrim("frequency") <> '' AND btrim("duration") <> '')
);--> statement-breakpoint
ALTER TABLE "discharge_medication" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "discharge_medication" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "discharge_medication_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discharge_medication_summary_sort_idx" ON "discharge_medication" ("discharge_summary_id", "sort_order");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discharge_summary_addendum" (
	"id" serial PRIMARY KEY NOT NULL,
	"discharge_summary_id" integer NOT NULL,
	"text" text NOT NULL,
	"reason" text NOT NULL,
	"authored_by" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "discharge_summary_addendum_summary_fk" FOREIGN KEY ("discharge_summary_id") REFERENCES "public"."discharge_summary"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_addendum_authored_by_app_user_id_fk" FOREIGN KEY ("authored_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discharge_summary_addendum_text_check" CHECK (btrim("text") <> '' AND btrim("reason") <> '')
);--> statement-breakpoint
ALTER TABLE "discharge_summary_addendum" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "discharge_summary_addendum" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "discharge_summary_addendum_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discharge_summary_addendum_summary_idx" ON "discharge_summary_addendum" ("discharge_summary_id");
