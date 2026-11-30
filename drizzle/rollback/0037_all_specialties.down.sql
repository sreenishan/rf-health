-- Rollback for drizzle/0037_all_specialties.sql. RUN BY HAND ONLY (psql or the
-- Supabase SQL editor), after a backup, and only together with a deploy of
-- code that predates 0037. The migrator never runs this file (it reads only
-- the migrations listed in drizzle/meta/_journal.json).
--
-- 0037 only inserts twelve rows into the Specialties master (Neurology,
-- Nephrology, Gastroenterology, Pulmonology, Endocrinology, Rheumatology,
-- Medical Oncology, Psychiatry, Urology, Dental, Anaesthesiology,
-- Physiotherapy). Code that predates 0037 does not know their templates: a
-- specialty whose template it does not know writes its new notes in the
-- general consultation template (templateKeyFor in src/lib/specialties.ts),
-- and a note already signed in one of them keeps its definition in
-- clinical_template_version, so it still reads.
--
-- DATA LOSS: none. The rows are NOT deleted: visits, appointments,
-- consultants, surgeries and notes may already name them. This file retires
-- them instead: each of the twelve rows 0037 added (matched by name and
-- template key, so a row an administrator had added under one of these names
-- with another template is left alone) is set inactive, so it is no longer
-- offered for booking or new consultants. Its history stays. A later re-apply
-- of 0037 leaves them inactive (ON CONFLICT DO NOTHING); turn each on again in
-- Masters, Specialties.
--
-- Only if none of the twelve is named anywhere yet (check first):
--   SELECT s.name,
--     (SELECT count(*) FROM encounter e WHERE e.department = s.name) AS visits,
--     (SELECT count(*) FROM consultant_specialty cs WHERE cs.specialty_id = s.id) AS consultants
--   FROM specialty s
--   WHERE s.template_key IN ('neurology', 'nephrology', 'gastroenterology',
--     'pulmonology', 'endocrinology', 'rheumatology', 'medical-oncology',
--     'psychiatry', 'urology', 'dental', 'anaesthesiology', 'physiotherapy');
-- may they be deleted by hand instead:
--   DELETE FROM specialty
--   WHERE (name, template_key) IN (('Neurology', 'neurology'),
--     ('Nephrology', 'nephrology'), ('Gastroenterology', 'gastroenterology'),
--     ('Pulmonology', 'pulmonology'), ('Endocrinology', 'endocrinology'),
--     ('Rheumatology', 'rheumatology'), ('Medical Oncology', 'medical-oncology'),
--     ('Psychiatry', 'psychiatry'), ('Urology', 'urology'), ('Dental', 'dental'),
--     ('Anaesthesiology', 'anaesthesiology'), ('Physiotherapy', 'physiotherapy'));
-- Take `npm run db:backup` (or db:backup:prod) first.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0037's "when"
-- in drizzle/meta/_journal.json):
--   * If 0037 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0037 again with a later deploy (its
--     inserts do nothing for a row still on file).
--   * If any later migration is applied, deleting the row does NOT bring 0037
--     back: roll back the later migrations first.
UPDATE "specialty" SET "active" = false
WHERE ("name", "template_key") IN (
	('Neurology', 'neurology'),
	('Nephrology', 'nephrology'),
	('Gastroenterology', 'gastroenterology'),
	('Pulmonology', 'pulmonology'),
	('Endocrinology', 'endocrinology'),
	('Rheumatology', 'rheumatology'),
	('Medical Oncology', 'medical-oncology'),
	('Psychiatry', 'psychiatry'),
	('Urology', 'urology'),
	('Dental', 'dental'),
	('Anaesthesiology', 'anaesthesiology'),
	('Physiotherapy', 'physiotherapy')
);
