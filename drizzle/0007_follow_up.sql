-- Follow-up management. A consultant recommends a review at the end of a
-- consultation; the front desk books it as an appointment; arrival marks it
-- attended. Forward-only: recommended -> booked -> attended, or recommended |
-- booked -> cancelled with a reason. due_on is the local (IST) midnight of the
-- due day. Like every table: RLS on, nothing granted to Supabase's public API
-- roles; only the server reads it.
CREATE TABLE IF NOT EXISTS "follow_up" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL CONSTRAINT "follow_up_patient_id_patient_id_fk" REFERENCES "public"."patient"("id"),
	"encounter_id" integer NOT NULL CONSTRAINT "follow_up_encounter_id_encounter_id_fk" REFERENCES "public"."encounter"("id"),
	"consultant_id" integer NOT NULL CONSTRAINT "follow_up_consultant_id_consultant_id_fk" REFERENCES "public"."consultant"("id"),
	"due_on" timestamp with time zone NOT NULL,
	"instructions" text NOT NULL,
	"status" text DEFAULT 'recommended' NOT NULL CONSTRAINT "follow_up_status_check" CHECK ("status" IN ('recommended', 'booked', 'attended', 'cancelled')),
	"appointment_id" integer CONSTRAINT "follow_up_appointment_id_appointment_id_fk" REFERENCES "public"."appointment"("id"),
	"cancel_reason" text,
	"created_by" integer CONSTRAINT "follow_up_created_by_app_user_id_fk" REFERENCES "public"."app_user"("id"),
	"created_at" timestamp with time zone NOT NULL,
	"status_at" timestamp with time zone
);--> statement-breakpoint

-- The worklist (status tabs by due date), a patient's history, a consultation's follow-up.
CREATE INDEX IF NOT EXISTS "follow_up_status_due_on_idx" ON "follow_up" ("status", "due_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_up_patient_id_idx" ON "follow_up" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_up_encounter_id_idx" ON "follow_up" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_up_consultant_id_due_on_idx" ON "follow_up" ("consultant_id", "due_on");--> statement-breakpoint

-- One follow-up per appointment: two clerks booking the same follow-up cannot
-- both link it (bookAppointment also refuses with a conditional update).
CREATE UNIQUE INDEX IF NOT EXISTS "follow_up_appointment_id_uniq" ON "follow_up" ("appointment_id") WHERE "appointment_id" IS NOT NULL;--> statement-breakpoint

-- One open follow-up per consultation (recommendFollowUp also refuses under a
-- lock on the encounter). A cancelled or attended one leaves room for another.
CREATE UNIQUE INDEX IF NOT EXISTS "follow_up_encounter_open_uniq" ON "follow_up" ("encounter_id") WHERE "status" IN ('recommended', 'booked');--> statement-breakpoint

ALTER TABLE "follow_up" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "follow_up" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "follow_up_id_seq" FROM anon, authenticated;
