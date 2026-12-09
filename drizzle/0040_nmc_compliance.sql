-- ── NMC Compliance (migration 0040) ──────────────────────────────────────────
-- Additive only. No existing column is altered or removed.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Doctor verification fields on consultant
ALTER TABLE "consultant"
  ADD COLUMN IF NOT EXISTS "medical_council" text,
  ADD COLUMN IF NOT EXISTS "reg_state"       text,
  ADD COLUMN IF NOT EXISTS "reg_expiry"      date,
  ADD COLUMN IF NOT EXISTS "verification_status" text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "verified_by"     integer REFERENCES "app_user"("id"),
  ADD COLUMN IF NOT EXISTS "verified_at"     timestamptz,
  ADD COLUMN IF NOT EXISTS "verification_notes" text;

-- 2. Clinical note: signing timestamp + addendum support
ALTER TABLE "clinical_note"
  ADD COLUMN IF NOT EXISTS "signed_at"       timestamptz,
  ADD COLUMN IF NOT EXISTS "signed_by"       integer REFERENCES "app_user"("id"),
  ADD COLUMN IF NOT EXISTS "parent_note_id"  integer REFERENCES "clinical_note"("id"),
  ADD COLUMN IF NOT EXISTS "addendum_reason" text;

-- 3. Prescription: prescriber attribution
ALTER TABLE "prescription"
  ADD COLUMN IF NOT EXISTS "prescribed_by"   integer REFERENCES "app_user"("id");

-- 4. Medical record requests (72-hour SLA tracking)
CREATE TABLE IF NOT EXISTS "medical_record_request" (
  "id"                     serial PRIMARY KEY,
  "patient_id"             integer NOT NULL REFERENCES "patient"("id"),
  "request_type"           text NOT NULL,
  "purpose"                text NOT NULL,
  "requestor_name"         text NOT NULL,
  "requestor_relationship" text,
  "identity_verified_by"   integer REFERENCES "app_user"("id"),
  "identity_verified_at"   timestamptz,
  "status"                 text NOT NULL DEFAULT 'pending',
  "assigned_to"            integer REFERENCES "app_user"("id"),
  "due_at"                 timestamptz NOT NULL,
  "fulfilled_at"           timestamptz,
  "rejected_reason"        text,
  "created_by"             integer REFERENCES "app_user"("id"),
  "created_at"             timestamptz NOT NULL
);

-- 5. Medical certificate register
CREATE TABLE IF NOT EXISTS "medical_certificate" (
  "id"          serial PRIMARY KEY,
  "patient_id"  integer NOT NULL REFERENCES "patient"("id"),
  "encounter_id" integer REFERENCES "encounter"("id"),
  "cert_type"   text NOT NULL,
  "issued_by"   integer NOT NULL REFERENCES "app_user"("id"),
  "issued_at"   timestamptz NOT NULL,
  "valid_from"  date NOT NULL,
  "valid_until" date,
  "purpose"     text,
  "notes"       text,
  "created_at"  timestamptz NOT NULL
);

-- 6. NMC compliance audit log
CREATE TABLE IF NOT EXISTS "nmc_audit_log" (
  "id"           serial PRIMARY KEY,
  "event_type"   text NOT NULL,
  "performed_by" integer REFERENCES "app_user"("id"),
  "patient_id"   integer REFERENCES "patient"("id"),
  "encounter_id" integer REFERENCES "encounter"("id"),
  "entity_type"  text,
  "entity_id"    integer,
  "details"      jsonb,
  "created_at"   timestamptz NOT NULL
);

--> statement-breakpoint
