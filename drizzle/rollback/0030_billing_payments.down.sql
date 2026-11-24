-- Rollback for drizzle/0030_billing_payments.sql. RUN BY HAND ONLY (psql or
-- the Supabase SQL editor), after a backup, and only together with a deploy
-- of code that predates 0030: the billing screens (the Payments panel,
-- /billing/payments, /billing/collections, /billing/discounts, the receipt,
-- refund voucher and collections prints, the bill's Paid and Balance lines,
-- Bills & Payments), their actions (src/app/actions/payments.ts), the schema
-- and Reset Demo (WIPE_ORDER) read or write these tables, so code from 0030
-- on fails against a database without them. The migrator never runs this
-- file (it reads only the migrations listed in drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * receipt: every deposit and payment received, with its number, mode,
--     reference, who received it and any cancellation and its reason.
--   * refund: every refund paid, with its voucher number, mode, reference,
--     amount and reason.
--   * bill_discount: why, by whom and on whose approval each discount was
--     given. The discount lines themselves (bill_line rows in category
--     Discount) are NOT removed by this file: they stay on their bills, so
--     every bill total stays as it was. Remove them only by a decision
--     taken separately, after this rollback.
--   * discount_request: every discount awaiting, given or refused approval.
--   * document_counter: the receipt and refund numbering. A later
--     re-apply of 0030 starts both series again at 000001 for the year.
--   The audit_log rows (entity 'bill', actions received, cancelled,
--   requested, approved, rejected, withdrawn, applied and issued, with the
--   amounts recorded) stay. admission.advance_amount is untouched.
-- Take `npm run db:backup` (or db:backup:prod) first.
--
-- It drops the five tables (with their CHECKs, indexes, keys and
-- sequences), children first. No other table, column or row is touched.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0030's "when"
-- in drizzle/meta/_journal.json):
--   * If 0030 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0030 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0030
--     back: the migrator applies only migrations newer than the newest history
--     row. Roll back the later migrations first.
DROP TABLE IF EXISTS "bill_discount";
DROP TABLE IF EXISTS "discount_request";
DROP TABLE IF EXISTS "refund";
DROP TABLE IF EXISTS "receipt";
DROP TABLE IF EXISTS "document_counter";
