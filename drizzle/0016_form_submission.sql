-- One-time submission tokens (GAP-057 and the duplicate-submission findings of
-- the 16 Oct verification, DS-01..DS-70). Additive only: one new table. No
-- existing row is rewritten.
--
-- Every covered form carries a fresh random token, drawn on the server each
-- time the form is rendered (<SubmissionToken />, src/components/
-- submission-token.tsx). The action claims it inside the transaction that
-- writes the record (claimSubmission in src/lib/submission.ts):
--
--   INSERT ... ON CONFLICT (token) DO NOTHING
--
-- A second submission of the same rendered form (a double click without
-- JavaScript, a resubmitted page, the same post replayed back to back or at
-- the same moment) finds the token taken: it writes nothing and the screen
-- says "Already recorded: this form was sent once already." A claim made by a
-- transaction that rolls back (a refusal, an error) is undone with it, so the
-- form can be sent again. A post without a token keeps the behaviour it had
-- before this migration (old open pages keep working); the screens always
-- send one.
--
--   token       the random value the form carried (base64url, 16 to 64
--               characters); PRIMARY KEY, so a token is claimed at most once.
--   action      the server action that claimed it (registerPatient, ...).
--   user_id     the signed-in login that sent the form.
--   created_at  when it was claimed. Tokens older than 30 days are purged by
--               the claims themselves, a few at a time, through the index on
--               created_at (a form left open that long is simply sent as new).
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads and writes it.
--
-- CREATE ... IF NOT EXISTS skips what is already there, so this file can be run
-- again safely.
CREATE TABLE IF NOT EXISTS "form_submission" (
	"token" text PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"user_id" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "form_submission_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "form_submission_token_check" CHECK ("token" ~ '^[A-Za-z0-9_-]{16,64}$'),
	CONSTRAINT "form_submission_action_check" CHECK (btrim("action") <> '')
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "form_submission_created_at_idx" ON "form_submission" ("created_at");--> statement-breakpoint
ALTER TABLE "form_submission" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "form_submission" FROM anon, authenticated;
