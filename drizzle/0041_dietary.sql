-- Dietary Management Module
-- Roles: dietary_supervisor, dietary_staff
-- (app_user.role is plain text with no CHECK constraint — no ALTER needed.)

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "diet_order" (
	"id" serial PRIMARY KEY NOT NULL,
	"admission_id" integer NOT NULL,
	"diet_type" text NOT NULL,
	"notes" text,
	"ordered_by" integer NOT NULL,
	"ordered_at" timestamp with time zone NOT NULL DEFAULT now(),
	"status" text DEFAULT 'active' NOT NULL,
	"discontinued_by" integer,
	"discontinued_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "diet_order" ADD CONSTRAINT "diet_order_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "diet_order" ADD CONSTRAINT "diet_order_ordered_by_app_user_id_fk" FOREIGN KEY ("ordered_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "diet_order" ADD CONSTRAINT "diet_order_discontinued_by_app_user_id_fk" FOREIGN KEY ("discontinued_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "diet_order_admission_idx" ON "diet_order" ("admission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "diet_order_status_idx" ON "diet_order" ("status");
