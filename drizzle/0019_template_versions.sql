-- Specialty EMR Phase 1: clinical template versions (owner approval, Specialty
-- EMR brief). Additive only: one new table, one nullable column on
-- clinical_note with its foreign key and a partial index, and three CHECKs on
-- the new table. No existing row is rewritten.
--
-- ORDER: apply 0018_ward_round_notes_and_ordering_doctor before this file, or
-- in the same db:migrate run. drizzle skips a migration whose journal 'when' is
-- older than the newest one already applied.
--
-- WHY. The note templates are JSON files in src/lib/templates, and a note
-- stored only the template's key, so a signed note was re-rendered with
-- whatever the JSON says today. Each template now carries a version, and the
-- content hash of each version is recorded in src/lib/templates/versions.ts.
--
-- clinical_template_version: one row per template definition a note has been
-- signed in, written by the signing action (consultation, ward round, a
-- nurse's round note, discharge) in the same transaction as the note, once
-- per content hash (INSERT ... ON CONFLICT DO NOTHING), and never changed.
--   template_key, version   the template and its version; one row each
--                           (clinical_template_version_key_version_unique).
--   content_hash            SHA-256 (64 hex digits) of the definition's
--                           canonical JSON; unique.
--   definition              the whole template as signed: its sections and
--                           round sections, labels, options.
-- CHECKs: version 1 or more; the hash is 64 lower-case hex digits; the
-- definition is a JSON object naming the same key and version as its row.
--
-- clinical_note.template_version_id: the definition the note was signed in.
-- NULL on every note signed before this file (and on seeded notes): those keep
-- reading in the current template JSON, exactly as before. Its foreign key is
-- named clinical_note_template_version_fk (drizzle-kit's own name would be 65
-- characters, past the 63 Postgres keeps; schema.ts names it the same).
--
-- The new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT
-- EXISTS and the guarded CHECKs let this file run again safely.
CREATE TABLE IF NOT EXISTS "clinical_template_version" (
	"id" serial PRIMARY KEY NOT NULL,
	"template_key" text NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_template_version_content_hash_unique" UNIQUE("content_hash"),
	CONSTRAINT "clinical_template_version_key_version_unique" UNIQUE("template_key","version")
);--> statement-breakpoint
ALTER TABLE "clinical_template_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "clinical_template_version" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "clinical_template_version_id_seq" FROM anon, authenticated;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_template_version_version_check' AND conrelid = '"clinical_template_version"'::regclass
  ) THEN
    ALTER TABLE "clinical_template_version" ADD CONSTRAINT "clinical_template_version_version_check" CHECK ("version" >= 1);
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_template_version_hash_check' AND conrelid = '"clinical_template_version"'::regclass
  ) THEN
    ALTER TABLE "clinical_template_version" ADD CONSTRAINT "clinical_template_version_hash_check" CHECK ("content_hash" ~ '^[0-9a-f]{64}$');
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clinical_template_version_definition_check' AND conrelid = '"clinical_template_version"'::regclass
  ) THEN
    ALTER TABLE "clinical_template_version" ADD CONSTRAINT "clinical_template_version_definition_check" CHECK (jsonb_typeof("definition") = 'object' AND "definition"->>'key' = "template_key" AND "definition"->'version' = to_jsonb("version"));
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "clinical_note" ADD COLUMN IF NOT EXISTS "template_version_id" integer CONSTRAINT "clinical_note_template_version_fk" REFERENCES "public"."clinical_template_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinical_note_template_version_idx" ON "clinical_note" ("template_version_id") WHERE "template_version_id" IS NOT NULL;
