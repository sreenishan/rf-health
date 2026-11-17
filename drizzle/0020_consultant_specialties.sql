-- Specialty EMR Phase 2: consultants with several specialties (owner approval,
-- Specialty EMR brief). Additive: one new table (backfilled), two new columns
-- on consultant (nullable or defaulted), a partial unique index and three
-- CHECKs. No existing row is rewritten: consultant.department stays as it is.
--
-- ORDER: apply 0019_template_versions before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- consultant_specialty: the specialties a consultant practises, one row each
-- (consultant_specialty_consultant_specialty_unique), with exactly one primary
-- per consultant (consultant_specialty_one_primary, a partial unique index).
-- A specialty is withdrawn from a consultant by setting active false, never by
-- deleting the row; the primary is always active
-- (consultant_specialty_primary_active_check). consultant.department is kept
-- equal to the primary specialty's name by the app (saveConsultant writes both
-- in one transaction), so the reports, booking filters and surgery checks that
-- read it keep working.
--
-- BACKFILL: every consultant gets its consultant.department as its primary
-- specialty, matched to specialty.name case-insensitively (specialty names are
-- unique case-insensitively, specialty_name_lower_uniq, so at most one
-- matches). A consultant whose department matches no specialty gets no row
-- and keeps working through consultant.department alone, as before. ON
-- CONFLICT DO NOTHING makes it safe to run again.
--
-- consultant.designation: Consultant, Senior Consultant, Junior Consultant or
-- Resident, chosen in the Consultants master; NULL when not recorded (every
-- consultant on file). The CHECK refuses an empty or over-long value; the list
-- itself is the app's.
-- consultant.active: true for every consultant on file. An inactive consultant
-- is not offered for new bookings, visits, surgeries or hand-overs; their
-- history stays visible.
--
-- The new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS, the guarded CHECKs and ON CONFLICT let this file run again.
CREATE TABLE IF NOT EXISTS "consultant_specialty" (
	"id" serial PRIMARY KEY NOT NULL,
	"consultant_id" integer NOT NULL,
	"specialty_id" integer NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consultant_specialty_consultant_specialty_unique" UNIQUE("consultant_id","specialty_id"),
	CONSTRAINT "consultant_specialty_consultant_id_consultant_id_fk" FOREIGN KEY ("consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_specialty_specialty_id_specialty_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialty"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
ALTER TABLE "consultant_specialty" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "consultant_specialty" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "consultant_specialty_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consultant_specialty_one_primary" ON "consultant_specialty" ("consultant_id") WHERE "is_primary";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultant_specialty_specialty_idx" ON "consultant_specialty" ("specialty_id");--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'consultant_specialty_primary_active_check' AND conrelid = '"consultant_specialty"'::regclass
  ) THEN
    ALTER TABLE "consultant_specialty" ADD CONSTRAINT "consultant_specialty_primary_active_check" CHECK (NOT "is_primary" OR "active");
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "consultant" ADD COLUMN IF NOT EXISTS "designation" text;--> statement-breakpoint
ALTER TABLE "consultant" ADD COLUMN IF NOT EXISTS "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'consultant_designation_check' AND conrelid = '"consultant"'::regclass
  ) THEN
    ALTER TABLE "consultant" ADD CONSTRAINT "consultant_designation_check" CHECK ("designation" IS NULL OR (btrim("designation") <> '' AND length("designation") <= 60));
  END IF;
END $$;--> statement-breakpoint
INSERT INTO "consultant_specialty" ("consultant_id", "specialty_id", "is_primary", "active")
SELECT c."id", s."id", true, true
FROM "consultant" c
JOIN "specialty" s ON lower(s."name") = lower(c."department")
ON CONFLICT DO NOTHING;
