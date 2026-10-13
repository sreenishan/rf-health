-- Surgery and operating-theatre scheduling. A surgery is planned (procedure and
-- surgeon), then scheduled (theatre, start, expected duration), then completed;
-- a planned or scheduled surgery may instead be cancelled with a reason.
-- Forward-only: nothing is deleted, and a cancelled surgery is planned again as
-- a new row. surgery_event keeps every status move with the user who made it;
-- a reschedule is also written to audit_log. Theatres are a fixed list in
-- src/lib/surgery.ts (there is no theatre master), so "theatre" is text.
--
-- The checks below back the server actions: a scheduled or completed surgery
-- always has its slot, and a cancelled one always has its reason. Overlapping
-- theatre or surgeon bookings are refused by the actions under row and
-- advisory locks (see claimSlot in src/app/actions/surgery.ts).
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads them.
CREATE TABLE IF NOT EXISTS "surgery" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"procedure_name" text NOT NULL,
	"surgeon_id" integer NOT NULL,
	"theatre" text,
	"scheduled_at" timestamp with time zone,
	"duration_minutes" integer,
	"anaesthesia" text,
	"notes" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"status_reason" text,
	"created_by" integer,
	"created_at" timestamp with time zone NOT NULL,
	"status_at" timestamp with time zone,
	CONSTRAINT "surgery_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_surgeon_id_consultant_id_fk" FOREIGN KEY ("surgeon_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_status_check" CHECK ("status" IN ('planned', 'scheduled', 'completed', 'cancelled')),
	CONSTRAINT "surgery_slot_check" CHECK (
		"status" NOT IN ('scheduled', 'completed')
		OR ("scheduled_at" IS NOT NULL AND "theatre" IS NOT NULL AND "duration_minutes" IS NOT NULL)
	),
	CONSTRAINT "surgery_duration_check" CHECK ("duration_minutes" IS NULL OR "duration_minutes" > 0),
	CONSTRAINT "surgery_cancel_reason_check" CHECK ("status" <> 'cancelled' OR "status_reason" IS NOT NULL)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "surgery_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"surgery_id" integer NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"at" timestamp with time zone NOT NULL,
	"by_user" integer,
	CONSTRAINT "surgery_event_surgery_id_surgery_id_fk" FOREIGN KEY ("surgery_id") REFERENCES "public"."surgery"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_event_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
-- The OT list reads by status and time; the clash check reads a theatre's or a
-- surgeon's scheduled surgeries around one start time; the patient record
-- lists a patient's surgeries; the surgery record lists its events.
CREATE INDEX IF NOT EXISTS "surgery_status_scheduled_at_idx" ON "surgery" ("status", "scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_patient_id_idx" ON "surgery" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_surgeon_id_scheduled_at_idx" ON "surgery" ("surgeon_id", "scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_event_surgery_id_idx" ON "surgery_event" ("surgery_id");--> statement-breakpoint
ALTER TABLE "surgery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "surgery_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "surgery" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "surgery_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "surgery_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "surgery_event_id_seq" FROM anon, authenticated;
