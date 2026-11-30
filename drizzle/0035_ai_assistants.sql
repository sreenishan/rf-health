-- AI assistants (AI assistants lane, 30 Nov 2026): the administrator's AI
-- settings (the online-AI patient data consent) and the audit log of every AI
-- request.
--
-- Additive only: two new tables. No existing table, column or row is
-- changed, and nothing is backfilled. Until this is applied every AI
-- assistant stays off: the server reads ai_setting and writes ai_suggestion
-- for every request, and a missing table (SQLSTATE 42P01) means "no consent"
-- and "cannot audit", so nothing is sent to any model (@/lib/ai/server).
--
-- ORDER: apply after 0034_background_jobs (or in the same db:migrate run).
-- drizzle skips a migration whose journal 'when' is older than the newest one
-- already applied. Apply before (or with) the deploy that carries this code:
-- Reset Demo truncates WIPE_ORDER, which lists these tables.
--
-- ai_setting: the administrator's AI settings, one row (no row until the
-- administrator first saves; no row reads as "online AI not allowed").
--   ai_setting_single_row_check           id = 1
--   ai_setting_updated_check              updated_by and updated_at set
--                                         together
--
-- ai_suggestion: every AI request, for audit. Never the prompt itself and no
-- direct identifier: internal patient and encounter ids, a SHA-256 of the
-- de-identified prompt, and the de-identified answer.
--   ai_suggestion_feature_check           one of the seven assistants
--   ai_suggestion_provider_check          local or anthropic
--   ai_suggestion_model_check             1 to 200 characters
--   ai_suggestion_hash_check              64 lower-case hex digits (SHA-256)
--   ai_suggestion_counts_check            input_chars, redactions,
--                                         duration_ms 0 or more
--   ai_suggestion_status_check            ok or failed
--   ai_suggestion_error_check             a failed request names its error
--                                         (one of seven); an ok one has none
--   ai_suggestion_output_check            an ok request has its answer (1 to
--                                         20,000 characters); a failed one
--                                         none
--   ai_suggestion_outcome_check           accepted or rejected, only on an ok
--                                         request, with its time; or neither
--   ai_suggestion_requested_idx           the audit list, newest first
--   ai_suggestion_user_idx                one login's requests
--   ai_suggestion_encounter_idx           an encounter's requests
--   ai_suggestion_feature_idx             per assistant, newest first
--
-- RLS on, and Supabase's public API roles revoked from the two new tables and
-- the one sequence (ai_setting's id is a plain integer) (docs/CONVENTIONS.md).
CREATE TABLE IF NOT EXISTS "ai_setting" (
	"id" integer PRIMARY KEY NOT NULL,
	"allow_online_patient_data" boolean DEFAULT false NOT NULL,
	"updated_by" integer,
	"updated_at" timestamp with time zone,
	CONSTRAINT "ai_setting_single_row_check" CHECK ("id" = 1),
	CONSTRAINT "ai_setting_updated_check" CHECK (("updated_by" IS NULL) = ("updated_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_suggestion" (
	"id" serial PRIMARY KEY NOT NULL,
	"feature" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"requested_by" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"patient_id" integer,
	"encounter_id" integer,
	"input_hash" text NOT NULL,
	"input_chars" integer NOT NULL,
	"redactions" integer NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"output" text,
	"duration_ms" integer NOT NULL,
	"outcome" text,
	"outcome_at" timestamp with time zone,
	CONSTRAINT "ai_suggestion_feature_check" CHECK ("feature" IN ('discharge_summary', 'icd_coding', 'note_tidy', 'triage', 'interactions', 'lab_explainer', 'claim_check')),
	CONSTRAINT "ai_suggestion_provider_check" CHECK ("provider" IN ('local', 'anthropic')),
	CONSTRAINT "ai_suggestion_model_check" CHECK (char_length("model") BETWEEN 1 AND 200),
	CONSTRAINT "ai_suggestion_hash_check" CHECK ("input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ai_suggestion_counts_check" CHECK ("input_chars" >= 0 AND "redactions" >= 0 AND "duration_ms" >= 0),
	CONSTRAINT "ai_suggestion_status_check" CHECK ("status" IN ('ok', 'failed')),
	CONSTRAINT "ai_suggestion_error_check" CHECK (
		("status" = 'ok' AND "error" IS NULL)
		OR ("status" = 'failed' AND "error" IN ('timeout', 'network', 'http', 'refused', 'empty', 'bad_response', 'leak'))
	),
	CONSTRAINT "ai_suggestion_output_check" CHECK (
		("status" = 'ok' AND "output" IS NOT NULL AND char_length("output") BETWEEN 1 AND 20000)
		OR ("status" = 'failed' AND "output" IS NULL)
	),
	CONSTRAINT "ai_suggestion_outcome_check" CHECK (
		("outcome" IS NULL AND "outcome_at" IS NULL)
		OR ("outcome" IN ('accepted', 'rejected') AND "outcome_at" IS NOT NULL AND "status" = 'ok')
	)
);
--> statement-breakpoint
ALTER TABLE "ai_setting" ADD CONSTRAINT "ai_setting_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestion" ADD CONSTRAINT "ai_suggestion_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestion" ADD CONSTRAINT "ai_suggestion_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestion" ADD CONSTRAINT "ai_suggestion_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_suggestion_requested_idx" ON "ai_suggestion" ("requested_at" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_suggestion_user_idx" ON "ai_suggestion" ("requested_by", "requested_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_suggestion_encounter_idx" ON "ai_suggestion" ("encounter_id") WHERE "encounter_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_suggestion_feature_idx" ON "ai_suggestion" ("feature", "requested_at" DESC);--> statement-breakpoint
ALTER TABLE "ai_setting" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "ai_setting" FROM anon, authenticated;--> statement-breakpoint
ALTER TABLE "ai_suggestion" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "ai_suggestion" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "ai_suggestion_id_seq" FROM anon, authenticated;
