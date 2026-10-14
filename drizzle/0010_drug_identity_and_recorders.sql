-- Drug identity from prescription to dispense (HMIS-002, 007, 023, 033) and
-- nursing attribution (HMIS-014). Additive only: six nullable columns with their
-- foreign keys. No existing row is rewritten, so every prescription, vitals set
-- and nursing note already on file keeps exactly what it had (all new columns
-- read NULL on them).
--
-- prescription.drug_id: the drug-master item the prescriber chose on the pad
-- (src/app/(app)/doctor/_lib/order-pad.tsx, addPrescription). NULL on a line
-- written before 0010 and on a drug the hospital pharmacy does not stock
-- (written as free text). Pharmacy dispenses a line only from batches of this
-- exact drug (dispenseLine refuses any other batch).
--
-- prescription.mapped_drug_id, mapped_by, mapped_at: on a line without drug_id,
-- the stock item the pharmacist explicitly chose for it at the counter, who
-- chose it and when (mapPrescriptionDrug). Never inferred: until a pharmacist
-- chooses, the line cannot be issued. A line with drug_id is never mapped.
--
-- vitals.recorded_by, nursing_note.recorded_by: the signed-in login that
-- recorded the reading or note (recordOpdVitals, addWardVitals,
-- addNursingNote). Rows recorded before 0010 stay NULL and read "Recorder not
-- recorded".
--
-- ADD COLUMN IF NOT EXISTS skips the whole clause (constraint included) when the
-- column is already there, so this file can be run again safely.
ALTER TABLE "prescription" ADD COLUMN IF NOT EXISTS "drug_id" integer CONSTRAINT "prescription_drug_id_drug_id_fk" REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription" ADD COLUMN IF NOT EXISTS "mapped_drug_id" integer CONSTRAINT "prescription_mapped_drug_id_drug_id_fk" REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription" ADD COLUMN IF NOT EXISTS "mapped_by" integer CONSTRAINT "prescription_mapped_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription" ADD COLUMN IF NOT EXISTS "mapped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vitals" ADD COLUMN IF NOT EXISTS "recorded_by" integer CONSTRAINT "vitals_recorded_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nursing_note" ADD COLUMN IF NOT EXISTS "recorded_by" integer CONSTRAINT "nursing_note_recorded_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
