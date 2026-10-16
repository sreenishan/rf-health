-- Transfers during an inpatient stay (GAP-005, HMIS-012; owner decision,
-- 15 Oct 2026). Additive only: two new tables. No existing row is rewritten.
--
-- BED MOVES. A nurse or the front desk moves an admitted patient to a vacant
-- bed in any ward, with a reason from a fixed list (BED_TRANSFER_REASONS in
-- src/lib/constants.ts) and an optional note (transferBed in
-- src/app/actions/transfers.ts). The move itself lives in the occupancy ledger,
-- exactly as a discharge does: the stay's open bed_occupancy row is closed
-- (to_ts) and a new row opens on the new bed at the same instant; the old bed
-- goes to cleaning and the new one to occupied. bed_transfer links the two
-- occupancies and keeps the reason, the note, who moved the patient and when.
-- It is a side table, like bill_line_reversal, so bed_occupancy (one of the
-- five core tables) keeps exactly its shape.
--
--   from_occupancy_id  the occupancy the move closed. UNIQUE: an occupancy is
--                      left at most once, so a move sent twice (a double click,
--                      a second tab) cannot move the patient twice.
--   to_occupancy_id    the occupancy the move opened. UNIQUE.
--
-- TREATING CONSULTANT. A doctor changes the treating consultant of an admitted
-- patient, with a reason (CONSULTANT_CHANGE_REASONS) and an optional note
-- (changeConsultant). encounter.consultant_id holds the treating consultant,
-- which every chart, board and list reads; it moves in the same transaction as
-- the consultant_transfer row, which keeps who it was before, who it is now,
-- why, who changed it and when. encounter.department (the specialty the
-- patient was admitted under) does not change.
--
-- Room rent: no column. The stay is still counted in 24-hour blocks from
-- admission (bedDays), and each block is charged at the ward where the patient
-- spent the most of it (src/lib/room-rent.ts). Bed-day postings keep their
-- source ids ("<first occupancy>:<block>"), which for a stay with one occupancy
-- are the ids already posted, so nothing posted is derived again.
--
-- Both tables are only ever inserted by the app. Like every table: RLS on,
-- nothing granted to Supabase's public API roles; only the server reads them.
--
-- CREATE ... IF NOT EXISTS skips what is already there, so this file can be run
-- again safely.
CREATE TABLE IF NOT EXISTS "bed_transfer" (
	"id" serial PRIMARY KEY NOT NULL,
	"admission_id" integer NOT NULL,
	"from_occupancy_id" integer NOT NULL,
	"to_occupancy_id" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"transferred_by" integer,
	"transferred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bed_transfer_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bed_transfer_from_occupancy_id_bed_occupancy_id_fk" FOREIGN KEY ("from_occupancy_id") REFERENCES "public"."bed_occupancy"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bed_transfer_to_occupancy_id_bed_occupancy_id_fk" FOREIGN KEY ("to_occupancy_id") REFERENCES "public"."bed_occupancy"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bed_transfer_transferred_by_app_user_id_fk" FOREIGN KEY ("transferred_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bed_transfer_two_occupancies_check" CHECK ("from_occupancy_id" <> "to_occupancy_id")
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bed_transfer_from_occupancy_id_uniq" ON "bed_transfer" ("from_occupancy_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bed_transfer_to_occupancy_id_uniq" ON "bed_transfer" ("to_occupancy_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bed_transfer_admission_id_idx" ON "bed_transfer" ("admission_id");--> statement-breakpoint
ALTER TABLE "bed_transfer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "bed_transfer" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "bed_transfer_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consultant_transfer" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"admission_id" integer NOT NULL,
	"from_consultant_id" integer NOT NULL,
	"to_consultant_id" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"changed_by" integer,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "consultant_transfer_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_transfer_admission_id_admission_id_fk" FOREIGN KEY ("admission_id") REFERENCES "public"."admission"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_transfer_from_consultant_id_consultant_id_fk" FOREIGN KEY ("from_consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_transfer_to_consultant_id_consultant_id_fk" FOREIGN KEY ("to_consultant_id") REFERENCES "public"."consultant"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_transfer_changed_by_app_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "consultant_transfer_two_consultants_check" CHECK ("from_consultant_id" <> "to_consultant_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultant_transfer_encounter_id_idx" ON "consultant_transfer" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultant_transfer_admission_id_idx" ON "consultant_transfer" ("admission_id");--> statement-breakpoint
ALTER TABLE "consultant_transfer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "consultant_transfer" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "consultant_transfer_id_seq" FROM anon, authenticated;
