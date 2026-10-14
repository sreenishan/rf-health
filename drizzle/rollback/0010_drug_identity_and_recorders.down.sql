-- Rollback for drizzle/0010_drug_identity_and_recorders.sql. RUN BY HAND ONLY
-- (psql or the Supabase SQL editor), after a backup, and only together with a
-- deploy of code that predates 0010: the prescription pad, the pharmacy counter,
-- the ward chart, the consultation screen and the printed prescription read or
-- write these columns, so code from 0010 on fails against a database without
-- them. The migrator never runs this file (it reads only the migrations listed
-- in drizzle/meta/_journal.json).
--
-- DATA LOSS: which drug-master item each prescription was written against, every
-- stock item a pharmacist chose for an older or free-text line (and who chose it,
-- and when), and who recorded every vitals set and nursing note since 0010 was
-- applied. The prescriptions, readings and notes themselves stay. Code that
-- predates 0010 matches prescriptions to stock by name again (HMIS-002). Take
-- `npm run db:backup` (or db:backup:prod) first.
--
-- It drops only the six columns 0010 added (their foreign keys go with them). No
-- other column, table or row is touched.
--
-- After running it, remove 0010's history row so the migrator would apply it
-- again: DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <0010's
-- "when" in drizzle/meta/_journal.json>;
ALTER TABLE "nursing_note" DROP COLUMN IF EXISTS "recorded_by";
ALTER TABLE "vitals" DROP COLUMN IF EXISTS "recorded_by";
ALTER TABLE "prescription" DROP COLUMN IF EXISTS "mapped_at";
ALTER TABLE "prescription" DROP COLUMN IF EXISTS "mapped_by";
ALTER TABLE "prescription" DROP COLUMN IF EXISTS "mapped_drug_id";
ALTER TABLE "prescription" DROP COLUMN IF EXISTS "drug_id";
