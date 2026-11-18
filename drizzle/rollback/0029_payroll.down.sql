-- Rollback for drizzle/0029_payroll.sql. RUN BY HAND ONLY (psql or the
-- Supabase SQL editor), after a backup, and only together with a deploy of
-- code that predates 0029: the payroll screens (/payroll, the register CSV
-- and /print/payslip), their actions (src/app/actions/payroll.ts), the
-- schema and Reset Demo (WIPE_ORDER) read or write these tables, so code
-- from 0029 on fails against a database without them. The migrator never
-- runs this file (it reads only the migrations listed in
-- drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * payroll_adjustment: every arrears, bonus and extra deduction with its
--     amount and reason.
--   * payroll_line: every staff member's line of every month (days payable,
--     the structure's figures as paid, net pay).
--   * payroll_month: every generated month of the salary register, draft and
--     finalised, with who generated and finalised it.
--   * salary_structure: every staff member's salary structures and their
--     history.
--   The audit_log rows (entities 'salary_structure', 'payroll_month' and
--   'payroll_line', with the amounts recorded) stay. Staff records,
--   departments, leave and logins are untouched.
-- Take `npm run db:backup` (or db:backup:prod) first.
--
-- It drops the four tables (with their CHECKs, indexes, keys and
-- sequences), children first. No other table, column or row is touched.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0029's "when"
-- in drizzle/meta/_journal.json):
--   * If 0029 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0029 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0029
--     back: the migrator applies only migrations newer than the newest history
--     row. Roll back the later migrations first.
DROP TABLE IF EXISTS "payroll_adjustment";
DROP TABLE IF EXISTS "payroll_line";
DROP TABLE IF EXISTS "payroll_month";
DROP TABLE IF EXISTS "salary_structure";
