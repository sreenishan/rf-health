-- Hospital feedback step 2: Appointments become Calendar (owner approval,
-- 17 Nov 2026). Additive: one new table with four CHECKs and an index. No
-- existing table, column or row is changed; the appointment table and its
-- rows stay exactly as they are (read on the patient record only).
--
-- ORDER: apply 0021_ophthalmology_refraction before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- calendar_event: one NON-patient event on one doctor's calendar (a meeting,
-- a surgery block, leave, ward rounds or other), shown at /calendar and as the
-- doctor's current status on Book OPD Visit and the OPD Queue. Forward-only:
-- an event is cancelled with a reason (cancelled_at, cancelled_by,
-- cancel_reason), never deleted; its title, type, times, location and notes
-- may be corrected by the doctor who owns it or an administrator, each change
-- written to audit_log in the same transaction.
-- CHECKs:
--   calendar_event_type_check     type is meeting, surgery_block, leave, rounds or other
--   calendar_event_time_check     ends_at after starts_at
--   calendar_event_title_check    a title that is not blank
--   calendar_event_cancel_check   not cancelled (all three empty), or cancelled
--                                 with who, when and a reason that is not blank
-- Index: calendar_event_consultant_starts_idx (consultant_id, starts_at), the
-- read of one doctor's day or week.
--
-- The new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "calendar_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"consultant_id" integer NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"location" text,
	"notes" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" integer,
	"cancel_reason" text,
	CONSTRAINT "calendar_event_consultant_id_consultant_id_fk" FOREIGN KEY ("consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "calendar_event_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "calendar_event_cancelled_by_app_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "calendar_event_type_check" CHECK ("type" IN ('meeting', 'surgery_block', 'leave', 'rounds', 'other')),
	CONSTRAINT "calendar_event_time_check" CHECK ("ends_at" > "starts_at"),
	CONSTRAINT "calendar_event_title_check" CHECK (btrim("title") <> ''),
	CONSTRAINT "calendar_event_cancel_check" CHECK (("cancelled_at" IS NULL AND "cancelled_by" IS NULL AND "cancel_reason" IS NULL) OR ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND btrim(coalesce("cancel_reason", '')) <> ''))
);--> statement-breakpoint
ALTER TABLE "calendar_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "calendar_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "calendar_event_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calendar_event_consultant_starts_idx" ON "calendar_event" ("consultant_id", "starts_at");
