-- Rollback for drizzle/0018_ward_round_notes_and_ordering_doctor.sql. RUN BY
-- HAND ONLY (psql or the Supabase SQL editor), after a backup, and only
-- together with a deploy of code that predates 0018: the lab and radiology
-- worklists, the patient record, the doctor's and nurse's inpatient charts and
-- the addLabOrder, saveRoundNote and confirmRoundNote actions read or write
-- these columns, so code from 0018 on fails against a database without them.
-- The migrator never runs this file (it reads only the migrations listed in
-- drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * lab_order.ordered_by / radiology_order.ordered_by: which doctor ordered
--     each investigation. The worklists then name the consultant of record as
--     of the order's time, as they did before 0018.
--   * clinical_note.entered_by / on_behalf_of / confirmed_by / confirmed_at:
--     which ward round notes a nurse entered, for which consultant, and who
--     confirmed them when. A CONFIRMED note stays signed with its confirming
--     doctor as author (signed, authored_by are untouched), so code that
--     predates 0018 shows it as that doctor's note. An UNCONFIRMED note stays
--     unsigned with no author, and code that predates 0018 shows it as an
--     unsigned round note: confirm or review those first.
-- Each confirmation also wrote an audit_log row (entity 'clinical_note',
-- action 'confirmed'); those rows stay, as every audit row does. Take
-- `npm run db:backup` (or db:backup:prod) first.
--
-- It drops only what 0018 added (the three CHECKs, the six columns with their
-- foreign keys). No other table or row is touched.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0018's "when" in
-- drizzle/meta/_journal.json):
--   * If 0018 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0018 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0018
--     back: the migrator applies only migrations newer than the newest history
--     row. Leave the row in place and, to restore what it adds, run
--     drizzle/0018_ward_round_notes_and_ordering_doctor.sql by hand; or roll
--     back the later migrations first.
ALTER TABLE "clinical_note" DROP CONSTRAINT IF EXISTS "clinical_note_entered_signed_check";
ALTER TABLE "clinical_note" DROP CONSTRAINT IF EXISTS "clinical_note_entered_on_behalf_check";
ALTER TABLE "clinical_note" DROP CONSTRAINT IF EXISTS "clinical_note_confirmation_check";
ALTER TABLE "clinical_note" DROP COLUMN IF EXISTS "confirmed_at";
ALTER TABLE "clinical_note" DROP COLUMN IF EXISTS "confirmed_by";
ALTER TABLE "clinical_note" DROP COLUMN IF EXISTS "on_behalf_of";
ALTER TABLE "clinical_note" DROP COLUMN IF EXISTS "entered_by";
ALTER TABLE "radiology_order" DROP COLUMN IF EXISTS "ordered_by";
ALTER TABLE "lab_order" DROP COLUMN IF EXISTS "ordered_by";
