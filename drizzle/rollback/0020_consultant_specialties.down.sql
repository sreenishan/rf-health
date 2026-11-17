-- Rollback for drizzle/0020_consultant_specialties.sql. RUN BY HAND ONLY (psql
-- or the Supabase SQL editor), after a backup, and only together with a deploy
-- of code that predates 0020: the Consultants master, booking, Book OPD, the
-- consultation screen's visit specialty, surgery planning and hand-overs read
-- these, so code from 0020 on fails against a database without them. Roll
-- back 0021 first if it is applied. The migrator never runs this file (it
-- reads only the migrations listed in drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * consultant_specialty: every consultant's additional specialties. Each
--     consultant keeps consultant.department, which the app kept equal to the
--     primary specialty, so code that predates 0020 sees the primary only.
--   * consultant.designation: every designation recorded.
--   * consultant.active: an INACTIVE consultant becomes bookable again under
--     code that predates 0020. Review the inactive ones first:
--       SELECT id, name FROM consultant WHERE NOT active;
--   * Visits whose specialty was changed before their first note keep that
--     specialty (encounter.department) and its audit_log rows; nothing there
--     is rolled back.
-- Take `npm run db:backup` (or db:backup:prod) first.
--
-- It drops only what 0020 added (the table with its indexes, CHECK, keys and
-- sequence; the two consultant columns and their CHECK). No other table or
-- row is touched.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0020's "when"
-- in drizzle/meta/_journal.json):
--   * If 0020 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0020 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0020
--     back: the migrator applies only migrations newer than the newest history
--     row. Roll back the later migrations first.
DROP TABLE IF EXISTS "consultant_specialty";
ALTER TABLE "consultant" DROP CONSTRAINT IF EXISTS "consultant_designation_check";
ALTER TABLE "consultant" DROP COLUMN IF EXISTS "active";
ALTER TABLE "consultant" DROP COLUMN IF EXISTS "designation";
