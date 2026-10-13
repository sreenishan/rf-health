-- Specialties master (Masters, Specialties). A specialty names the note template
-- its consultations are written in, whether it performs surgery, and the
-- clinical fields the administrator added to its notes (template_fields: a JSON
-- array of field definitions, never deleted, only deactivated); nothing else in
-- the system is specialty-specific. consultant, encounter and
-- appointment keep "department" as text holding the specialty's name, with no
-- foreign key, so existing rows and history are untouched (the application
-- never renames a specialty). Like every table: RLS on, nothing granted to
-- Supabase's public API roles; only the server reads it.
CREATE TABLE IF NOT EXISTS "specialty" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"template_key" text DEFAULT 'general-consultation' NOT NULL,
	"performs_surgery" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"template_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "specialty_name_unique" UNIQUE("name")
);--> statement-breakpoint
-- Names are unique ignoring case, so "Cardiology" and "cardiology" cannot both exist.
CREATE UNIQUE INDEX IF NOT EXISTS "specialty_name_lower_uniq" ON "specialty" (lower("name"));--> statement-breakpoint
ALTER TABLE "specialty" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "specialty" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "specialty_id_seq" FROM anon, authenticated;--> statement-breakpoint
-- The four specialties the system shipped with, each keeping the template it
-- already used, so an existing database behaves exactly as before. The
-- administrator can change the template and the surgery flag afterwards.
-- Keep in step with SEED_SPECIALTIES in src/lib/seed/specialties.ts.
INSERT INTO "specialty" ("name", "template_key", "performs_surgery") VALUES
	('General Medicine', 'general-medicine', false),
	('Orthopaedics', 'orthopaedics', true),
	('Obstetrics & Gynaecology', 'obstetrics-gynaecology', true),
	('Paediatrics', 'paediatrics', false)
ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint
-- Any other department a consultant is already filed under becomes a specialty
-- too (generic template, no surgery), so every consultant's department is in the
-- master. On the shipped data this adds nothing.
INSERT INTO "specialty" ("name")
SELECT DISTINCT "department" FROM "consultant" WHERE "department" <> ''
ON CONFLICT DO NOTHING;
