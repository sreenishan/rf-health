-- Row Level Security on every table. The application connects server-side as the
-- table owner (not restricted by RLS); Supabase's public API roles get nothing.
ALTER TABLE "admission" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app_user" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "appointment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bed" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bed_occupancy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_line" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_posting" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bill_void" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claim" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "clinical_note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consultant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dispense" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drug" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drug_batch" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "encounter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "encounter_diagnosis" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "encounter_payer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hospital_profile" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "icd_code" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_result" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lab_sample" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "note_addendum" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "nursing_note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "preauth" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prescription" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "radiology_order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "radiology_report" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "service" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "session" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "triage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "vitals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ward" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ward_indent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;--> statement-breakpoint

-- Indexes for the queries the screens run most.
CREATE INDEX IF NOT EXISTS "patient_phone_idx" ON "patient" ("phone");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_name_idx" ON "patient" ("name");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "encounter_patient_id_idx" ON "encounter" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "encounter_status_idx" ON "encounter" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "encounter_started_at_idx" ON "encounter" ("started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_consultant_id_slot_at_idx" ON "appointment" ("consultant_id", "slot_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_slot_at_idx" ON "appointment" ("slot_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointment_patient_id_idx" ON "appointment" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bed_occupancy_bed_id_idx" ON "bed_occupancy" ("bed_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bed_occupancy_admission_id_idx" ON "bed_occupancy" ("admission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admission_encounter_id_idx" ON "admission" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_order_encounter_id_idx" ON "lab_order" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "radiology_order_encounter_id_idx" ON "radiology_order" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prescription_encounter_id_idx" ON "prescription" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bill_line_encounter_id_idx" ON "bill_line" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinical_note_encounter_id_idx" ON "clinical_note" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vitals_encounter_id_idx" ON "vitals" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_patient_id_idx" ON "audit_log" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_at_idx" ON "audit_log" ("at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "session_expires_at_idx" ON "session" ("expires_at");
