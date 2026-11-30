-- Every clinical department its own template (owner request, 30 Nov 2026):
-- twelve more specialties, each writing its notes in a template of its own.
-- Data only: twelve rows in the Specialties master. No table, column, CHECK
-- or index changes, and no existing row is changed (schema.ts is unchanged;
-- drizzle-kit generate --custom copied the 0036 snapshot).
--
-- ORDER: apply 0036_specialty_templates before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- SPECIALTIES, as src/lib/seed/specialties.ts seeds them (keep in step):
--   Neurology          template neurology,          does not perform surgery
--   Nephrology         template nephrology,         does not perform surgery
--   Gastroenterology   template gastroenterology,   does not perform surgery
--   Pulmonology        template pulmonology,        does not perform surgery
--   Endocrinology      template endocrinology,      does not perform surgery
--   Rheumatology       template rheumatology,       does not perform surgery
--   Medical Oncology   template medical-oncology,   does not perform surgery
--   Psychiatry         template psychiatry,         does not perform surgery
--   Urology            template urology,            performs surgery
--   Dental             template dental,             performs surgery
--   Anaesthesiology    template anaesthesiology,    does not perform surgery
--   Physiotherapy      template physiotherapy,      does not perform surgery
-- "Performs surgery" puts a specialty's consultants on the list a surgery is
-- planned with (operating theatre). Urology operates in theatre; Dental does
-- too (its oral and maxillofacial surgeon: impacted teeth and jaw fractures
-- under general anaesthesia). Endoscopy, bronchoscopy, dialysis access,
-- chemotherapy and anaesthesia itself are not planned as their specialty's
-- own surgeries, so the others do not; an administrator changes the flag in
-- Masters, Specialties.
--
-- Each template (src/lib/templates/<key>.json) is a DRAFT clinical template,
-- to be reviewed by a consultant of its specialty before production use, so
-- each row is added INACTIVE (active = false), as 0021 added Ophthalmology and
-- 0036 the four before these: it is not offered for booking or new
-- consultants until an administrator turns it on in Masters, Specialties
-- after that review (the demo seed and Reset Demo turn them on, so the demo
-- shows them).
--
-- ON CONFLICT DO NOTHING: a specialty of that name (in any case,
-- specialty_name_lower_uniq) already on file is left exactly as it is, its
-- active flag, its template and its surgery flag included. A hospital that
-- added Nephrology (say) on the general template keeps it there until an
-- administrator chooses the new template for it. The consultation tariffs
-- ("<Specialty> Consultation", Masters, Services) and the consultants are
-- added in the masters; this file adds neither. A template version row
-- (clinical_template_version) is written the first time a note is signed in
-- it, as for every template; this file adds none.
--
-- Running it again changes nothing.
INSERT INTO "specialty" ("name", "template_key", "performs_surgery", "active") VALUES
	('Neurology', 'neurology', false, false),
	('Nephrology', 'nephrology', false, false),
	('Gastroenterology', 'gastroenterology', false, false),
	('Pulmonology', 'pulmonology', false, false),
	('Endocrinology', 'endocrinology', false, false),
	('Rheumatology', 'rheumatology', false, false),
	('Medical Oncology', 'medical-oncology', false, false),
	('Psychiatry', 'psychiatry', false, false),
	('Urology', 'urology', true, false),
	('Dental', 'dental', true, false),
	('Anaesthesiology', 'anaesthesiology', false, false),
	('Physiotherapy', 'physiotherapy', false, false)
ON CONFLICT DO NOTHING;
