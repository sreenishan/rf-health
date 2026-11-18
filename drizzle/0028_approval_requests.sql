-- Hospital feedback step 5e: hierarchy and approval requests (owner approval,
-- 18 Nov 2026, step 5 design note section 5; owner's choice "up the chain with
-- limits"). Additive: one nullable column on staff, two new tables with their
-- CHECKs and indexes. No existing column, constraint or row is changed.
--
-- ORDER: apply 0025_admin_foundation and 0026_assets before this file, or in
-- the same db:migrate run (approval_request refers to staff, department,
-- asset and asset_transfer). drizzle skips a migration whose journal 'when'
-- is older than the newest one already applied.
--
-- staff.approval_limit: the most, in whole rupees, this manager may finally
-- approve. NULL (every existing row): no authority to finalise, so an
-- approval passes the request up the line. Set by the administrator only
-- (audited with the old and new limit).
--   staff_approval_limit_check     NULL, or at least 1 rupee
--
-- approval_request: one request raised by a staff member with a login.
-- Purchase, asset transfer or other. Pending (with the manager named by
-- current_staff_id and current_approver_id, or with the administrator when
-- both are NULL), returned (with the raiser for changes), then approved,
-- rejected or withdrawn.
--   approval_request_type_check       purchase, asset_transfer, other
--   approval_request_status_check     pending, returned, approved, rejected,
--                                     withdrawn
--   approval_request_text_check       title and details are not blank
--   approval_request_amount_check     a purchase has an amount of at least 1;
--                                     an other request has none or at least
--                                     1; an asset transfer has none
--   approval_request_asset_check      asset_id, from_department_id and
--                                     to_department_id are all set (and the
--                                     two departments differ) exactly when
--                                     the type is asset_transfer
--   approval_request_route_check      only a pending request waits for
--                                     someone: a manager (staff record and
--                                     login both set) or the administrator
--                                     (both NULL)
--   approval_request_level_check      approvals since the last submission
--                                     are not negative, and nought once
--                                     returned or withdrawn
--   approval_request_closed_check     an open request (pending, returned)
--                                     has no closing; a closed one (approved,
--                                     rejected, withdrawn) has closed_by and
--                                     closed_at, not before it was raised
--   approval_request_rejected_check   a rejection gives a non-blank comment
--   approval_request_submitted_check  the latest submission is not before
--                                     it was raised
--   approval_request_transfer_check   an asset transfer is linked exactly
--                                     when an asset transfer request is
--                                     approved
--   Indexes: approval_request_raiser_idx (raised_by_staff_id, raised_at), a
--   person's requests; approval_request_approver_idx (current_approver_id)
--   WHERE status = 'pending', Awaiting My Approval; approval_request_status_idx
--   (status, submitted_at), All Requests; approval_request_transfer_uniq
--   UNIQUE (asset_transfer_id) WHERE asset_transfer_id IS NOT NULL, one
--   request per asset transfer.
--
-- approval_request_step: every step of a request, only ever inserted.
--   approval_request_step_action_check    raised, resubmitted, approved,
--                                         rejected, returned, withdrawn
--   approval_request_step_acted_as_check  raiser, manager, admin
--   approval_request_step_actor_check     a manager's step names their
--                                         staff record
--   approval_request_step_role_check      raised, resubmitted and withdrawn
--                                         are the raiser's steps, and only
--                                         those
--   approval_request_step_comment_check   a rejection or a return gives a
--                                         non-blank comment
--   approval_request_step_final_check     only an approval is final, and an
--                                         administrator's approval always is
--   approval_request_step_routed_to_check manager or admin
--   approval_request_step_routed_check    a step that sends the request on
--                                         (raised, resubmitted, an approval
--                                         that is not final) says where; a
--                                         manager is named (staff record and
--                                         login), the administrator is not;
--                                         no other step routes
--   approval_request_step_note_check      a routing note only on a step
--                                         that routes
--   Indexes: approval_request_step_request_idx (request_id, acted_at), a
--   request's history; approval_request_step_actor_idx (acted_by,
--   request_id), the requests a login acted on (who may open a request).
--
-- Who is due, a decision by the raiser, the walk up the reporting line, the
-- approval limit and the 5b transfer rules (one open transfer per asset, no
-- disposed asset) cannot be CHECKed (a CHECK cannot read another row): the
-- actions (src/app/actions/requests.ts) check them under the request's, the
-- staff record's and the asset's row locks, and asset_transfer_open_uniq
-- (0026) refuses a second open transfer again.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, approval_request_step_request_id_approval_request_id_fk and
-- approval_request_asset_transfer_id_asset_transfer_id_fk, are 55).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
ALTER TABLE "staff" ADD COLUMN IF NOT EXISTS "approval_limit" integer CONSTRAINT "staff_approval_limit_check" CHECK ("approval_limit" IS NULL OR "approval_limit" >= 1);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approval_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"details" text NOT NULL,
	"amount" integer,
	"asset_id" integer,
	"from_department_id" integer,
	"to_department_id" integer,
	"raised_by_staff_id" integer NOT NULL,
	"raised_by" integer NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_staff_id" integer,
	"current_approver_id" integer,
	"level" integer DEFAULT 0 NOT NULL,
	"closed_by" integer,
	"closed_at" timestamp with time zone,
	"closing_comment" text,
	"asset_transfer_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_request_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_from_department_id_department_id_fk" FOREIGN KEY ("from_department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_to_department_id_department_id_fk" FOREIGN KEY ("to_department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_raised_by_staff_id_staff_id_fk" FOREIGN KEY ("raised_by_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_raised_by_app_user_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_current_staff_id_staff_id_fk" FOREIGN KEY ("current_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_current_approver_id_app_user_id_fk" FOREIGN KEY ("current_approver_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_closed_by_app_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_asset_transfer_id_asset_transfer_id_fk" FOREIGN KEY ("asset_transfer_id") REFERENCES "public"."asset_transfer"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_type_check" CHECK ("type" IN ('purchase', 'asset_transfer', 'other')),
	CONSTRAINT "approval_request_status_check" CHECK ("status" IN ('pending', 'returned', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "approval_request_text_check" CHECK (btrim("title") <> '' AND btrim("details") <> ''),
	CONSTRAINT "approval_request_amount_check" CHECK (("type" = 'purchase' AND "amount" IS NOT NULL AND "amount" >= 1) OR ("type" = 'other' AND ("amount" IS NULL OR "amount" >= 1)) OR ("type" = 'asset_transfer' AND "amount" IS NULL)),
	CONSTRAINT "approval_request_asset_check" CHECK (("type" = 'asset_transfer' AND "asset_id" IS NOT NULL AND "from_department_id" IS NOT NULL AND "to_department_id" IS NOT NULL AND "from_department_id" <> "to_department_id") OR ("type" <> 'asset_transfer' AND "asset_id" IS NULL AND "from_department_id" IS NULL AND "to_department_id" IS NULL)),
	CONSTRAINT "approval_request_route_check" CHECK (("status" = 'pending' AND (("current_staff_id" IS NULL AND "current_approver_id" IS NULL) OR ("current_staff_id" IS NOT NULL AND "current_approver_id" IS NOT NULL))) OR ("status" <> 'pending' AND "current_staff_id" IS NULL AND "current_approver_id" IS NULL)),
	CONSTRAINT "approval_request_level_check" CHECK ("level" >= 0 AND ("status" NOT IN ('returned', 'withdrawn') OR "level" = 0)),
	CONSTRAINT "approval_request_closed_check" CHECK (("status" IN ('pending', 'returned') AND "closed_by" IS NULL AND "closed_at" IS NULL AND "closing_comment" IS NULL) OR ("status" IN ('approved', 'rejected', 'withdrawn') AND "closed_by" IS NOT NULL AND "closed_at" IS NOT NULL AND "closed_at" >= "raised_at")),
	CONSTRAINT "approval_request_rejected_check" CHECK ("status" <> 'rejected' OR ("closing_comment" IS NOT NULL AND btrim("closing_comment") <> '')),
	CONSTRAINT "approval_request_submitted_check" CHECK ("submitted_at" >= "raised_at"),
	CONSTRAINT "approval_request_transfer_check" CHECK (("asset_transfer_id" IS NOT NULL AND "type" = 'asset_transfer' AND "status" = 'approved') OR ("asset_transfer_id" IS NULL AND NOT ("type" = 'asset_transfer' AND "status" = 'approved')))
);--> statement-breakpoint
ALTER TABLE "approval_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "approval_request" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "approval_request_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approval_request_step" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"action" text NOT NULL,
	"acted_by" integer NOT NULL,
	"acted_as" text NOT NULL,
	"actor_staff_id" integer,
	"acted_at" timestamp with time zone NOT NULL,
	"comment" text,
	"final" boolean DEFAULT false NOT NULL,
	"routed_to" text,
	"next_staff_id" integer,
	"next_approver_id" integer,
	"routing_note" text,
	CONSTRAINT "approval_request_step_request_id_approval_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_request"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_step_acted_by_app_user_id_fk" FOREIGN KEY ("acted_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_step_actor_staff_id_staff_id_fk" FOREIGN KEY ("actor_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_step_next_staff_id_staff_id_fk" FOREIGN KEY ("next_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_step_next_approver_id_app_user_id_fk" FOREIGN KEY ("next_approver_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "approval_request_step_action_check" CHECK ("action" IN ('raised', 'resubmitted', 'approved', 'rejected', 'returned', 'withdrawn')),
	CONSTRAINT "approval_request_step_acted_as_check" CHECK ("acted_as" IN ('raiser', 'manager', 'admin')),
	CONSTRAINT "approval_request_step_actor_check" CHECK ("acted_as" <> 'manager' OR "actor_staff_id" IS NOT NULL),
	CONSTRAINT "approval_request_step_role_check" CHECK (("action" IN ('raised', 'resubmitted', 'withdrawn')) = ("acted_as" = 'raiser')),
	CONSTRAINT "approval_request_step_comment_check" CHECK ("action" NOT IN ('rejected', 'returned') OR ("comment" IS NOT NULL AND btrim("comment") <> '')),
	CONSTRAINT "approval_request_step_final_check" CHECK ((NOT "final" OR "action" = 'approved') AND ("action" <> 'approved' OR "acted_as" <> 'admin' OR "final")),
	CONSTRAINT "approval_request_step_routed_to_check" CHECK ("routed_to" IS NULL OR "routed_to" IN ('manager', 'admin')),
	CONSTRAINT "approval_request_step_routed_check" CHECK ((("action" IN ('raised', 'resubmitted') OR ("action" = 'approved' AND NOT "final")) = ("routed_to" IS NOT NULL)) AND (("routed_to" IS NOT NULL AND "routed_to" = 'manager' AND "next_staff_id" IS NOT NULL AND "next_approver_id" IS NOT NULL) OR ("routed_to" IS DISTINCT FROM 'manager' AND "next_staff_id" IS NULL AND "next_approver_id" IS NULL))),
	CONSTRAINT "approval_request_step_note_check" CHECK ("routing_note" IS NULL OR "routed_to" IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE "approval_request_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "approval_request_step" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "approval_request_step_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_raiser_idx" ON "approval_request" ("raised_by_staff_id", "raised_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_approver_idx" ON "approval_request" ("current_approver_id") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_status_idx" ON "approval_request" ("status", "submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "approval_request_transfer_uniq" ON "approval_request" ("asset_transfer_id") WHERE "asset_transfer_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_step_request_idx" ON "approval_request_step" ("request_id", "acted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_step_actor_idx" ON "approval_request_step" ("acted_by", "request_id");
