-- Rollback for drizzle/0017_consents_patient_history.sql. RUN BY HAND ONLY
-- (psql or the Supabase SQL editor), after a backup, and only together with a
-- deploy of code that predates 0017: the patient record's Consents & History
-- tab, the consent, valuables, allergy, medication and report-delivery forms,
-- their print pages and the consents dashboard read these tables. The migrator
-- never runs this file (it reads only the migrations listed in
-- drizzle/meta/_journal.json).
--
-- DATA LOSS: every general and procedure consent, consent history event,
-- valuables declaration and item, structured allergy, medication history entry
-- (with their revisions) and report delivery consent recorded since 0017 was
-- applied is deleted with the ten tables. Take `npm run db:backup` (or
-- db:backup:prod) first. The audit_log rows those actions wrote stay, as every
-- audit row does. patient.allergies (the registration text) and
-- patient_consent were never changed by 0017 and are not touched here.
--
-- It drops only what 0017 created: the ten tables (and with them their
-- indexes, sequences, checks, foreign keys and grants), then the composite
-- foreign key's supporting unique index on surgery. No existing table or row is
-- touched. Children go first: consent_event before both consents, items before
-- their declaration, revisions before their parent rows; the composite foreign
-- key on procedure_consent is dropped before the surgery index it relies on.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0017's "when" in
-- drizzle/meta/_journal.json, 1791938160000):
--   * If 0017 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1791938160000;
--     `npm run db:migrate` then applies 0017 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0017
--     back: the migrator applies only migrations newer than the newest history
--     row. Leave the row in place and, to restore the tables, run
--     drizzle/0017_consents_patient_history.sql by hand; or roll back the later
--     migrations first.
DROP TABLE IF EXISTS "consent_event";
ALTER TABLE IF EXISTS "procedure_consent" DROP CONSTRAINT IF EXISTS "procedure_consent_surgery_patient_fk";
DROP TABLE IF EXISTS "procedure_consent";
DROP TABLE IF EXISTS "general_consent";
DROP TABLE IF EXISTS "valuables_item";
DROP TABLE IF EXISTS "valuables_declaration";
DROP TABLE IF EXISTS "patient_allergy_revision";
DROP TABLE IF EXISTS "patient_allergy";
DROP TABLE IF EXISTS "medication_history_revision";
DROP TABLE IF EXISTS "medication_history";
DROP TABLE IF EXISTS "report_delivery_consent";
DROP INDEX IF EXISTS "surgery_id_patient_id_unique";
