-- Specialty EMR Phase 3: Ophthalmology and refraction (owner approval,
-- Specialty EMR brief). Additive: one new table with eight CHECKs and an
-- index, and one specialty row. No existing row is changed.
--
-- ORDER: apply 0020_consultant_specialties before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- SPECIALTY. Ophthalmology is added to the Specialties master, writing its
-- notes in the ophthalmology template (src/lib/templates/ophthalmology.json, a
-- DRAFT clinical template to be reviewed by an ophthalmologist before
-- production use) and performing surgery. INACTIVE (active = false): its
-- template is a draft pending clinical review, so it is not offered for
-- booking or new consultants until an administrator turns it on in Masters,
-- Specialties after that review (the demo seed and Reset Demo turn it on, so
-- the demo shows it). ON CONFLICT DO NOTHING: a specialty of that name (in
-- any case, specialty_name_lower_uniq) already on file is left exactly as it
-- is, its active flag and its template included. Its consultation tariff ("Ophthalmology
-- Consultation", Masters, Services) and its consultants are added in the
-- masters; this file adds neither.
--
-- refraction: one refraction work-up on a visit, recorded from the Refraction
-- Queue by a refractionist or a doctor (recordRefraction), only ever inserted
-- (a repeat reading is a new row). Right eye (od_*) and left eye (os_*):
-- unaided, pinhole and best corrected visual acuity (a Snellen value or CF,
-- HM, PL, NPL; the list is the app's), sphere, cylinder and add in dioptres
-- (numeric(5,2), 0.25 steps), axis in degrees, and the intraocular pressure of
-- each eye in mmHg with the method used, plus a note.
-- CHECKs:
--   refraction_axis_check         each axis 0 to 180
--   refraction_iop_check          each pressure 0 to 80
--   refraction_sphere_check       each sphere -30 to +30
--   refraction_cylinder_check     each cylinder -30 to +30
--   refraction_add_check          each add 0 to +10
--   refraction_power_step_check   every power a multiple of 0.25
--   refraction_iop_method_check   a method only with a pressure
--   refraction_has_reading_check  at least one reading in the row
--
-- The new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS, the guarded CHECKs and ON CONFLICT let this file run again.
CREATE TABLE IF NOT EXISTS "refraction" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"recorded_by" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"od_unaided_va" text,
	"os_unaided_va" text,
	"od_pinhole_va" text,
	"os_pinhole_va" text,
	"od_sphere" numeric(5, 2),
	"os_sphere" numeric(5, 2),
	"od_cylinder" numeric(5, 2),
	"os_cylinder" numeric(5, 2),
	"od_axis" integer,
	"os_axis" integer,
	"od_add" numeric(5, 2),
	"os_add" numeric(5, 2),
	"od_bcva" text,
	"os_bcva" text,
	"iop_od" integer,
	"iop_os" integer,
	"iop_method" text,
	"notes" text,
	CONSTRAINT "refraction_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "refraction_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
ALTER TABLE "refraction" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "refraction" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "refraction_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refraction_encounter_idx" ON "refraction" ("encounter_id", "recorded_at");--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_axis_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_axis_check" CHECK (("od_axis" IS NULL OR "od_axis" BETWEEN 0 AND 180) AND ("os_axis" IS NULL OR "os_axis" BETWEEN 0 AND 180));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_iop_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_iop_check" CHECK (("iop_od" IS NULL OR "iop_od" BETWEEN 0 AND 80) AND ("iop_os" IS NULL OR "iop_os" BETWEEN 0 AND 80));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_sphere_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_sphere_check" CHECK (("od_sphere" IS NULL OR "od_sphere" BETWEEN -30 AND 30) AND ("os_sphere" IS NULL OR "os_sphere" BETWEEN -30 AND 30));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_cylinder_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_cylinder_check" CHECK (("od_cylinder" IS NULL OR "od_cylinder" BETWEEN -30 AND 30) AND ("os_cylinder" IS NULL OR "os_cylinder" BETWEEN -30 AND 30));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_add_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_add_check" CHECK (("od_add" IS NULL OR "od_add" BETWEEN 0 AND 10) AND ("os_add" IS NULL OR "os_add" BETWEEN 0 AND 10));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_power_step_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_power_step_check" CHECK (mod(coalesce("od_sphere", 0) * 4, 1) = 0 AND mod(coalesce("os_sphere", 0) * 4, 1) = 0 AND mod(coalesce("od_cylinder", 0) * 4, 1) = 0 AND mod(coalesce("os_cylinder", 0) * 4, 1) = 0 AND mod(coalesce("od_add", 0) * 4, 1) = 0 AND mod(coalesce("os_add", 0) * 4, 1) = 0);
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_iop_method_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_iop_method_check" CHECK ("iop_method" IS NULL OR "iop_od" IS NOT NULL OR "iop_os" IS NOT NULL);
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refraction_has_reading_check' AND conrelid = '"refraction"'::regclass
  ) THEN
    ALTER TABLE "refraction" ADD CONSTRAINT "refraction_has_reading_check" CHECK (num_nonnulls("od_unaided_va", "os_unaided_va", "od_pinhole_va", "os_pinhole_va", "od_sphere", "os_sphere", "od_cylinder", "os_cylinder", "od_axis", "os_axis", "od_add", "os_add", "od_bcva", "os_bcva", "iop_od", "iop_os") > 0);
  END IF;
END $$;--> statement-breakpoint
INSERT INTO "specialty" ("name", "template_key", "performs_surgery", "active") VALUES
	('Ophthalmology', 'ophthalmology', true, false)
ON CONFLICT DO NOTHING;
