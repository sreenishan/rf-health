-- Rollback for drizzle/0033_operations_modules.sql. RUN BY HAND ONLY (psql or
-- the Supabase SQL editor), after a backup, and only together with a deploy of
-- code that predates 0033: Maintenance, Report a Fault, Department Requests,
-- Roles & Permissions, the Departments screen's heads and Reset Demo
-- (WIPE_ORDER) read or write these tables and columns, so code from 0033 on
-- fails against a database without them. The migrator never runs this file
-- (it reads only the migrations listed in drizzle/meta/_journal.json).
--
-- DATA LOSS:
--   * maintenance_plan, maintenance_ticket, maintenance_event: every
--     maintenance plan, breakdown and planned job, with its history and cost.
--   * department_request, department_request_step: every department request
--     and its approval steps.
--   * department.head_staff_id, deputy_staff_id: who heads each department.
--   * module_access_grant rows for 'maintenance' or 'department_requests' are
--     DELETED first (the narrowed CHECK would refuse them).
--   No other table, column or row is touched. Assets keep the condition the
--   maintenance screens last gave them.
-- Take `npm run db:backup` (or db:backup:prod) first.
--
-- The history row (drizzle.__drizzle_migrations, created_at = 0033's "when"
-- in drizzle/meta/_journal.json):
--   * If 0033 is the newest applied migration, delete that row:
--       DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <that "when">;
--     `npm run db:migrate` then applies 0033 again with a later deploy.
--   * If any later migration is applied, deleting the row does NOT bring 0033
--     back: roll back the later migrations first.
DROP TABLE IF EXISTS "maintenance_event";
DROP TABLE IF EXISTS "maintenance_ticket";
DROP TABLE IF EXISTS "maintenance_plan";
DROP TABLE IF EXISTS "department_request_step";
DROP TABLE IF EXISTS "department_request";
ALTER TABLE "department" DROP CONSTRAINT IF EXISTS "department_head_deputy_check";
ALTER TABLE "department" DROP COLUMN IF EXISTS "head_staff_id";
ALTER TABLE "department" DROP COLUMN IF EXISTS "deputy_staff_id";
DELETE FROM "module_access_grant" WHERE "module" IN ('maintenance', 'department_requests');
ALTER TABLE "module_access_grant" DROP CONSTRAINT "module_access_grant_module_check";
ALTER TABLE "module_access_grant" ADD CONSTRAINT "module_access_grant_module_check" CHECK ("module" IN ('assets', 'inventory_overview', 'payroll', 'leave', 'requests'));
