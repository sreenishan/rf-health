-- Hospital feedback step 4: medicine requests from the ward and Casualty to
-- Pharmacy, and ward stock (owner decisions, 18 Nov 2026).
-- Additive: three new tables with their CHECKs and indexes. No existing
-- table, column or row is changed. ward_indent keeps its shape: a top-up
-- indent is an ordinary ward_indent, and its issue now also adds the issued
-- quantity to the ward's ward_stock row (in the issue's transaction), when the
-- ward keeps that item.
--
-- ORDER: apply 0023_discharge_summary before this file, or in the same
-- db:migrate run. drizzle skips a migration whose journal 'when' is older than
-- the newest one already applied.
--
-- medicine_request: a request for one patient, on a doctor's order, raised by
-- a nurse or a doctor from the ward (the stay's encounter, its admission and
-- the ward the patient was in) or from Casualty (the casualty visit, no
-- admission, no ward). Pharmacy marks it ready and issues it (one in-date
-- batch, first expiry first, exactly the quantity asked: no partial issue),
-- which writes a dispense row with no prescription and its Pharmacy bill line
-- exactly as the counter does (dispense_id), or marks it not available with a
-- reason, which closes it and charges nothing.
-- CHECKs:
--   medicine_request_source_check     a ward request has its admission; a
--                                     casualty request has no admission and
--                                     no ward
--   medicine_request_qty_check        qty is at least 1
--   medicine_request_urgency_check    routine, urgent or stat
--   medicine_request_status_check     requested, ready, issued or not_available
--   medicine_request_ready_check      a requested request has no ready_by/at;
--                                     a ready or issued one has both
--   medicine_request_issued_check     issued_by, issued_at and dispense_id are
--                                     set exactly when the status is issued
--   medicine_request_not_available_check  the reason (not blank), by and at
--                                     are set exactly when not_available
-- Indexes: medicine_request_open_idx (status, requested_at) for the open
-- requests (the Pharmacy worklist), partial; medicine_request_encounter_idx
-- (encounter_id), a patient's requests; medicine_request_dispense_uniq UNIQUE
-- (dispense_id) where set: one issue bills one request.
--
-- ward_stock: the set stock a ward keeps of a common item, UNIQUE (ward_id,
-- drug_id), with its minimum level; set up by Pharmacy or the administrator.
--   ward_stock_qty_check   qty_on_hand and min_level are never negative
--
-- ward_stock_use: a dose given to a patient from the ward's stock, charged to
-- the patient (owner decision 1): written with the ward_stock decrement, the
-- Pharmacy bill line at the drug's unit rate (bill_line_id) and its
-- bill_posting (source_kind 'ward_stock_use') in one transaction. Only ever
-- inserted.
--   ward_stock_use_qty_check   qty is at least 1; rate and amount not negative
--   Indexes: ward_stock_use_ward_given_idx (ward_id, given_at), the ward's
--   log; ward_stock_use_encounter_idx (encounter_id);
--   ward_stock_use_bill_line_uniq UNIQUE (bill_line_id): one line per use.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, medicine_request_ordering_consultant_id_consultant_id_fk, is 56).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "medicine_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"admission_id" integer,
	"ward_id" integer,
	"source" text NOT NULL,
	"drug_id" integer NOT NULL,
	"qty" integer NOT NULL,
	"urgency" text NOT NULL,
	"ordering_consultant_id" integer NOT NULL,
	"notes" text,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"ready_by" integer,
	"ready_at" timestamp with time zone,
	"issued_by" integer,
	"issued_at" timestamp with time zone,
	"dispense_id" integer,
	"not_available_reason" text,
	"not_available_by" integer,
	"not_available_at" timestamp with time zone,
	CONSTRAINT "medicine_request_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_ward_id_ward_id_fk" FOREIGN KEY ("ward_id") REFERENCES "public"."ward"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_ordering_consultant_id_consultant_id_fk" FOREIGN KEY ("ordering_consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_ready_by_app_user_id_fk" FOREIGN KEY ("ready_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_issued_by_app_user_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_dispense_id_dispense_id_fk" FOREIGN KEY ("dispense_id") REFERENCES "public"."dispense"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_not_available_by_app_user_id_fk" FOREIGN KEY ("not_available_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "medicine_request_source_check" CHECK (("source" = 'ward' AND "admission_id" IS NOT NULL) OR ("source" = 'casualty' AND "admission_id" IS NULL AND "ward_id" IS NULL)),
	CONSTRAINT "medicine_request_qty_check" CHECK ("qty" >= 1),
	CONSTRAINT "medicine_request_urgency_check" CHECK ("urgency" IN ('routine', 'urgent', 'stat')),
	CONSTRAINT "medicine_request_status_check" CHECK ("status" IN ('requested', 'ready', 'issued', 'not_available')),
	CONSTRAINT "medicine_request_ready_check" CHECK (("status" = 'requested' AND "ready_by" IS NULL AND "ready_at" IS NULL) OR ("status" IN ('ready', 'issued') AND "ready_by" IS NOT NULL AND "ready_at" IS NOT NULL) OR "status" = 'not_available'),
	CONSTRAINT "medicine_request_issued_check" CHECK (("status" = 'issued' AND "issued_by" IS NOT NULL AND "issued_at" IS NOT NULL AND "dispense_id" IS NOT NULL) OR ("status" <> 'issued' AND "issued_by" IS NULL AND "issued_at" IS NULL AND "dispense_id" IS NULL)),
	CONSTRAINT "medicine_request_not_available_check" CHECK (("status" = 'not_available' AND btrim(coalesce("not_available_reason", '')) <> '' AND "not_available_by" IS NOT NULL AND "not_available_at" IS NOT NULL) OR ("status" <> 'not_available' AND "not_available_reason" IS NULL AND "not_available_by" IS NULL AND "not_available_at" IS NULL))
);--> statement-breakpoint
ALTER TABLE "medicine_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "medicine_request" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "medicine_request_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medicine_request_open_idx" ON "medicine_request" ("status", "requested_at") WHERE "status" IN ('requested', 'ready');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medicine_request_encounter_idx" ON "medicine_request" ("encounter_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "medicine_request_dispense_uniq" ON "medicine_request" ("dispense_id") WHERE "dispense_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ward_stock" (
	"id" serial PRIMARY KEY NOT NULL,
	"ward_id" integer NOT NULL,
	"drug_id" integer NOT NULL,
	"qty_on_hand" integer DEFAULT 0 NOT NULL,
	"min_level" integer DEFAULT 0 NOT NULL,
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_stock_ward_drug_unique" UNIQUE("ward_id","drug_id"),
	CONSTRAINT "ward_stock_ward_id_ward_id_fk" FOREIGN KEY ("ward_id") REFERENCES "public"."ward"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_qty_check" CHECK ("qty_on_hand" >= 0 AND "min_level" >= 0)
);--> statement-breakpoint
ALTER TABLE "ward_stock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "ward_stock" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "ward_stock_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ward_stock_use" (
	"id" serial PRIMARY KEY NOT NULL,
	"ward_id" integer NOT NULL,
	"drug_id" integer NOT NULL,
	"encounter_id" integer NOT NULL,
	"admission_id" integer NOT NULL,
	"qty" integer NOT NULL,
	"rate" integer NOT NULL,
	"amount" integer NOT NULL,
	"given_by" integer NOT NULL,
	"given_at" timestamp with time zone NOT NULL,
	"bill_line_id" integer NOT NULL,
	CONSTRAINT "ward_stock_use_ward_id_ward_id_fk" FOREIGN KEY ("ward_id") REFERENCES "public"."ward"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_drug_id_drug_id_fk" FOREIGN KEY ("drug_id") REFERENCES "public"."drug"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_given_by_app_user_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_bill_line_id_bill_line_id_fk" FOREIGN KEY ("bill_line_id") REFERENCES "public"."bill_line"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "ward_stock_use_qty_check" CHECK ("qty" >= 1 AND "rate" >= 0 AND "amount" >= 0)
);--> statement-breakpoint
ALTER TABLE "ward_stock_use" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "ward_stock_use" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "ward_stock_use_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ward_stock_use_ward_given_idx" ON "ward_stock_use" ("ward_id", "given_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ward_stock_use_encounter_idx" ON "ward_stock_use" ("encounter_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ward_stock_use_bill_line_uniq" ON "ward_stock_use" ("bill_line_id");
