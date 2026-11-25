-- Aadhaar number at patient registration (owner decisions, 24 Nov 2026).
-- Additive: one new table with its CHECKs. No existing table, column,
-- constraint or row is changed: `patient` is one of the five core tables and
-- keeps its exact shape, so the number lives in this side table. Nothing is
-- backfilled: every patient registered before this (and every seeded demo
-- patient) has no row, shown as "Aadhaar: not recorded".
--
-- ORDER: apply after 0030_billing_payments (or in the same db:migrate run).
-- drizzle skips a migration whose journal 'when' is older than the newest one
-- already applied.
--
-- patient_identity: at most one row per patient, written by the application
-- when an Aadhaar number is recorded (Register Patient, where it is required
-- except on the casualty quick registration; Edit Details, where it may be
-- added or corrected). The number is never stored in clear. The application
-- seals it with AES-256-GCM under the key in AADHAAR_ENCRYPTION_KEY
-- (@/lib/aadhaar-crypto) and stores:
--   aadhaar_ciphertext  the 12 encrypted digits, base64 (16 characters)
--   aadhaar_iv          the random 96-bit IV, base64 (16 characters)
--   aadhaar_tag         the 128-bit GCM auth tag, base64 (24 characters)
--   key_version         the version of the key that sealed it (1 or more)
--   aadhaar_last4       the last four digits, for the masked display
--                       XXXX XXXX 1234
--   aadhaar_hmac        HMAC-SHA256 (hex) of the normalised number under a
--                       subkey derived from the same secret with HKDF; unique,
--                       so one number is on one patient only (the hospital's
--                       duplicate check)
--   recorded_by/at      who recorded the first number, and when
--   updated_by/at       who last changed it, and when (both NULL until then)
--
--   patient_identity_patient_id_unique    UNIQUE (patient_id)
--   patient_identity_aadhaar_hmac_unique  UNIQUE (aadhaar_hmac)
--   patient_identity_ciphertext_check     16 base64 characters
--   patient_identity_iv_check             16 base64 characters
--   patient_identity_tag_check            22 base64 characters and "=="
--   patient_identity_key_version_check    1 or more
--   patient_identity_last4_check          exactly four digits
--   patient_identity_hmac_check           64 lower-case hex characters
--   patient_identity_updated_check        updated_by and updated_at both NULL,
--                                         or both set with a time not before
--                                         recorded_at
--   No further index: both UNIQUEs are indexes already.
--
-- RLS on, and Supabase's public API roles revoked from the table and its
-- sequence (docs/CONVENTIONS.md).
CREATE TABLE IF NOT EXISTS "patient_identity" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"aadhaar_ciphertext" text NOT NULL,
	"aadhaar_iv" text NOT NULL,
	"aadhaar_tag" text NOT NULL,
	"key_version" integer NOT NULL,
	"aadhaar_last4" text NOT NULL,
	"aadhaar_hmac" text NOT NULL,
	"recorded_by" integer NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"updated_by" integer,
	"updated_at" timestamp with time zone,
	CONSTRAINT "patient_identity_patient_id_unique" UNIQUE("patient_id"),
	CONSTRAINT "patient_identity_aadhaar_hmac_unique" UNIQUE("aadhaar_hmac"),
	CONSTRAINT "patient_identity_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_identity_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_identity_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_identity_ciphertext_check" CHECK ("aadhaar_ciphertext" ~ '^[A-Za-z0-9+/]{16}$'),
	CONSTRAINT "patient_identity_iv_check" CHECK ("aadhaar_iv" ~ '^[A-Za-z0-9+/]{16}$'),
	CONSTRAINT "patient_identity_tag_check" CHECK ("aadhaar_tag" ~ '^[A-Za-z0-9+/]{22}==$'),
	CONSTRAINT "patient_identity_key_version_check" CHECK ("key_version" >= 1),
	CONSTRAINT "patient_identity_last4_check" CHECK ("aadhaar_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "patient_identity_hmac_check" CHECK ("aadhaar_hmac" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "patient_identity_updated_check" CHECK (("updated_by" IS NULL AND "updated_at" IS NULL) OR ("updated_by" IS NOT NULL AND "updated_at" IS NOT NULL AND "updated_at" >= "recorded_at"))
);--> statement-breakpoint
ALTER TABLE "patient_identity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "patient_identity" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "patient_identity_id_seq" FROM anon, authenticated;
