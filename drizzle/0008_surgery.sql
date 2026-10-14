-- Surgery cases and operating-theatre scheduling (owner-approved workflow).
--
--   tentative -> under_review -> a doctor's decision:
--     fit -> scheduled -> completed
--     not_fit                          (final for this case)
--     deferred        (review-on date and reason) -> back to under_review
--     investigations  (what is still needed)      -> back to under_review
--   Any state that is not final may be cancelled with a reason.
--
-- Forward-only: nothing is deleted, and a closed case is planned again as a new
-- row. surgery_event keeps every status move (and every reschedule) with the
-- user who made it; a decision event also keeps its notes and details, so a
-- later decision never erases an earlier one. A reschedule is also written to
-- audit_log.
--
-- Surgery capability is configuration (specialty.performs_surgery), checked by
-- the actions when a case is planned or scheduled. "specialty" is the surgeon's
-- specialty name when the case was planned, kept so the case reads the same if
-- the specialty is later deactivated or stops performing surgery. There is no
-- foreign key to specialty: records file a specialty by name (see 0009).
--
-- A tentative date and a preferred theatre reserve nothing. Only scheduling
-- does, and overlapping theatre or surgeon bookings are refused by the actions
-- under an advisory lock on the theatre and a row lock on the surgeon (see
-- claimSlot in src/app/actions/surgery.ts). Theatres are a fixed list in
-- src/lib/surgery.ts (there is no theatre master), so "theatre" is text.
--
-- The checks below back the server actions: the status and decision
-- vocabularies; a scheduled or completed case always has its slot and was found
-- fit; a decision always says who made it, when, and why; a deferral has its
-- review-on date; an investigations request says what is needed; a cancelled
-- case has its reason.
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads them.
CREATE TABLE IF NOT EXISTS "surgery" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"procedure_name" text NOT NULL,
	"surgeon_id" integer NOT NULL,
	"specialty" text NOT NULL,
	"tentative_date" timestamp with time zone,
	"preferred_theatre" text,
	"theatre" text,
	"scheduled_at" timestamp with time zone,
	"duration_minutes" integer,
	"anaesthesia" text,
	"notes" text,
	"status" text DEFAULT 'tentative' NOT NULL,
	"status_reason" text,
	"decision" text,
	"decision_notes" text,
	"decision_by" integer,
	"decision_at" timestamp with time zone,
	"review_on" timestamp with time zone,
	"investigations_required" text,
	"investigation_orders" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone NOT NULL,
	"status_at" timestamp with time zone,
	CONSTRAINT "surgery_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_surgeon_id_consultant_id_fk" FOREIGN KEY ("surgeon_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_decision_by_app_user_id_fk" FOREIGN KEY ("decision_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_status_check" CHECK ("status" IN (
		'tentative', 'under_review', 'fit', 'not_fit', 'deferred', 'investigations', 'scheduled', 'completed', 'cancelled'
	)),
	CONSTRAINT "surgery_decision_check" CHECK ("decision" IS NULL OR "decision" IN ('fit', 'not_fit', 'deferred', 'investigations')),
	-- A decision is never anonymous, undated or unexplained.
	CONSTRAINT "surgery_decision_complete_check" CHECK (
		"decision" IS NULL
		OR ("decision_notes" IS NOT NULL AND "decision_by" IS NOT NULL AND "decision_at" IS NOT NULL)
	),
	-- A case sitting in a decision state carries that decision.
	CONSTRAINT "surgery_decision_status_check" CHECK (
		"status" NOT IN ('fit', 'not_fit', 'deferred', 'investigations') OR "decision" IS NOT DISTINCT FROM "status"
	),
	-- Only a case found fit is ever scheduled.
	CONSTRAINT "surgery_scheduled_fit_check" CHECK (
		"status" NOT IN ('scheduled', 'completed') OR "decision" IS NOT DISTINCT FROM 'fit'
	),
	CONSTRAINT "surgery_deferred_review_on_check" CHECK ("status" <> 'deferred' OR "review_on" IS NOT NULL),
	CONSTRAINT "surgery_investigations_check" CHECK ("status" <> 'investigations' OR "investigations_required" IS NOT NULL),
	CONSTRAINT "surgery_investigation_orders_check" CHECK (jsonb_typeof("investigation_orders") = 'array'),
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
	"detail" jsonb,
	"at" timestamp with time zone NOT NULL,
	"by_user" integer,
	CONSTRAINT "surgery_event_surgery_id_surgery_id_fk" FOREIGN KEY ("surgery_id") REFERENCES "public"."surgery"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_event_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "surgery_event_status_check" CHECK (
		"to_status" IN ('tentative', 'under_review', 'fit', 'not_fit', 'deferred', 'investigations', 'scheduled', 'completed', 'cancelled')
		AND ("from_status" IS NULL OR "from_status" IN (
			'tentative', 'under_review', 'fit', 'not_fit', 'deferred', 'investigations', 'scheduled', 'completed', 'cancelled'
		))
	)
);--> statement-breakpoint
-- The surgery list reads by status (and by status and time); the clash check
-- reads a theatre's or a surgeon's scheduled cases around one start time; the
-- patient record lists a patient's cases; the case record lists its events.
CREATE INDEX IF NOT EXISTS "surgery_status_scheduled_at_idx" ON "surgery" ("status", "scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_theatre_scheduled_at_idx" ON "surgery" ("theatre", "scheduled_at") WHERE "status" = 'scheduled';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_surgeon_id_scheduled_at_idx" ON "surgery" ("surgeon_id", "scheduled_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_patient_id_idx" ON "surgery" ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surgery_event_surgery_id_idx" ON "surgery_event" ("surgery_id");--> statement-breakpoint
ALTER TABLE "surgery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "surgery_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "surgery" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "surgery_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "surgery_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "surgery_event_id_seq" FROM anon, authenticated;
