-- Rollback for drizzle/0012_visit_closure.sql. RUN BY HAND ONLY (psql or the
-- Supabase SQL editor), after a backup, and only together with a deploy of code
-- that predates 0012: the queues, the casualty board, the patient record, the
-- consultation and vitals screens and the Close Visit action read or write these
-- columns, so code from 0012 on fails against a database without them. The
-- migrator never runs this file (it reads only the migrations listed in
-- drizzle/meta/_journal.json).
--
-- DATA LOSS: the reason, the note, who closed it and when, for every visit
-- closed since 0012 was applied. The visits keep their status
-- ('entered_in_error' or 'left_unseen'): code that predates 0012 does not know
-- those statuses, shows them by their raw key and lists a visit closed today on
-- that day's queues again. Each closure's audit_log row (entity 'encounter',
-- action 'closed') stays, and records the status the visit had before it was
-- closed. Take `npm run db:backup` (or db:backup:prod) first.
--
-- It drops only what 0012 added: the CHECK and the four columns (the
-- closed_by foreign key goes with its column). No other column, table or row is
-- touched.
--
-- After running it, remove 0012's history row so the migrator would apply it
-- again: DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <0012's
-- "when" in drizzle/meta/_journal.json>;
ALTER TABLE "encounter" DROP CONSTRAINT IF EXISTS "encounter_closure_recorded_check";
ALTER TABLE "encounter" DROP COLUMN IF EXISTS "closed_at";
ALTER TABLE "encounter" DROP COLUMN IF EXISTS "closed_by";
ALTER TABLE "encounter" DROP COLUMN IF EXISTS "closed_note";
ALTER TABLE "encounter" DROP COLUMN IF EXISTS "closed_reason";
