-- Credentials hygiene (HMIS-018, HMIS-150) and the security-event audit
-- (HMIS-019). Additive only: one new table and two nullable columns. No existing
-- row is rewritten.
--
-- app_user.must_change_password: true when the login's password was chosen by
-- someone else (the seed, an administrator creating the login, or an
-- administrator resetting it). A password sign-in then opens only My Account
-- until the user chooses their own password (changePassword clears it). Every
-- login already on file reads false, so nobody is locked into a change by this
-- migration; logins still on an old shared password are found with
-- `npm run db:check-passwords` and reset by the administrator.
--
-- session.method: how the session started, 'password' or 'one_click' (demo
-- mode). The forced password change applies to password sessions only, so
-- one-click demo sign-in is unaffected. Sessions from before 0011 read NULL.
--
-- security_event: one row per security or administrative event: sign-ins
-- (password, one-click, user switch, refused), sign-outs, login creation and
-- changes (role, disable, enable, password reset), own password changes,
-- demo-mode changes, Reset Demo and every masters change. Who did it
-- (actor_id; NULL when nobody was signed in), which login it was about
-- (target_user_id), the master record (entity, entity_id), what changed
-- (changes, never a password or a hash), and the request's IP address and
-- browser. Rows are only ever inserted by the app. Like every table: RLS on,
-- nothing granted to Supabase's public API roles.
--
-- ADD COLUMN IF NOT EXISTS and CREATE ... IF NOT EXISTS skip what is already
-- there, so this file can be run again safely.
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "must_change_password" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN IF NOT EXISTS "method" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"action" text NOT NULL,
	"actor_id" integer,
	"target_user_id" integer,
	"entity" text,
	"entity_id" integer,
	"summary" text NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ip" text,
	"user_agent" text,
	CONSTRAINT "security_event_actor_id_app_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "security_event_target_user_id_app_user_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_event_at_idx" ON "security_event" ("at", "id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_event_action_at_idx" ON "security_event" ("action", "at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_event_actor_id_idx" ON "security_event" ("actor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_event_target_user_id_idx" ON "security_event" ("target_user_id");--> statement-breakpoint
ALTER TABLE "security_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "security_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "security_event_id_seq" FROM anon, authenticated;
