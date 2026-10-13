-- Database constraints behind the server-side guards in the actions. The actions
-- already refuse these cases with a message; the indexes make the database refuse
-- them too when two requests race, which a check-then-write at READ COMMITTED
-- cannot fully prevent. Every index here was checked against the dev data first.

-- One stay per encounter, one patient per bed, one bed per stay.
CREATE UNIQUE INDEX IF NOT EXISTS "admission_encounter_id_uniq" ON "admission" ("encounter_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bed_occupancy_open_bed_uniq" ON "bed_occupancy" ("bed_id") WHERE "to_ts" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bed_occupancy_open_admission_uniq" ON "bed_occupancy" ("admission_id") WHERE "to_ts" IS NULL;--> statement-breakpoint

-- A billable item is posted to the bill once.
CREATE UNIQUE INDEX IF NOT EXISTS "bill_posting_source_uniq" ON "bill_posting" ("encounter_id", "source_kind", "source_id");--> statement-breakpoint

-- One collected sample per lab order, and tube labels never repeat.
CREATE UNIQUE INDEX IF NOT EXISTS "lab_sample_lab_order_id_uniq" ON "lab_sample" ("lab_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lab_sample_sample_no_uniq" ON "lab_sample" ("sample_no");--> statement-breakpoint

-- One signed report per imaging study.
CREATE UNIQUE INDEX IF NOT EXISTS "radiology_report_order_uniq" ON "radiology_report" ("radiology_order_id");--> statement-breakpoint

-- A consultant's slot holds one appointment (the statuses in HOLDS_SLOT).
CREATE UNIQUE INDEX IF NOT EXISTS "appointment_slot_held_uniq" ON "appointment" ("consultant_id", "slot_at")
  WHERE "status" IN ('booked', 'confirmed', 'arrived', 'seen', 'no_show');--> statement-breakpoint

-- Foreign keys filtered on every billing, insurance, lab and ward screen. Postgres
-- does not index foreign keys on its own.
CREATE INDEX IF NOT EXISTS "encounter_payer_encounter_id_idx" ON "encounter_payer" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_result_lab_order_id_idx" ON "lab_result" ("lab_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dispense_encounter_id_idx" ON "dispense" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dispense_prescription_id_idx" ON "dispense" ("prescription_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nursing_note_admission_id_idx" ON "nursing_note" ("admission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_addendum_note_id_idx" ON "note_addendum" ("note_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "claim_encounter_id_idx" ON "claim" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "preauth_encounter_id_idx" ON "preauth" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bill_void_encounter_id_idx" ON "bill_void" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "triage_encounter_id_idx" ON "triage" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "encounter_diagnosis_encounter_id_idx" ON "encounter_diagnosis" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bill_line_created_at_idx" ON "bill_line" ("created_at");
