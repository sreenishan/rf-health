-- Specialty templates (owner request, 30 Nov 2026): four more specialties,
-- each writing its notes in a template of its own. Data only: four rows in
-- the Specialties master. No table, column, CHECK or index changes, and no
-- existing row is changed (schema.ts is unchanged; drizzle-kit generate
-- --custom copied the 0035 snapshot).
--
-- ORDER: apply 0035_ai_assistants before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- SPECIALTIES, as src/lib/seed/specialties.ts seeds them (keep in step):
--   Cardiology        template cardiology,       does not perform surgery
--   ENT               template ent,              performs surgery
--   General Surgery   template general-surgery,  performs surgery
--   Dermatology       template dermatology,      does not perform surgery
-- Each template (src/lib/templates/<key>.json) is a DRAFT clinical template,
-- to be reviewed by a consultant of its specialty before production use, so
-- each row is added INACTIVE (active = false), as 0021 added Ophthalmology:
-- it is not offered for booking or new consultants until an administrator
-- turns it on in Masters, Specialties after that review (the demo seed and
-- Reset Demo turn them on, so the demo shows them).
--
-- ON CONFLICT DO NOTHING: a specialty of that name (in any case,
-- specialty_name_lower_uniq) already on file is left exactly as it is, its
-- active flag, its template and its surgery flag included. The consultation
-- tariffs ("<Specialty> Consultation", Masters, Services) and the consultants
-- are added in the masters; this file adds neither. A template version row
-- (clinical_template_version) is written the first time a note is signed in
-- it, as for every template; this file adds none.
--
-- Running it again changes nothing.
INSERT INTO "specialty" ("name", "template_key", "performs_surgery", "active") VALUES
	('Cardiology', 'cardiology', false, false),
	('ENT', 'ent', true, false),
	('General Surgery', 'general-surgery', true, false),
	('Dermatology', 'dermatology', false, false)
ON CONFLICT DO NOTHING;
