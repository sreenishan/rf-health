-- Hospital feedback step 5b: equipment and asset inventory, with asset
-- transfer (owner approval, 18 Nov 2026, step 5 design note section 1).
-- Additive: three new tables with their CHECKs and indexes. No existing
-- table, column or row is changed.
--
-- ORDER: apply 0025_admin_foundation before this file, or in the same
-- db:migrate run (asset and asset_transfer refer to department). drizzle
-- skips a migration whose journal 'when' is older than the newest one
-- already applied.
--
-- asset: one asset. Never deleted: it is disposed with a reason and keeps
-- its record and history.
--   asset_text_check         the name and the tag are not blank, and the tag
--                            is stored upper case (RFH-EQ-0001; the plain
--                            UNIQUE (asset_tag) then makes it unique
--                            whatever case it was typed in)
--   asset_category_check     medical_equipment, it, furniture, vehicle, other
--   asset_condition_check    good, needs_repair, under_repair, condemned
--   asset_status_check       in_use, in_store, transferred, disposed
--                            (transferred: an approved transfer is on its way
--                            to the receiving department; set and cleared by
--                            the transfer steps only)
--   asset_cost_check         the cost, when known, is whole rupees, not
--                            negative
--   asset_disposed_check     disposed exactly when disposed_by, disposed_at
--                            and a non-blank disposal_reason are all set
--   Index: asset_department_idx (department_id, status), the Assets list by
--   department.
--
-- asset_condition_change: each change of an asset's condition, with who
-- recorded it, when and an optional note. Only ever inserted.
--   asset_condition_change_check  both conditions are one of the four, and
--                                 they differ
--   Index: asset_condition_change_asset_idx (asset_id, changed_at), the
--   asset page's condition history.
--
-- asset_transfer: a transfer of one asset between departments. Requested
-- (with a reason), then approved or rejected (with a comment), then received
-- by the receiving department, which moves the asset.
--   asset_transfer_departments_check  from and to differ
--   asset_transfer_reason_check       the reason is not blank
--   asset_transfer_status_check       requested, approved, rejected, received
--   asset_transfer_decided_check      a requested transfer has no decision;
--                                     any later one has decided_by and
--                                     decided_at, not before the request
--   asset_transfer_rejected_check     a rejection gives a non-blank comment
--   asset_transfer_received_check     received exactly when received_by and
--                                     received_at are set, not before the
--                                     decision
--   Indexes: asset_transfer_open_uniq UNIQUE (asset_id) WHERE status IN
--   ('requested', 'approved'): one open transfer per asset;
--   asset_transfer_asset_idx (asset_id, requested_at), an asset's transfers;
--   asset_transfer_status_idx (status, requested_at), the Transfers list.
--
-- A disposed asset cannot be transferred, and a transfer approver must be
-- the administrator or the head of the receiving department: a CHECK cannot
-- read another row, so the actions (src/app/actions/assets.ts) refuse them
-- under the asset's row lock.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, asset_transfer_from_department_id_department_id_fk, is 50).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "asset" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_tag" text NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"serial_no" text,
	"department_id" integer NOT NULL,
	"location" text,
	"purchase_date" date,
	"cost" integer,
	"vendor" text,
	"warranty_end" date,
	"amc_end" date,
	"condition" text DEFAULT 'good' NOT NULL,
	"status" text DEFAULT 'in_use' NOT NULL,
	"disposed_by" integer,
	"disposed_at" timestamp with time zone,
	"disposal_reason" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_asset_tag_unique" UNIQUE("asset_tag"),
	CONSTRAINT "asset_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_disposed_by_app_user_id_fk" FOREIGN KEY ("disposed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_text_check" CHECK (btrim("name") <> '' AND btrim("asset_tag") <> '' AND "asset_tag" = upper("asset_tag")),
	CONSTRAINT "asset_category_check" CHECK ("category" IN ('medical_equipment', 'it', 'furniture', 'vehicle', 'other')),
	CONSTRAINT "asset_condition_check" CHECK ("condition" IN ('good', 'needs_repair', 'under_repair', 'condemned')),
	CONSTRAINT "asset_status_check" CHECK ("status" IN ('in_use', 'in_store', 'transferred', 'disposed')),
	CONSTRAINT "asset_cost_check" CHECK ("cost" IS NULL OR "cost" >= 0),
	CONSTRAINT "asset_disposed_check" CHECK (("status" <> 'disposed' AND "disposed_by" IS NULL AND "disposed_at" IS NULL AND "disposal_reason" IS NULL) OR ("status" = 'disposed' AND "disposed_by" IS NOT NULL AND "disposed_at" IS NOT NULL AND "disposal_reason" IS NOT NULL AND btrim("disposal_reason") <> ''))
);--> statement-breakpoint
ALTER TABLE "asset" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "asset" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "asset_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_department_idx" ON "asset" ("department_id", "status");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_condition_change" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"from_condition" text NOT NULL,
	"to_condition" text NOT NULL,
	"note" text,
	"changed_by" integer NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "asset_condition_change_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_condition_change_changed_by_app_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_condition_change_check" CHECK ("from_condition" IN ('good', 'needs_repair', 'under_repair', 'condemned') AND "to_condition" IN ('good', 'needs_repair', 'under_repair', 'condemned') AND "from_condition" <> "to_condition")
);--> statement-breakpoint
ALTER TABLE "asset_condition_change" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "asset_condition_change" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "asset_condition_change_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_condition_change_asset_idx" ON "asset_condition_change" ("asset_id", "changed_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_transfer" (
	"id" serial PRIMARY KEY NOT NULL,
	"asset_id" integer NOT NULL,
	"from_department_id" integer NOT NULL,
	"to_department_id" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"received_by" integer,
	"received_at" timestamp with time zone,
	CONSTRAINT "asset_transfer_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_from_department_id_department_id_fk" FOREIGN KEY ("from_department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_to_department_id_department_id_fk" FOREIGN KEY ("to_department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_received_by_app_user_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "asset_transfer_departments_check" CHECK ("from_department_id" <> "to_department_id"),
	CONSTRAINT "asset_transfer_reason_check" CHECK (btrim("reason") <> ''),
	CONSTRAINT "asset_transfer_status_check" CHECK ("status" IN ('requested', 'approved', 'rejected', 'received')),
	CONSTRAINT "asset_transfer_decided_check" CHECK (("status" = 'requested' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "decision_comment" IS NULL) OR ("status" <> 'requested' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "decided_at" >= "requested_at")),
	CONSTRAINT "asset_transfer_rejected_check" CHECK ("status" <> 'rejected' OR ("decision_comment" IS NOT NULL AND btrim("decision_comment") <> '')),
	CONSTRAINT "asset_transfer_received_check" CHECK (("status" = 'received' AND "received_by" IS NOT NULL AND "received_at" IS NOT NULL AND "received_at" >= "decided_at") OR ("status" <> 'received' AND "received_by" IS NULL AND "received_at" IS NULL))
);--> statement-breakpoint
ALTER TABLE "asset_transfer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "asset_transfer" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "asset_transfer_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "asset_transfer_open_uniq" ON "asset_transfer" ("asset_id") WHERE "status" IN ('requested', 'approved');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_transfer_asset_idx" ON "asset_transfer" ("asset_id", "requested_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_transfer_status_idx" ON "asset_transfer" ("status", "requested_at");
