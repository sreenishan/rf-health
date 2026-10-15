-- Visit closure (GAP-004, GAP-009; owner decision). An OPD or casualty visit
-- (an encounter of type 'opd') can end in one of two terminal states instead of
-- going on through the consultation:
--
--   entered_in_error  opened by mistake (wrong patient, wrong consultant or
--                     department, duplicate visit), and only while nothing
--                     clinical or financial is recorded on it;
--   left_unseen       the patient left without being seen, only from waiting
--                     or vitals done.
--
-- Additive only: four nullable columns and one CHECK. encounter.status has
-- never had a CHECK (0000 to 0011 keep it as plain text; the vocabulary is
-- ENCOUNTER_STATUS in src/lib/constants.ts), so none is added for the two new
-- statuses. The CHECK below says only that a closed visit carries its closure:
-- the reason, who closed it and when. No row on file has either status, so the
-- check holds on every existing row, and no row is rewritten.
--
-- closed_reason: the fixed reason chosen (VISIT_CLOSURE_REASONS).
-- closed_note: the optional free text the closer added.
-- closed_by: the signed-in login that closed the visit. closed_at: when.
-- closeVisit (src/app/actions/visit.ts) writes them with the status and
-- ended_at in one conditional update, under the encounter's row lock, in the
-- same transaction as its audit row.
--
-- ADD COLUMN IF NOT EXISTS skips a column that is already there (its constraint
-- included), and the CHECK is added only when it is missing, so this file can
-- be run again safely.
ALTER TABLE "encounter" ADD COLUMN IF NOT EXISTS "closed_reason" text;--> statement-breakpoint
ALTER TABLE "encounter" ADD COLUMN IF NOT EXISTS "closed_note" text;--> statement-breakpoint
ALTER TABLE "encounter" ADD COLUMN IF NOT EXISTS "closed_by" integer CONSTRAINT "encounter_closed_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounter" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'encounter_closure_recorded_check' AND conrelid = '"encounter"'::regclass
  ) THEN
    ALTER TABLE "encounter" ADD CONSTRAINT "encounter_closure_recorded_check" CHECK (
      "status" NOT IN ('entered_in_error', 'left_unseen')
      OR ("closed_reason" IS NOT NULL AND "closed_by" IS NOT NULL AND "closed_at" IS NOT NULL)
    );
  END IF;
END $$;
