-- Rollback for drizzle/0009_specialty.sql. RUN BY HAND ONLY (psql or the
-- Supabase SQL editor), after a backup, and only together with a deploy of code
-- that predates 0009: the application reads this table on every booking,
-- consultation and masters screen. The migrator never runs this file (it reads
-- only the migrations listed in drizzle/meta/_journal.json).
--
-- Drops only what 0009 created. consultant, encounter and appointment are not
-- touched: their "department" text never referenced this table. Specialties
-- added or edited in Masters are lost (their names stay on the consultants and
-- visits that used them), and so are the specialty fields defined on them
-- (template_fields). Notes already written with specialty fields keep their
-- values and the snapshot of the definitions in clinical_note.payload; code
-- that predates 0009 simply does not show them.
--
-- To let `npm run db:migrate` apply 0009 again afterwards, also delete its row
-- from drizzle.__drizzle_migrations (the newest row, whose created_at equals the
-- 0009 "when" in drizzle/meta/_journal.json).
DROP INDEX IF EXISTS "specialty_name_lower_uniq";
DROP TABLE IF EXISTS "specialty";
