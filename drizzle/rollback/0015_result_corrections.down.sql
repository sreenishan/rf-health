-- Rollback for drizzle/0015_result_corrections.sql. RUN BY HAND ONLY (psql or
-- the Supabase SQL editor), after a backup, and only together with a deploy of
-- code that predates 0015: the lab and radiology screens, the printed lab and
-- radiology reports, the patient record, the doctor's investigation lists, the
-- discharge summary, the alerts and the correctLabResult, amendLabResult,
-- releaseLabReport and addRadiologyAddendum actions read or write these
-- columns and tables, so code from 0015 on fails against a database without
-- them. The migrator never runs this file (it reads only the migrations listed
-- in drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * lab_result_revision: every value's history (the value first entered or
--     first released, each change, its reason, note, who and when). The values
--     in force STAY on lab_result (corrected or amended, with their recomputed
--     flags), and code that predates 0015 shows them as plain results, with no
--     "Amended" and no original value: an amended released report then reads
--     as if it had been released that way.
--   * lab_order.amended_at / amended_by: which orders were amended.
--   * radiology_addendum: every addendum, its reason, signer and time. The
--     signed reports themselves are untouched (an addendum never changed one).
-- Each correction, amendment and addendum also wrote an audit_log row (entity
-- 'lab_order', action 'corrected' or 'amended', with each value's old and new
-- value; entity 'radiology_order', action 'addendum', with its text); those
-- rows stay, as every audit row does. Take `npm run db:backup` (or
-- db:backup:prod) first: it includes both tables and lab_order's columns.
--
-- It drops only what 0015 created (the two tables, with their indexes,
-- sequences, checks, foreign keys and grants; the CHECK and the two columns on
-- lab_order, the amended_by foreign key with its column). No other table or
-- row is touched.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0015's "when" in
-- drizzle/meta/_journal.json):
--   * If 0015 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0015 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0015
--     back: the migrator applies only migrations newer than the newest history
--     row. Leave the row in place and, to restore what it adds, run
--     drizzle/0015_result_corrections.sql by hand; or roll back the later
--     migrations first.
DROP TABLE IF EXISTS "radiology_addendum";
DROP TABLE IF EXISTS "lab_result_revision";
ALTER TABLE "lab_order" DROP CONSTRAINT IF EXISTS "lab_order_amended_marker_check";
ALTER TABLE "lab_order" DROP COLUMN IF EXISTS "amended_by";
ALTER TABLE "lab_order" DROP COLUMN IF EXISTS "amended_at";
