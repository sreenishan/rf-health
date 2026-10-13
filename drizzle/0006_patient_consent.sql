-- Patient consent recorded at registration (see registerPatient in
-- src/app/actions/patients.ts). Rows are only ever inserted: the wording the
-- clerk confirmed is kept verbatim with its version id. Existing patients get
-- no row (nothing is backfilled), so their record shows "Consent not recorded".
-- Like every table: RLS on, nothing granted to Supabase's public API roles.
CREATE TABLE IF NOT EXISTS "patient_consent" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"purpose" text DEFAULT 'registration' NOT NULL,
	"text_version" text NOT NULL,
	"consent_text" text NOT NULL,
	"given" boolean NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"recorded_by" integer,
	CONSTRAINT "patient_consent_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_consent_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_consent_patient_id_idx" ON "patient_consent" ("patient_id");--> statement-breakpoint
ALTER TABLE "patient_consent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "patient_consent" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "patient_consent_id_seq" FROM anon, authenticated;
