-- Hospital Operations: Laundry Management and Housekeeping Management
-- Roles: laundry_supervisor, laundry_staff, housekeeping_supervisor, housekeeping_staff
-- (The app_user.role column is plain text with no CHECK constraint — no ALTER needed.)

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "laundry_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"department" text NOT NULL,
	"ward_id" integer,
	"item_type" text NOT NULL,
	"qty_requested" integer NOT NULL,
	"qty_collected" integer,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"notes" text,
	"batch_id" integer,
	"created_by" integer,
	"collected_by" integer,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "laundry_batch" (
	"id" serial PRIMARY KEY NOT NULL,
	"batch_no" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"machine_no" text,
	"assigned_to" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "laundry_batch_batch_no_unique" UNIQUE("batch_no")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "linen_inventory" (
	"id" serial PRIMARY KEY NOT NULL,
	"item_type" text NOT NULL,
	"dirty_count" integer DEFAULT 0 NOT NULL,
	"clean_count" integer DEFAULT 0 NOT NULL,
	"damaged_count" integer DEFAULT 0 NOT NULL,
	"last_updated" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hk_task" (
	"id" serial PRIMARY KEY NOT NULL,
	"location_type" text NOT NULL,
	"location_name" text NOT NULL,
	"task_type" text DEFAULT 'routine' NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"assigned_to" integer,
	"assigned_by" integer,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"verified_by" integer,
	"verified_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hk_checklist_item" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_id" integer NOT NULL,
	"item_name" text NOT NULL,
	"is_done" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hk_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"location_name" text NOT NULL,
	"request_type" text DEFAULT 'spot_clean' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"notes" text,
	"status" text DEFAULT 'open' NOT NULL,
	"requested_by" integer,
	"task_id" integer,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cleaning_material" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"qty_on_hand" integer DEFAULT 0 NOT NULL,
	"reorder_level" integer DEFAULT 0 NOT NULL,
	"last_updated" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "laundry_request" ADD CONSTRAINT "laundry_request_ward_id_ward_id_fk" FOREIGN KEY ("ward_id") REFERENCES "public"."ward"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "laundry_request" ADD CONSTRAINT "laundry_request_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "laundry_request" ADD CONSTRAINT "laundry_request_collected_by_app_user_id_fk" FOREIGN KEY ("collected_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "laundry_batch" ADD CONSTRAINT "laundry_batch_assigned_to_app_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_task" ADD CONSTRAINT "hk_task_assigned_to_app_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_task" ADD CONSTRAINT "hk_task_assigned_by_app_user_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_task" ADD CONSTRAINT "hk_task_verified_by_app_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_checklist_item" ADD CONSTRAINT "hk_checklist_item_task_id_hk_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."hk_task"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_checklist_item" ADD CONSTRAINT "hk_checklist_item_done_by_app_user_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_request" ADD CONSTRAINT "hk_request_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hk_request" ADD CONSTRAINT "hk_request_task_id_hk_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."hk_task"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "laundry_request_status_idx" ON "laundry_request" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "laundry_request_created_at_idx" ON "laundry_request" USING btree ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hk_task_status_idx" ON "hk_task" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hk_task_scheduled_for_idx" ON "hk_task" USING btree ("scheduled_for");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hk_request_status_idx" ON "hk_request" USING btree ("status");
--> statement-breakpoint
-- Seed initial linen inventory items
INSERT INTO "linen_inventory" ("item_type", "dirty_count", "clean_count", "damaged_count", "last_updated")
VALUES
  ('Bed Sheets', 0, 120, 3, NOW()),
  ('Pillow Covers', 0, 80, 2, NOW()),
  ('Blankets', 0, 60, 1, NOW()),
  ('Patient Gowns', 0, 90, 4, NOW()),
  ('Surgical Drapes', 0, 40, 0, NOW()),
  ('Towels', 0, 100, 5, NOW()),
  ('Draw Sheets', 0, 50, 1, NOW()),
  ('ICU Sheets', 0, 30, 0, NOW())
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Seed cleaning materials
INSERT INTO "cleaning_material" ("name", "unit", "qty_on_hand", "reorder_level", "last_updated")
VALUES
  ('Phenyl Disinfectant', 'Litre', 50, 20, NOW()),
  ('Floor Cleaning Liquid', 'Litre', 40, 15, NOW()),
  ('Hand Sanitiser', 'Litre', 30, 10, NOW()),
  ('Toilet Cleaner', 'Litre', 25, 10, NOW()),
  ('Glass Cleaner', 'Litre', 20, 8, NOW()),
  ('Mop Heads', 'Piece', 24, 10, NOW()),
  ('Garbage Bags (Large)', 'Roll', 15, 5, NOW()),
  ('Garbage Bags (Small)', 'Roll', 20, 8, NOW()),
  ('Gloves (Housekeeping)', 'Pair', 100, 50, NOW()),
  ('Scrub Pads', 'Piece', 50, 20, NOW())
ON CONFLICT DO NOTHING;
