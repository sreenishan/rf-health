-- Hospital feedback round 1, Step 1 (owner approval of 13 Nov 2026). Additive
-- only: six nullable columns, their foreign keys and three CHECKs on existing
-- tables. No table is created (so no new RLS or REVOKE is needed: the three
-- tables keep the RLS and grants they already have), no index, and no existing
-- row is rewritten: every new column is NULL on every row on file, which is
-- what all three CHECKs allow.
--
-- ORDER: apply 0017_consents_patient_history before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- THE ORDERING DOCTOR (1.2a). lab_order.ordered_by and radiology_order.ordered_by:
-- the doctor's login that ordered the investigation (addLabOrder, from a
-- consultation or the inpatient chart). NULL on every order raised before this
-- file and on a study the radiology desk raises itself (raiseRadiologyOrder:
-- the desk is not the ordering doctor). The worklists say "Ordered by Dr X"
-- when it is set, else name the consultant treating the patient when the order
-- was raised (consultantAsOf), never whoever treats the patient now.
--
-- WARD ROUND NOTES ENTERED BY A NURSE (1.4). A nurse may write a ward round
-- note on the doctor's behalf from the nurse chart; any doctor confirms it.
-- clinical_note gains:
--   entered_by     the nurse's login. NULL: the author entered the note (every
--                  note before this file, every note a doctor writes).
--   on_behalf_of   the consultant who dictated it (consultant.id). Always set
--                  when entered_by is (clinical_note_entered_on_behalf_check).
--   confirmed_by   the doctor's login that confirmed it, and
--   confirmed_at   when; set together (clinical_note_confirmation_check), once,
--                  by confirmRoundNote, which also signs the note and makes that
--                  doctor its author (signed = true, authored_by).
-- A nurse-entered note is stored signed = false and authored_by NULL until it
-- is confirmed, and is signed exactly when it is confirmed
-- (clinical_note_entered_signed_check, a defensive CHECK: no nurse-entered note
-- reads as signed before a doctor confirmed it, nor confirmed but unsigned).
-- Notes a doctor writes are unchanged (signed, authored_by set, the four
-- columns NULL), and the CHECK does not apply to them.
--
-- ADD COLUMN IF NOT EXISTS skips a column (and its foreign key) already there,
-- and each CHECK is added only when it is missing, so this file can be run
-- again safely.
ALTER TABLE "lab_order" ADD COLUMN IF NOT EXISTS "ordered_by" integer CONSTRAINT "lab_order_ordered_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "radiology_order" ADD COLUMN IF NOT EXISTS "ordered_by" integer CONSTRAINT "radiology_order_ordered_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note" ADD COLUMN IF NOT EXISTS "entered_by" integer CONSTRAINT "clinical_note_entered_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note" ADD COLUMN IF NOT EXISTS "on_behalf_of" integer CONSTRAINT "clinical_note_on_behalf_of_consultant_id_fk" REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note" ADD COLUMN IF NOT EXISTS "confirmed_by" integer CONSTRAINT "clinical_note_confirmed_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_note" ADD COLUMN IF NOT EXISTS "confirmed_at" timestamp with time zone;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_note_confirmation_check' AND conrelid = '"clinical_note"'::regclass
  ) THEN
    ALTER TABLE "clinical_note" ADD CONSTRAINT "clinical_note_confirmation_check" CHECK (("confirmed_by" IS NULL) = ("confirmed_at" IS NULL));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_note_entered_on_behalf_check' AND conrelid = '"clinical_note"'::regclass
  ) THEN
    ALTER TABLE "clinical_note" ADD CONSTRAINT "clinical_note_entered_on_behalf_check" CHECK ("entered_by" IS NULL OR "on_behalf_of" IS NOT NULL);
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_note_entered_signed_check' AND conrelid = '"clinical_note"'::regclass
  ) THEN
    ALTER TABLE "clinical_note" ADD CONSTRAINT "clinical_note_entered_signed_check" CHECK ("entered_by" IS NULL OR "signed" = ("confirmed_at" IS NOT NULL));
  END IF;
END $$;
