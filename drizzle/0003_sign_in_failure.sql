-- Failed sign-ins, for throttling password guessing (see signIn in
-- src/app/actions/session.ts). Like every table: RLS on, nothing granted to
-- Supabase's public API roles; only the server reads it.
CREATE TABLE IF NOT EXISTS "sign_in_failure" (
	"id" serial PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sign_in_failure_username_at_idx" ON "sign_in_failure" ("username", "at");--> statement-breakpoint
ALTER TABLE "sign_in_failure" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "sign_in_failure" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "sign_in_failure_id_seq" FROM anon, authenticated;
