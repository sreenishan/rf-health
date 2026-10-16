-- Result corrections (GAP-008, HMIS-008; owner decision 15 Oct 2026), two
-- owner-approved exceptions to forward-only. Additive only: two nullable
-- columns and a CHECK on lab_order, and two new tables. No existing row is
-- rewritten.
--
-- ORDER: apply 0014_transfers (GAP-005) before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied, so 0014 applied after 0015 never runs.
--
-- LABORATORY. A lab user may change an entered value (correctLabResult and
-- amendLabResult in src/app/actions/diagnostics.ts):
--   before release  a correction of an entered value, with a reason;
--   after release   an AMENDMENT of a released value, with a reason: the order
--                   is marked amended, every screen and the printed report say
--                   "Amended" and show the value in force and the value first
--                   released, and the ordering doctor is alerted.
-- lab_result keeps the value in force (value, flag recomputed for it). Every
-- change writes one lab_result_revision row in the same transaction as the
-- change and its audit_log row:
--   lab_order_id, lab_result_id  the order and the analyte row changed;
--   analyte                      its name, as on the result row;
--   stage                        'before_release' or 'after_release';
--   old_value, old_flag          before the change (NULL when the analyte had no
--                                value on record: an optional text left blank
--                                at entry and given by the change);
--   new_value, new_flag          after the change;
--   reason                       one of LAB_CORRECTION_REASONS
--                                (src/lib/constants.ts); note: optional text;
--   revised_by, revised_at       the login that made it, and when.
-- Nothing is deleted: the first revision of an analyte holds the value first
-- entered; its first 'after_release' revision holds the value first released.
--
-- lab_order.amended_at / amended_by: the amended marker, set by every amendment
-- to its time and login (so the latest). NULL: never amended. The CHECK keeps
-- the two together. No row on file has either, so it holds on every row.
--
-- RADIOLOGY. A signed report's text never changes. The radiology role adds a
-- signed, dated ADDENDUM (addRadiologyAddendum), shown beneath the original on
-- the radiology screens, the doctor's views, the patient record and the print:
--   radiology_order_id, radiology_report_id  the study and its signed report;
--   reason                                   one of ADDENDUM_REASONS; text;
--   signed_by                                the radiologist named on it
--                                            (consultant), chosen as for the
--                                            report;
--   recorded_by                              the login that entered it;
--   signed_at                                when.
--
-- Both actions lock the order row (SELECT ... FOR UPDATE) and check the form's
-- basis (how many revisions or addenda it was built on), so a double submission
-- writes one row. Only ever inserted by the app.
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads them.
--
-- ADD COLUMN IF NOT EXISTS and CREATE ... IF NOT EXISTS skip what is already
-- there, and the CHECK is added only when it is missing, so this file can be
-- run again safely.
ALTER TABLE "lab_order" ADD COLUMN IF NOT EXISTS "amended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lab_order" ADD COLUMN IF NOT EXISTS "amended_by" integer CONSTRAINT "lab_order_amended_by_app_user_id_fk" REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lab_order_amended_marker_check' AND conrelid = '"lab_order"'::regclass
  ) THEN
    ALTER TABLE "lab_order" ADD CONSTRAINT "lab_order_amended_marker_check" CHECK (("amended_at" IS NULL) = ("amended_by" IS NULL));
  END IF;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lab_result_revision" (
	"id" serial PRIMARY KEY NOT NULL,
	"lab_order_id" integer NOT NULL,
	"lab_result_id" integer NOT NULL,
	"analyte" text NOT NULL,
	"stage" text NOT NULL,
	"old_value" text,
	"new_value" text NOT NULL,
	"old_flag" text,
	"new_flag" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"revised_by" integer NOT NULL,
	"revised_at" timestamp with time zone NOT NULL,
	CONSTRAINT "lab_result_revision_lab_order_id_lab_order_id_fk" FOREIGN KEY ("lab_order_id") REFERENCES "public"."lab_order"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "lab_result_revision_lab_result_id_lab_result_id_fk" FOREIGN KEY ("lab_result_id") REFERENCES "public"."lab_result"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "lab_result_revision_revised_by_app_user_id_fk" FOREIGN KEY ("revised_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "lab_result_revision_stage_check" CHECK ("stage" IN ('before_release', 'after_release')),
	CONSTRAINT "lab_result_revision_flags_check" CHECK ("new_flag" IN ('low', 'normal', 'high', 'critical') AND ("old_flag" IS NULL OR "old_flag" IN ('low', 'normal', 'high', 'critical'))),
	CONSTRAINT "lab_result_revision_changed_check" CHECK ("old_value" IS DISTINCT FROM "new_value"),
	CONSTRAINT "lab_result_revision_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_result_revision_lab_order_id_idx" ON "lab_result_revision" ("lab_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lab_result_revision_lab_result_id_idx" ON "lab_result_revision" ("lab_result_id");--> statement-breakpoint
ALTER TABLE "lab_result_revision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "lab_result_revision" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "lab_result_revision_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "radiology_addendum" (
	"id" serial PRIMARY KEY NOT NULL,
	"radiology_order_id" integer NOT NULL,
	"radiology_report_id" integer NOT NULL,
	"reason" text NOT NULL,
	"text" text NOT NULL,
	"signed_by" integer NOT NULL,
	"recorded_by" integer NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "radiology_addendum_radiology_order_id_radiology_order_id_fk" FOREIGN KEY ("radiology_order_id") REFERENCES "public"."radiology_order"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "radiology_addendum_radiology_report_id_radiology_report_id_fk" FOREIGN KEY ("radiology_report_id") REFERENCES "public"."radiology_report"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "radiology_addendum_signed_by_consultant_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "radiology_addendum_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "radiology_addendum_text_check" CHECK (btrim("text") <> ''),
	CONSTRAINT "radiology_addendum_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "radiology_addendum_radiology_order_id_idx" ON "radiology_addendum" ("radiology_order_id");--> statement-breakpoint
ALTER TABLE "radiology_addendum" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "radiology_addendum" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "radiology_addendum_id_seq" FROM anon, authenticated;
