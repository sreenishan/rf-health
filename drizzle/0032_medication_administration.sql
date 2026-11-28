-- Medication Administration Record (MAR; owner decisions, 28 Nov 2026).
-- Additive: two new tables with their CHECKs and indexes. No existing table,
-- column, constraint or row is changed, and nothing is backfilled: a stay's
-- dose chart starts empty and is filled as doses are recorded.
--
-- ORDER: apply after 0031_patient_identity (or in the same db:migrate run).
-- drizzle skips a migration whose journal 'when' is older than the newest one
-- already applied.
--
-- An inpatient's medicines are the prescription lines a doctor ordered on the
-- stay's encounter at or after the admission. The application works out each
-- line's due times from its frequency and duration (@/lib/mar); nothing about
-- the schedule is stored.
--
-- medication_administration: one row per dose recorded by a nurse or a
-- doctor, only ever inserted.
--   due_at           the scheduled time the row answers, or NULL for a dose
--                    given when required (SOS, or a line with no set times)
--   outcome          given, held, refused or missed
--   administered_at  when it was actually given (given only)
--   reason           why it was held, refused or missed (those only)
--   note             optional, on any outcome
--   recorded_by/at   who recorded it, and when
--
--   medication_administration_outcome_check  one of the four outcomes
--   medication_administration_given_check    given has a time and no reason;
--                                            the others a reason and no time
--   medication_administration_reason_check   3 to 500 characters
--   medication_administration_note_check     1 to 500 characters
--   medication_administration_due_check      a row with no due time is a
--                                            dose given (SOS)
--   medication_administration_scheduled_unique  one row per scheduled dose
--                                            (prescription, due time)
--   medication_administration_admission_idx  the stay's chart, by due time
--
-- medication_stop: a doctor stopping a medicine before its duration ends, at
-- most one per prescription line.
--   medication_stop_reason_check             3 to 500 characters
--
-- RLS on, and Supabase's public API roles revoked from both tables and their
-- sequences (docs/CONVENTIONS.md).
CREATE TABLE IF NOT EXISTS "medication_administration" (
	"id" serial PRIMARY KEY NOT NULL,
	"prescription_id" integer NOT NULL,
	"admission_id" integer NOT NULL,
	"due_at" timestamp with time zone,
	"outcome" text NOT NULL,
	"administered_at" timestamp with time zone,
	"reason" text,
	"note" text,
	"recorded_by" integer NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "medication_administration_prescription_id_prescription_id_fk" FOREIGN KEY ("prescription_id") REFERENCES "public"."prescription"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_administration_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_administration_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_administration_outcome_check" CHECK ("outcome" IN ('given', 'held', 'refused', 'missed')),
	CONSTRAINT "medication_administration_given_check" CHECK (("outcome" = 'given' AND "administered_at" IS NOT NULL AND "reason" IS NULL) OR ("outcome" <> 'given' AND "administered_at" IS NULL AND "reason" IS NOT NULL)),
	CONSTRAINT "medication_administration_reason_check" CHECK ("reason" IS NULL OR char_length(btrim("reason")) BETWEEN 3 AND 500),
	CONSTRAINT "medication_administration_note_check" CHECK ("note" IS NULL OR char_length(btrim("note")) BETWEEN 1 AND 500),
	CONSTRAINT "medication_administration_due_check" CHECK ("due_at" IS NOT NULL OR "outcome" = 'given')
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "medication_administration_scheduled_unique" ON "medication_administration" ("prescription_id", "due_at") WHERE "due_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medication_administration_admission_idx" ON "medication_administration" ("admission_id", "due_at");--> statement-breakpoint
ALTER TABLE "medication_administration" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "medication_administration" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "medication_administration_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "medication_stop" (
	"id" serial PRIMARY KEY NOT NULL,
	"prescription_id" integer NOT NULL,
	"reason" text NOT NULL,
	"stopped_by" integer NOT NULL,
	"stopped_at" timestamp with time zone NOT NULL,
	CONSTRAINT "medication_stop_prescription_id_unique" UNIQUE("prescription_id"),
	CONSTRAINT "medication_stop_prescription_id_prescription_id_fk" FOREIGN KEY ("prescription_id") REFERENCES "public"."prescription"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_stop_stopped_by_app_user_id_fk" FOREIGN KEY ("stopped_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_stop_reason_check" CHECK (char_length(btrim("reason")) BETWEEN 3 AND 500)
);--> statement-breakpoint
ALTER TABLE "medication_stop" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "medication_stop" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "medication_stop_id_seq" FROM anon, authenticated;
