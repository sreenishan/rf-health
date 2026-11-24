-- Billing: payments, receipts, refunds and discounts (owner approval, 24 Nov
-- 2026, billing-payments design note and its owner decisions). Additive:
-- five new tables with their CHECKs and indexes. No existing table, column,
-- constraint or row is changed: admission.advance_amount stays as it is and
-- is not migrated (a stay admitted before this release keeps its typed
-- advance, counted in its balance), and a discount is a new bill_line row in
-- category Discount, written by the application, never by this file.
--
-- ORDER: apply after 0029_payroll (or in the same db:migrate run). drizzle
-- skips a migration whose journal 'when' is older than the newest one
-- already applied.
--
-- Every amount is whole rupees (integer).
--
-- document_counter: the last number given in each series (RCP receipts, RFD
-- refund vouchers) and IST year. Taken with INSERT ... ON CONFLICT DO UPDATE
-- ... RETURNING inside the transaction that writes the receipt or refund, so
-- the row lock serialises two counters and a number is never given twice.
--   document_counter_series_year_unique  UNIQUE (series, year)
--   document_counter_series_check    RCP, RFD
--   document_counter_year_check      2000 to 9999
--   document_counter_last_no_check   1 or more
--
-- receipt: money received against a visit (kind deposit before the final
-- bill, payment against it). Never edited or deleted: cancelled with a
-- reason, after which its amount no longer counts.
--   receipt_receipt_no_unique        UNIQUE (receipt_no)
--   receipt_no_check                 RCP-<year>-<6 or more digits>, the year
--                                    being received_at's year in India
--   receipt_kind_check               deposit, payment
--   receipt_mode_check               cash, card, upi, bank_transfer
--   receipt_amount_check             1 to 1,00,00,000
--   receipt_reference_check          a reference is NULL or not blank, and
--                                    every mode but cash has one
--   receipt_paid_by_check            paid_by is NULL or not blank
--   receipt_cancelled_check          cancelled_by, cancelled_at and
--                                    cancel_reason are all NULL, or all set
--                                    with a reason that is not blank and a
--                                    time not before the receipt
--   Indexes: receipt_encounter_idx (encounter_id), a visit's receipts;
--   receipt_received_at_idx (received_at), a day's collections;
--   receipt_cancelled_at_idx (cancelled_at) WHERE cancelled_at IS NOT NULL,
--   a day's cancellations.
--
-- refund: money paid back from the visit's credit. Only ever inserted.
--   refund_refund_no_unique          UNIQUE (refund_no)
--   refund_no_check                  RFD-<year>-<6 or more digits>, the year
--                                    being refunded_at's year in India
--   refund_mode_check                cash, card, upi, bank_transfer
--   refund_amount_check              1 to 1,00,00,000
--   refund_reference_check           as on a receipt
--   refund_reason_check              the reason is not blank
--   Indexes: refund_encounter_idx (encounter_id); refund_refunded_at_idx
--   (refunded_at), a day's refunds.
--
-- discount_request: a discount above the approval limit (more than 5,000
-- rupees, or more than 20% of the patient share), waiting for the
-- administrator. Nothing is on the bill until it is approved and billing
-- applies it.
--   discount_request_amount_check    1 to 1,00,00,000
--   discount_request_percent_check   NULL or 1 to 100
--   discount_request_reason_check    Staff, Senior citizen, Hardship,
--                                    Management approved, Other
--   discount_request_note_check      a note is NULL or not blank
--   discount_request_status_check    pending, approved, rejected, withdrawn,
--                                    applied
--   discount_request_decided_check   pending: decided_by, decided_at and
--                                    decision_note all NULL; any other
--                                    status: decided_by and decided_at set,
--                                    not before the request (decided_by is
--                                    who took it out of pending: the
--                                    approving or rejecting administrator,
--                                    or the billing user who withdrew it)
--   discount_request_decision_note_check  NULL or not blank, and set when
--                                    rejected
--   Indexes: discount_request_one_open_idx UNIQUE (encounter_id) WHERE
--   status is pending or approved, so a visit has at most one open request;
--   discount_request_pending_idx (requested_at) WHERE status = 'pending',
--   the administrator's approvals list.
--
-- bill_discount: a discount on the bill, linking its negative bill_line
-- (category Discount, patient share only) to why, how much, the percentage
-- if any, who gave it and the approved request, if it needed one. Only ever
-- inserted.
--   bill_discount_bill_line_id_unique  UNIQUE (bill_line_id)
--   bill_discount_request_id_unique  UNIQUE (request_id): a request is
--                                    applied once
--   bill_discount_amount_check       1 to 1,00,00,000
--   bill_discount_percent_check      NULL or 1 to 100
--   bill_discount_reason_check       the five reasons above
--   bill_discount_note_check         a note is NULL or not blank
--   Index: bill_discount_encounter_idx (encounter_id).
--
-- That a discount never exceeds the patient share, a refund never exceeds
-- the visit's credit, a deposit is taken only before the final bill and a
-- payment only against it cannot be CHECKed (a CHECK cannot read another
-- row): the actions (src/app/actions/payments.ts) decide each under the
-- visit's row lock, in the transaction that writes it and its audit row.
--
-- Every foreign key name drizzle-kit drafted is under 63 characters (the
-- longest, bill_discount_request_id_discount_request_id_fk, is 47).
--
-- Each new table enables RLS and revokes Supabase's public API roles on the
-- table and its id sequence (docs/CONVENTIONS.md, "Writing a migration").
-- IF NOT EXISTS lets this file run again.
CREATE TABLE IF NOT EXISTS "document_counter" (
	"id" serial PRIMARY KEY NOT NULL,
	"series" text NOT NULL,
	"year" integer NOT NULL,
	"last_no" integer NOT NULL,
	CONSTRAINT "document_counter_series_year_unique" UNIQUE("series","year"),
	CONSTRAINT "document_counter_series_check" CHECK ("series" IN ('RCP', 'RFD')),
	CONSTRAINT "document_counter_year_check" CHECK ("year" BETWEEN 2000 AND 9999),
	CONSTRAINT "document_counter_last_no_check" CHECK ("last_no" >= 1)
);--> statement-breakpoint
ALTER TABLE "document_counter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "document_counter" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "document_counter_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "receipt" (
	"id" serial PRIMARY KEY NOT NULL,
	"receipt_no" text NOT NULL,
	"encounter_id" integer NOT NULL,
	"kind" text NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"amount" integer NOT NULL,
	"paid_by" text,
	"received_by" integer NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"cancelled_by" integer,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "receipt_receipt_no_unique" UNIQUE("receipt_no"),
	CONSTRAINT "receipt_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "receipt_received_by_app_user_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "receipt_cancelled_by_app_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "receipt_no_check" CHECK ("receipt_no" ~ '^RCP-[0-9]{4}-[0-9]{6,}$' AND substr("receipt_no", 5, 4)::integer = EXTRACT(YEAR FROM ("received_at" AT TIME ZONE 'Asia/Kolkata'))),
	CONSTRAINT "receipt_kind_check" CHECK ("kind" IN ('deposit', 'payment')),
	CONSTRAINT "receipt_mode_check" CHECK ("mode" IN ('cash', 'card', 'upi', 'bank_transfer')),
	CONSTRAINT "receipt_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000),
	CONSTRAINT "receipt_reference_check" CHECK (("reference" IS NULL OR btrim("reference") <> '') AND ("mode" = 'cash' OR "reference" IS NOT NULL)),
	CONSTRAINT "receipt_paid_by_check" CHECK ("paid_by" IS NULL OR btrim("paid_by") <> ''),
	CONSTRAINT "receipt_cancelled_check" CHECK (("cancelled_by" IS NULL AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL) OR ("cancelled_by" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL AND btrim("cancel_reason") <> '' AND "cancelled_at" >= "received_at"))
);--> statement-breakpoint
ALTER TABLE "receipt" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "receipt" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "receipt_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "refund" (
	"id" serial PRIMARY KEY NOT NULL,
	"refund_no" text NOT NULL,
	"encounter_id" integer NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"refunded_by" integer NOT NULL,
	"refunded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "refund_refund_no_unique" UNIQUE("refund_no"),
	CONSTRAINT "refund_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "refund_refunded_by_app_user_id_fk" FOREIGN KEY ("refunded_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "refund_no_check" CHECK ("refund_no" ~ '^RFD-[0-9]{4}-[0-9]{6,}$' AND substr("refund_no", 5, 4)::integer = EXTRACT(YEAR FROM ("refunded_at" AT TIME ZONE 'Asia/Kolkata'))),
	CONSTRAINT "refund_mode_check" CHECK ("mode" IN ('cash', 'card', 'upi', 'bank_transfer')),
	CONSTRAINT "refund_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000),
	CONSTRAINT "refund_reference_check" CHECK (("reference" IS NULL OR btrim("reference") <> '') AND ("mode" = 'cash' OR "reference" IS NOT NULL)),
	CONSTRAINT "refund_reason_check" CHECK (btrim("reason") <> '')
);--> statement-breakpoint
ALTER TABLE "refund" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "refund" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "refund_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discount_request" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"amount" integer NOT NULL,
	"percent" integer,
	"reason" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" integer NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "discount_request_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discount_request_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discount_request_decided_by_app_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "discount_request_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000),
	CONSTRAINT "discount_request_percent_check" CHECK ("percent" IS NULL OR "percent" BETWEEN 1 AND 100),
	CONSTRAINT "discount_request_reason_check" CHECK ("reason" IN ('Staff', 'Senior citizen', 'Hardship', 'Management approved', 'Other')),
	CONSTRAINT "discount_request_note_check" CHECK ("note" IS NULL OR btrim("note") <> ''),
	CONSTRAINT "discount_request_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn', 'applied')),
	CONSTRAINT "discount_request_decided_check" CHECK (("status" = 'pending' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "decision_note" IS NULL) OR ("status" <> 'pending' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "decided_at" >= "requested_at")),
	CONSTRAINT "discount_request_decision_note_check" CHECK (("decision_note" IS NULL OR btrim("decision_note") <> '') AND ("status" <> 'rejected' OR "decision_note" IS NOT NULL))
);--> statement-breakpoint
ALTER TABLE "discount_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "discount_request" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "discount_request_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bill_discount" (
	"id" serial PRIMARY KEY NOT NULL,
	"encounter_id" integer NOT NULL,
	"bill_line_id" integer NOT NULL,
	"amount" integer NOT NULL,
	"percent" integer,
	"reason" text NOT NULL,
	"note" text,
	"request_id" integer,
	"given_by" integer NOT NULL,
	"given_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bill_discount_bill_line_id_unique" UNIQUE("bill_line_id"),
	CONSTRAINT "bill_discount_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "bill_discount_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_discount_bill_line_id_bill_line_id_fk" FOREIGN KEY ("bill_line_id") REFERENCES "public"."bill_line"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_discount_request_id_discount_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."discount_request"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_discount_given_by_app_user_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "bill_discount_amount_check" CHECK ("amount" BETWEEN 1 AND 10000000),
	CONSTRAINT "bill_discount_percent_check" CHECK ("percent" IS NULL OR "percent" BETWEEN 1 AND 100),
	CONSTRAINT "bill_discount_reason_check" CHECK ("reason" IN ('Staff', 'Senior citizen', 'Hardship', 'Management approved', 'Other')),
	CONSTRAINT "bill_discount_note_check" CHECK ("note" IS NULL OR btrim("note") <> '')
);--> statement-breakpoint
ALTER TABLE "bill_discount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE "bill_discount" FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON SEQUENCE "bill_discount_id_seq" FROM anon, authenticated;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipt_encounter_idx" ON "receipt" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipt_received_at_idx" ON "receipt" ("received_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipt_cancelled_at_idx" ON "receipt" ("cancelled_at") WHERE "cancelled_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refund_encounter_idx" ON "refund" ("encounter_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refund_refunded_at_idx" ON "refund" ("refunded_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discount_request_one_open_idx" ON "discount_request" ("encounter_id") WHERE "status" IN ('pending', 'approved');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discount_request_pending_idx" ON "discount_request" ("requested_at") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bill_discount_encounter_idx" ON "bill_discount" ("encounter_id");
