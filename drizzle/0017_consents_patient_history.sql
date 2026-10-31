-- Consents and patient history (owner approval of 31 Oct 2026, "approve all
-- recommendations": OD-1 to OD-22 of the Consents and Patient History plan).
-- Additive only: ten new tables and one new unique index on surgery. No
-- existing column, constraint or row is changed. patient, encounter,
-- prescription and patient_consent are not touched (OD-15, OD-16), and
-- patient.allergies keeps its free text (OD-8).
--
--   general_consent              consultation, examination, routine treatment and
--                                storage of information; signed in ink on the
--                                printed form by the patient or a guardian, with
--                                a witness, and attested by the staff login that
--                                saw it signed (OD-3).
--   procedure_consent            one surgery case (OD-11), written by a doctor:
--                                purpose, benefits, risks, alternatives. A
--                                separate table, so a general consent can never
--                                stand in for it; its (surgery_id, patient_id)
--                                must be a real surgery of the same patient.
--   consent_event                every status move, signature and print of
--                                either consent (insert-only; OD-13).
--   valuables_declaration/_item  jewellery and valuables, item by item, with who
--                                kept or received each one.
--   patient_allergy(_revision)   one row per allergy, who reported it and whether
--                                a doctor verified it; edits keep a revision.
--   medication_history(_revision) medicines taken outside this hospital's
--                                prescriptions (OD-16), with revisions.
--   report_delivery_consent      how the patient agrees to receive reports. It
--                                records the choice only: nothing is sent (OD-6).
--
-- Statuses. A consent is pending, accepted, declined, revoked or superseded.
-- "Expired" is never stored: it is worked out when read, from valid_until
-- (OD-7). Re-consent marks the old row superseded and inserts a new pending row
-- whose supersedes_id points back at it, so the "one live consent" unique
-- indexes below never block it and no circular foreign key is needed.
--
-- Signatures (OD-3): no images. signer_type, signer_name, guardian fields, the
-- witness, signed_at, attested_by (the staff login that confirmed "signed in my
-- presence on the printed form") and paper_form_ref (the MRD reference of the
-- wet-ink original). A guardian always has a name and a relationship. The
-- witness is never the signer, nor the attesting login. An accepted consent
-- (and every report delivery consent) also keeps the patient's recorded age
-- when it was signed and whether the patient was marked as lacking capacity
-- (OD-20), so it always shows why the patient, not a guardian, could sign; a
-- guardian's reason is minor, unconscious or lacks capacity. An accepted
-- consent always has a validity end (OD-7) and a witness (OD-3); a revoked one
-- names who asked for it (OD-21). A re-consent row supersedes a row of the
-- same patient (and, for a procedure consent, the same surgery) only.
--
-- Order: tables before the tables that reference them; surgery's new unique
-- index before the composite foreign key that needs it. The rollback is
-- drizzle/rollback/0017_consents_patient_history.down.sql.
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads and writes them.
--
-- CREATE ... IF NOT EXISTS and the guarded ADD CONSTRAINT skip what is already
-- there, so this file can be run again safely.
CREATE TABLE IF NOT EXISTS "general_consent" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"signer_type" text,
	"signer_name" text,
	"guardian_relationship" text,
	"guardian_reason" text,
	"patient_age_at_signing" integer,
	"lacks_capacity" boolean,
	"witness_name" text,
	"witness_user_id" integer,
	"signed_at" timestamp with time zone,
	"attested_by" integer,
	"paper_form_ref" text,
	"consent_version" text NOT NULL,
	"consent_text" text NOT NULL,
	"scope" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"valid_until" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" integer,
	"decline_reason" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" integer,
	"revoke_reason" text,
	"revocation_signer_name" text,
	"supersedes_id" integer,
	CONSTRAINT "general_consent_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_witness_user_id_app_user_id_fk" FOREIGN KEY ("witness_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_attested_by_app_user_id_fk" FOREIGN KEY ("attested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_revoked_by_app_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_supersedes_id_general_consent_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."general_consent"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "general_consent_status_check" CHECK ("status" IN ('pending', 'accepted', 'declined', 'revoked', 'superseded')),
	CONSTRAINT "general_consent_signer_type_check" CHECK ("signer_type" IS NULL OR "signer_type" IN ('patient', 'guardian')),
	CONSTRAINT "general_consent_guardian_check" CHECK (
		"signer_type" IS DISTINCT FROM 'guardian'
		OR (coalesce(btrim("guardian_relationship"), '') <> '' AND coalesce(btrim("signer_name"), '') <> '')
	),
	CONSTRAINT "general_consent_guardian_reason_check" CHECK ("guardian_reason" IS NULL OR "guardian_reason" IN ('minor', 'unconscious', 'lacks_capacity')),
	-- Accepted: the age and capacity it was signed on are kept, and they say why
	-- this signer could sign (OD-20): the patient only as an adult with capacity;
	-- a guardian always with a reason, "minor" only under 18.
	CONSTRAINT "general_consent_signer_basis_check" CHECK (
		"status" <> 'accepted'
		OR ("patient_age_at_signing" IS NOT NULL AND "patient_age_at_signing" >= 0 AND "lacks_capacity" IS NOT NULL
			AND (("signer_type" = 'patient' AND "patient_age_at_signing" >= 18 AND NOT "lacks_capacity")
				OR ("signer_type" = 'guardian' AND "guardian_reason" IS NOT NULL
					AND ("guardian_reason" <> 'minor' OR "patient_age_at_signing" < 18))))
	),
	CONSTRAINT "general_consent_witness_check" CHECK (
		("witness_name" IS NULL OR "signer_name" IS NULL OR lower(btrim("witness_name")) <> lower(btrim("signer_name")))
		AND ("witness_user_id" IS NULL OR "attested_by" IS NULL OR "witness_user_id" <> "attested_by")
	),
	CONSTRAINT "general_consent_version_check" CHECK (btrim("consent_version") <> '' AND btrim("consent_text") <> ''),
	CONSTRAINT "general_consent_scope_check" CHECK (jsonb_typeof("scope") = 'object'),
	-- Accepted: signed on paper, witnessed, attested, every scope item ticked,
	-- valid until a set time (OD-7: never for ever), decided by someone.
	CONSTRAINT "general_consent_accepted_check" CHECK (
		"status" <> 'accepted'
		OR ("signed_at" IS NOT NULL AND "attested_by" IS NOT NULL AND "signer_type" IS NOT NULL
			AND coalesce(btrim("signer_name"), '') <> ''
			AND coalesce(btrim("witness_name"), '') <> '' AND "valid_until" IS NOT NULL
			AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL
			AND "scope" @> '{"consultation_examination": true, "routine_treatment": true, "information_storage": true}'::jsonb)
	),
	CONSTRAINT "general_consent_declined_check" CHECK (
		"status" <> 'declined'
		OR (coalesce(btrim("decline_reason"), '') <> '' AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL)
	),
	CONSTRAINT "general_consent_revoked_check" CHECK (
		"status" <> 'revoked'
		OR ("revoked_at" IS NOT NULL AND "revoked_by" IS NOT NULL AND coalesce(btrim("revoke_reason"), '') <> ''
			AND coalesce(btrim("revocation_signer_name"), '') <> '')
	),
	CONSTRAINT "general_consent_supersedes_check" CHECK ("supersedes_id" IS NULL OR "supersedes_id" <> "id"),
	-- A re-consent supersedes a consent of the same patient only.
	CONSTRAINT "general_consent_id_patient_id_unique" UNIQUE ("id", "patient_id"),
	CONSTRAINT "general_consent_supersedes_same_patient_fk" FOREIGN KEY ("supersedes_id", "patient_id") REFERENCES "public"."general_consent"("id", "patient_id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "procedure_consent" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"signer_type" text,
	"signer_name" text,
	"guardian_relationship" text,
	"guardian_reason" text,
	"patient_age_at_signing" integer,
	"lacks_capacity" boolean,
	"witness_name" text,
	"witness_user_id" integer,
	"signed_at" timestamp with time zone,
	"attested_by" integer,
	"paper_form_ref" text,
	"surgery_id" integer NOT NULL,
	"procedure_name" text NOT NULL,
	"purpose" text NOT NULL,
	"benefits" text NOT NULL,
	"risks" text NOT NULL,
	"alternatives" text NOT NULL,
	"patient_questions" text,
	"answers_given" text,
	"consent_version" text NOT NULL,
	"consent_text" text NOT NULL,
	"doctor_user_id" integer NOT NULL,
	"doctor_signed_at" timestamp with time zone,
	"interpreter_name" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"valid_until" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" integer,
	"decline_reason" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" integer,
	"revoke_reason" text,
	"revocation_signer_name" text,
	"supersedes_id" integer,
	CONSTRAINT "procedure_consent_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_witness_user_id_app_user_id_fk" FOREIGN KEY ("witness_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_attested_by_app_user_id_fk" FOREIGN KEY ("attested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_surgery_id_surgery_id_fk" FOREIGN KEY ("surgery_id") REFERENCES "public"."surgery"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_doctor_user_id_app_user_id_fk" FOREIGN KEY ("doctor_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_revoked_by_app_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_supersedes_id_procedure_consent_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."procedure_consent"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "procedure_consent_status_check" CHECK ("status" IN ('pending', 'accepted', 'declined', 'revoked', 'superseded')),
	CONSTRAINT "procedure_consent_signer_type_check" CHECK ("signer_type" IS NULL OR "signer_type" IN ('patient', 'guardian')),
	CONSTRAINT "procedure_consent_guardian_check" CHECK (
		"signer_type" IS DISTINCT FROM 'guardian'
		OR (coalesce(btrim("guardian_relationship"), '') <> '' AND coalesce(btrim("signer_name"), '') <> '')
	),
	CONSTRAINT "procedure_consent_guardian_reason_check" CHECK ("guardian_reason" IS NULL OR "guardian_reason" IN ('minor', 'unconscious', 'lacks_capacity')),
	-- Accepted: the age and capacity it was signed on are kept, and they say why
	-- this signer could sign (OD-20): the patient only as an adult with capacity;
	-- a guardian always with a reason, "minor" only under 18.
	CONSTRAINT "procedure_consent_signer_basis_check" CHECK (
		"status" <> 'accepted'
		OR ("patient_age_at_signing" IS NOT NULL AND "patient_age_at_signing" >= 0 AND "lacks_capacity" IS NOT NULL
			AND (("signer_type" = 'patient' AND "patient_age_at_signing" >= 18 AND NOT "lacks_capacity")
				OR ("signer_type" = 'guardian' AND "guardian_reason" IS NOT NULL
					AND ("guardian_reason" <> 'minor' OR "patient_age_at_signing" < 18))))
	),
	CONSTRAINT "procedure_consent_witness_check" CHECK (
		("witness_name" IS NULL OR "signer_name" IS NULL OR lower(btrim("witness_name")) <> lower(btrim("signer_name")))
		AND ("witness_user_id" IS NULL OR "attested_by" IS NULL OR "witness_user_id" <> "attested_by")
	),
	CONSTRAINT "procedure_consent_version_check" CHECK (btrim("consent_version") <> '' AND btrim("consent_text") <> ''),
	-- The clinical text is never blank (and never edited: a correction is a new consent).
	CONSTRAINT "procedure_consent_text_check" CHECK (
		btrim("procedure_name") <> '' AND btrim("purpose") <> '' AND btrim("benefits") <> ''
		AND btrim("risks") <> '' AND btrim("alternatives") <> ''
	),
	-- Accepted: patient or guardian signed and witnessed, the doctor signed, attested,
	-- valid until a set time (OD-7), decided.
	CONSTRAINT "procedure_consent_accepted_check" CHECK (
		"status" <> 'accepted'
		OR ("signed_at" IS NOT NULL AND "attested_by" IS NOT NULL AND "signer_type" IS NOT NULL
			AND coalesce(btrim("signer_name"), '') <> ''
			AND "doctor_signed_at" IS NOT NULL AND coalesce(btrim("witness_name"), '') <> ''
			AND "valid_until" IS NOT NULL
			AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL)
	),
	CONSTRAINT "procedure_consent_declined_check" CHECK (
		"status" <> 'declined'
		OR (coalesce(btrim("decline_reason"), '') <> '' AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL)
	),
	CONSTRAINT "procedure_consent_revoked_check" CHECK (
		"status" <> 'revoked'
		OR ("revoked_at" IS NOT NULL AND "revoked_by" IS NOT NULL AND coalesce(btrim("revoke_reason"), '') <> ''
			AND coalesce(btrim("revocation_signer_name"), '') <> '')
	),
	CONSTRAINT "procedure_consent_supersedes_check" CHECK ("supersedes_id" IS NULL OR "supersedes_id" <> "id"),
	-- A re-consent supersedes a consent of the same patient and the same surgery only.
	CONSTRAINT "procedure_consent_id_patient_surgery_unique" UNIQUE ("id", "patient_id", "surgery_id"),
	CONSTRAINT "procedure_consent_supersedes_same_case_fk" FOREIGN KEY ("supersedes_id", "patient_id", "surgery_id") REFERENCES "public"."procedure_consent"("id", "patient_id", "surgery_id") ON DELETE no action ON UPDATE no action
);--> statement-breakpoint
-- A procedure consent's surgery belongs to the same patient. surgery is not one
-- of the five core tables; (id, patient_id) is unique because id already is.
CREATE UNIQUE INDEX IF NOT EXISTS "surgery_id_patient_id_unique" ON "surgery" ("id", "patient_id");--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conname = 'procedure_consent_surgery_patient_fk' AND conrelid = '"procedure_consent"'::regclass
	) THEN
		ALTER TABLE "procedure_consent" ADD CONSTRAINT "procedure_consent_surgery_patient_fk"
			FOREIGN KEY ("surgery_id", "patient_id") REFERENCES "public"."surgery"("id", "patient_id") ON DELETE no action ON UPDATE no action;
	END IF;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consent_event" (
	"id" serial PRIMARY KEY NOT NULL,
	"consent_kind" text NOT NULL,
	"general_consent_id" integer,
	"procedure_consent_id" integer,
	"event" text NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"detail" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_user" integer NOT NULL,
	CONSTRAINT "consent_event_general_consent_id_general_consent_id_fk" FOREIGN KEY ("general_consent_id") REFERENCES "public"."general_consent"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consent_event_procedure_consent_id_procedure_consent_id_fk" FOREIGN KEY ("procedure_consent_id") REFERENCES "public"."procedure_consent"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consent_event_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	-- Exactly one consent, and the one its kind names.
	CONSTRAINT "consent_event_kind_check" CHECK (
		("consent_kind" = 'general' AND "general_consent_id" IS NOT NULL AND "procedure_consent_id" IS NULL)
		OR ("consent_kind" = 'procedure' AND "procedure_consent_id" IS NOT NULL AND "general_consent_id" IS NULL)
	),
	CONSTRAINT "consent_event_event_check" CHECK ("event" IN ('created', 'signed', 'accepted', 'declined', 'revoked', 'superseded', 'printed')),
	CONSTRAINT "consent_event_status_check" CHECK (
		"to_status" IN ('pending', 'accepted', 'declined', 'revoked', 'superseded')
		AND ("from_status" IS NULL OR "from_status" IN ('pending', 'accepted', 'declined', 'revoked', 'superseded'))
	),
	-- A print or a doctor's signature never moves the status.
	CONSTRAINT "consent_event_no_move_check" CHECK ("event" NOT IN ('printed', 'signed') OR "from_status" IS NOT DISTINCT FROM "to_status")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "valuables_declaration" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"admission_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"signer_type" text NOT NULL,
	"signer_name" text NOT NULL,
	"guardian_relationship" text,
	"guardian_reason" text,
	"witness_name" text,
	"witness2_name" text,
	"witness_user_id" integer,
	"signed_at" timestamp with time zone NOT NULL,
	"attested_by" integer NOT NULL,
	"paper_form_ref" text,
	"acknowledgement_version" text NOT NULL,
	"acknowledgement_text" text NOT NULL,
	"status" text DEFAULT 'recorded' NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" integer,
	"void_reason" text,
	CONSTRAINT "valuables_declaration_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_witness_user_id_app_user_id_fk" FOREIGN KEY ("witness_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_attested_by_app_user_id_fk" FOREIGN KEY ("attested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_voided_by_app_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_declaration_status_check" CHECK ("status" IN ('recorded', 'returned', 'voided')),
	-- staff_on_behalf: an unconscious or incapable patient on admission (valuables only).
	CONSTRAINT "valuables_declaration_signer_type_check" CHECK ("signer_type" IN ('patient', 'guardian', 'staff_on_behalf')),
	CONSTRAINT "valuables_declaration_signer_name_check" CHECK (btrim("signer_name") <> ''),
	CONSTRAINT "valuables_declaration_guardian_check" CHECK (
		"signer_type" <> 'guardian' OR coalesce(btrim("guardian_relationship"), '') <> ''
	),
	-- Declared on someone's behalf: two witnesses.
	CONSTRAINT "valuables_declaration_two_witness_check" CHECK (
		"signer_type" <> 'staff_on_behalf'
		OR (coalesce(btrim("witness_name"), '') <> '' AND coalesce(btrim("witness2_name"), '') <> '')
	),
	CONSTRAINT "valuables_declaration_witness_check" CHECK (
		("witness_name" IS NULL OR lower(btrim("witness_name")) <> lower(btrim("signer_name")))
		AND ("witness2_name" IS NULL OR lower(btrim("witness2_name")) <> lower(btrim("signer_name")))
		AND ("witness_name" IS NULL OR "witness2_name" IS NULL OR lower(btrim("witness_name")) <> lower(btrim("witness2_name")))
		AND ("witness_user_id" IS NULL OR "witness_user_id" <> "attested_by")
	),
	CONSTRAINT "valuables_declaration_ack_check" CHECK (btrim("acknowledgement_version") <> '' AND btrim("acknowledgement_text") <> ''),
	CONSTRAINT "valuables_declaration_voided_check" CHECK (
		"status" <> 'voided'
		OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL AND coalesce(btrim("void_reason"), '') <> '')
	)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "valuables_item" (
	"id" serial PRIMARY KEY NOT NULL,
	"declaration_id" integer NOT NULL,
	"item_type" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer NOT NULL,
	"disposition" text NOT NULL,
	"receiver_name" text,
	"receiver_relationship" text,
	"receiver_phone" text,
	"custodian_user_id" integer,
	"returned_at" timestamp with time zone,
	"returned_to" text,
	"returned_by" integer,
	CONSTRAINT "valuables_item_declaration_id_valuables_declaration_id_fk" FOREIGN KEY ("declaration_id") REFERENCES "public"."valuables_declaration"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_item_custodian_user_id_app_user_id_fk" FOREIGN KEY ("custodian_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_item_returned_by_app_user_id_fk" FOREIGN KEY ("returned_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "valuables_item_item_type_check" CHECK ("item_type" IN ('jewellery', 'watch', 'phone', 'cash', 'card', 'document', 'other')),
	CONSTRAINT "valuables_item_description_check" CHECK (btrim("description") <> ''),
	CONSTRAINT "valuables_item_quantity_check" CHECK ("quantity" > 0),
	CONSTRAINT "valuables_item_disposition_check" CHECK ("disposition" IN ('retained_by_patient', 'handed_to_relative', 'hospital_custody')),
	CONSTRAINT "valuables_item_receiver_check" CHECK ("disposition" <> 'handed_to_relative' OR coalesce(btrim("receiver_name"), '') <> ''),
	-- Someone must have received an item kept by the hospital.
	CONSTRAINT "valuables_item_custodian_check" CHECK ("disposition" <> 'hospital_custody' OR "custodian_user_id" IS NOT NULL),
	-- Only an item in the hospital's custody is returned, to a named person, by a login.
	CONSTRAINT "valuables_item_returned_check" CHECK (
		"returned_at" IS NULL
		OR ("disposition" = 'hospital_custody' AND "returned_by" IS NOT NULL AND coalesce(btrim("returned_to"), '') <> '')
	)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_allergy" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"allergy_type" text NOT NULL,
	"substance" text NOT NULL,
	"substance_key" text NOT NULL,
	"drug_id" integer,
	"reaction" text,
	"severity" text DEFAULT 'unknown' NOT NULL,
	"onset_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"source" text NOT NULL,
	"reported_by_name" text,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"verified_by" integer,
	"verified_at" timestamp with time zone,
	"doctor_notes" text,
	"legacy_text_snapshot" text,
	"updated_at" timestamp with time zone,
	"updated_by" integer,
	CONSTRAINT "patient_allergy_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_verified_by_app_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_allergy_type_check" CHECK ("allergy_type" IN ('drug', 'food', 'environmental', 'other')),
	CONSTRAINT "patient_allergy_substance_check" CHECK (btrim("substance") <> '' AND btrim("substance_key") <> ''),
	CONSTRAINT "patient_allergy_severity_check" CHECK ("severity" IN ('mild', 'moderate', 'severe', 'life_threatening', 'unknown')),
	CONSTRAINT "patient_allergy_status_check" CHECK ("status" IN ('active', 'inactive', 'entered_in_error')),
	CONSTRAINT "patient_allergy_source_check" CHECK ("source" IN ('patient', 'guardian', 'staff_observed', 'legacy_registration')),
	CONSTRAINT "patient_allergy_verification_check" CHECK ("verification" IN ('unverified', 'verified', 'refuted')),
	-- Verified or refuted always names the doctor and the time, and an unverified
	-- row never keeps them (so it can never read "Verified by"); a refutation says why.
	CONSTRAINT "patient_allergy_verified_check" CHECK (
		("verification" = 'unverified') = ("verified_by" IS NULL AND "verified_at" IS NULL)
		AND ("verified_by" IS NULL) = ("verified_at" IS NULL)
	),
	CONSTRAINT "patient_allergy_refuted_check" CHECK ("verification" <> 'refuted' OR coalesce(btrim("doctor_notes"), '') <> ''),
	-- A conversion of the registration text keeps the exact text it converted.
	CONSTRAINT "patient_allergy_legacy_check" CHECK ("source" <> 'legacy_registration' OR "legacy_text_snapshot" IS NOT NULL)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "patient_allergy_revision" (
	"id" serial PRIMARY KEY NOT NULL,
	"allergy_id" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_user" integer NOT NULL,
	CONSTRAINT "patient_allergy_revision_allergy_id_patient_allergy_id_fk" FOREIGN KEY ("allergy_id") REFERENCES "public"."patient_allergy"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_revision_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "patient_allergy_revision_snapshot_check" CHECK (jsonb_typeof("snapshot") = 'object'),
	CONSTRAINT "patient_allergy_revision_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "medication_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"drug_name" text NOT NULL,
	"drug_id" integer,
	"dose" text,
	"frequency" text,
	"route" text,
	"start_date" date,
	"end_date" date,
	"prescriber_text" text,
	"status" text DEFAULT 'current' NOT NULL,
	"discontinued_reason" text,
	"source" text NOT NULL,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"verified_by" integer,
	"verified_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"updated_by" integer,
	CONSTRAINT "medication_history_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_verified_by_app_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_drug_name_check" CHECK (btrim("drug_name") <> ''),
	CONSTRAINT "medication_history_route_check" CHECK ("route" IS NULL OR "route" IN ('oral', 'iv', 'im', 'sc', 'inhaled', 'topical', 'other')),
	CONSTRAINT "medication_history_dates_check" CHECK ("start_date" IS NULL OR "end_date" IS NULL OR "end_date" >= "start_date"),
	CONSTRAINT "medication_history_status_check" CHECK ("status" IN ('current', 'discontinued', 'entered_in_error')),
	CONSTRAINT "medication_history_discontinued_check" CHECK ("status" <> 'discontinued' OR coalesce(btrim("discontinued_reason"), '') <> ''),
	CONSTRAINT "medication_history_source_check" CHECK ("source" IN ('patient', 'guardian', 'staff_observed')),
	CONSTRAINT "medication_history_verification_check" CHECK ("verification" IN ('unverified', 'verified', 'refuted')),
	CONSTRAINT "medication_history_verified_check" CHECK (
		("verification" = 'unverified') = ("verified_by" IS NULL AND "verified_at" IS NULL)
		AND ("verified_by" IS NULL) = ("verified_at" IS NULL)
	)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "medication_history_revision" (
	"id" serial PRIMARY KEY NOT NULL,
	"medication_id" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_user" integer NOT NULL,
	CONSTRAINT "medication_history_revision_medication_fk" FOREIGN KEY ("medication_id") REFERENCES "public"."medication_history"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_revision_by_user_app_user_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medication_history_revision_snapshot_check" CHECK (jsonb_typeof("snapshot") = 'object'),
	CONSTRAINT "medication_history_revision_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "report_delivery_consent" (
	"id" serial PRIMARY KEY NOT NULL,
	"patient_id" integer NOT NULL,
	"encounter_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" integer NOT NULL,
	"scope" text NOT NULL,
	"method" text NOT NULL,
	"contact_snapshot" text,
	"status" text DEFAULT 'active' NOT NULL,
	"consent_version" text NOT NULL,
	"consent_text" text NOT NULL,
	"signer_type" text NOT NULL,
	"signer_name" text NOT NULL,
	"guardian_relationship" text,
	"guardian_reason" text,
	"patient_age_at_signing" integer NOT NULL,
	"lacks_capacity" boolean NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"attested_by" integer NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" integer,
	"revoke_reason" text,
	CONSTRAINT "report_delivery_consent_patient_id_patient_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "report_delivery_consent_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "report_delivery_consent_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "report_delivery_consent_attested_by_app_user_id_fk" FOREIGN KEY ("attested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "report_delivery_consent_revoked_by_app_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "report_delivery_consent_scope_check" CHECK ("scope" IN ('lab', 'radiology', 'all')),
	CONSTRAINT "report_delivery_consent_method_check" CHECK ("method" IN ('collect_in_person', 'registered_mobile_sms_link', 'registered_email', 'patient_portal')),
	-- A message channel is only ever the contact already on file, never one typed in.
	CONSTRAINT "report_delivery_consent_contact_check" CHECK (
		"method" NOT IN ('registered_mobile_sms_link', 'registered_email') OR coalesce(btrim("contact_snapshot"), '') <> ''
	),
	CONSTRAINT "report_delivery_consent_status_check" CHECK ("status" IN ('active', 'revoked')),
	CONSTRAINT "report_delivery_consent_version_check" CHECK (btrim("consent_version") <> '' AND btrim("consent_text") <> ''),
	CONSTRAINT "report_delivery_consent_signer_type_check" CHECK ("signer_type" IN ('patient', 'guardian')),
	CONSTRAINT "report_delivery_consent_signer_check" CHECK (
		btrim("signer_name") <> ''
		AND ("signer_type" <> 'guardian' OR coalesce(btrim("guardian_relationship"), '') <> '')
	),
	CONSTRAINT "report_delivery_consent_guardian_reason_check" CHECK ("guardian_reason" IS NULL OR "guardian_reason" IN ('minor', 'unconscious', 'lacks_capacity')),
	-- The age and capacity it was signed on say why this signer could sign (OD-20).
	CONSTRAINT "report_delivery_consent_signer_basis_check" CHECK (
		"patient_age_at_signing" >= 0
		AND (("signer_type" = 'patient' AND "patient_age_at_signing" >= 18 AND NOT "lacks_capacity")
			OR ("signer_type" = 'guardian' AND "guardian_reason" IS NOT NULL
				AND ("guardian_reason" <> 'minor' OR "patient_age_at_signing" < 18)))
	),
	CONSTRAINT "report_delivery_consent_revoked_check" CHECK (
		"status" <> 'revoked'
		OR ("revoked_at" IS NOT NULL AND "revoked_by" IS NOT NULL AND coalesce(btrim("revoke_reason"), '') <> '')
	)
);--> statement-breakpoint
-- One live consent per patient (general), per surgery (procedure) and per
-- report scope; one active row per allergen; a row superseded at most once.
CREATE UNIQUE INDEX IF NOT EXISTS "general_consent_live_unique" ON "general_consent" ("patient_id") WHERE "status" IN ('pending', 'accepted');--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "general_consent_supersedes_id_unique" ON "general_consent" ("supersedes_id") WHERE "supersedes_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "procedure_consent_live_unique" ON "procedure_consent" ("surgery_id") WHERE "status" IN ('pending', 'accepted');--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "procedure_consent_supersedes_id_unique" ON "procedure_consent" ("supersedes_id") WHERE "supersedes_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_delivery_consent_active_unique" ON "report_delivery_consent" ("patient_id", "scope") WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "patient_allergy_active_unique" ON "patient_allergy" ("patient_id", "substance_key") WHERE "status" = 'active';--> statement-breakpoint
-- The patient record lists each patient's rows, newest first; the dashboard
-- counts and filters by status and date; each history reads its parent's rows.
CREATE INDEX IF NOT EXISTS "general_consent_patient_id_created_at_idx" ON "general_consent" ("patient_id", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "general_consent_status_idx" ON "general_consent" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "general_consent_created_at_idx" ON "general_consent" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "procedure_consent_surgery_id_idx" ON "procedure_consent" ("surgery_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "procedure_consent_patient_id_created_at_idx" ON "procedure_consent" ("patient_id", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "procedure_consent_status_idx" ON "procedure_consent" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "procedure_consent_created_at_idx" ON "procedure_consent" ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consent_event_general_consent_id_idx" ON "consent_event" ("general_consent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consent_event_procedure_consent_id_idx" ON "consent_event" ("procedure_consent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuables_declaration_patient_id_created_at_idx" ON "valuables_declaration" ("patient_id", "created_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuables_declaration_admission_id_idx" ON "valuables_declaration" ("admission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuables_item_declaration_id_idx" ON "valuables_item" ("declaration_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_allergy_patient_id_status_idx" ON "patient_allergy" ("patient_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "patient_allergy_revision_allergy_id_idx" ON "patient_allergy_revision" ("allergy_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medication_history_patient_id_status_idx" ON "medication_history" ("patient_id", "status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medication_history_revision_medication_id_idx" ON "medication_history_revision" ("medication_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "report_delivery_consent_patient_id_idx" ON "report_delivery_consent" ("patient_id");--> statement-breakpoint
ALTER TABLE "general_consent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procedure_consent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consent_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valuables_declaration" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valuables_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient_allergy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "patient_allergy_revision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medication_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "medication_history_revision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_delivery_consent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "general_consent" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "procedure_consent" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "consent_event" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "valuables_declaration" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "valuables_item" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "patient_allergy" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "patient_allergy_revision" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "medication_history" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "medication_history_revision" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON TABLE "report_delivery_consent" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "general_consent_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "procedure_consent_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "consent_event_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "valuables_declaration_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "valuables_item_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "patient_allergy_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "patient_allergy_revision_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "medication_history_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "medication_history_revision_id_seq" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "report_delivery_consent_id_seq" FROM anon, authenticated;
