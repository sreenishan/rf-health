-- Bill line reversal (GAP-010, HMIS-020), an owner-approved exception to
-- forward-only. Additive only: one new table. No existing row is rewritten.
--
-- While a final bill is voided (voidBill reopened the visit for billing), a
-- billing user may reverse one wrong charge line with a reason
-- (reverseBillLine in src/app/actions/billing.ts). The reversal is a NEW
-- bill_line on the same encounter: the original's category, rate and the
-- negated qty, amount, payer share and patient share, described as
-- "Reversal of <original description>". Nothing is deleted or edited: both
-- lines stay on the bill, and every total (the reissued -R bill, the payer
-- share and the claim, the worklists, revenue) is a plain sum of the lines, so
-- it nets the two. Partial reversal is not offered.
--
-- bill_line_reversal links the two lines and keeps the reason (a fixed list,
-- REVERSAL_REASONS in src/lib/constants.ts), an optional note, who reversed it
-- and when. It is a side table, like bill_posting and encounter_payer, so
-- bill_line (one of the five core tables) keeps exactly its shape.
--
--   bill_line_id      the line reversed. UNIQUE: a line is reversed at most once.
--   reversal_line_id  the negative line written for it. UNIQUE: one link per
--                     reversal line.
--
-- The action also refuses to reverse a reversal line, a line of another
-- encounter and any line on a billed visit, under a lock on the encounter row;
-- the unique indexes make the database refuse a second reversal of one line
-- when two requests race. Only ever inserted by the app.
--
-- Like every table: RLS on, nothing granted to Supabase's public API roles;
-- only the server reads it.
--
-- CREATE ... IF NOT EXISTS skips what is already there, so this file can be run
-- again safely.
CREATE TABLE IF NOT EXISTS "bill_line_reversal" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"bill_line_id" integer NOT NULL,
	"reversal_line_id" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"reversed_by" integer,
	"reversed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bill_line_reversal_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_line_reversal_bill_line_id_bill_line_id_fk" FOREIGN KEY ("bill_line_id") REFERENCES "public"."bill_line"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_line_reversal_reversal_line_id_bill_line_id_fk" FOREIGN KEY ("reversal_line_id") REFERENCES "public"."bill_line"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_line_reversal_reversed_by_app_user_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_line_reversal_two_lines_check" CHECK ("bill_line_id" <> "reversal_line_id")
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bill_line_reversal_bill_line_id_uniq" ON "bill_line_reversal" ("bill_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bill_line_reversal_reversal_line_id_uniq" ON "bill_line_reversal" ("reversal_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bill_line_reversal_encounter_id_idx" ON "bill_line_reversal" ("encounter_id");--> statement-breakpoint
ALTER TABLE "bill_line_reversal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "bill_line_reversal" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "bill_line_reversal_id_seq" FROM anon, authenticated;
