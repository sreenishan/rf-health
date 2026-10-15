-- Rollback for drizzle/0011_security_events_and_password_change.sql. RUN BY
-- HAND ONLY (psql or the Supabase SQL editor), after a backup, and only
-- together with a deploy of code that predates 0011: sign-in, every page guard,
-- Masters (users, security and every master save), My Account, Reset Demo and
-- the Audit Log read or write these, so code from 0011 on fails against a
-- database without them. The migrator never runs this file (it reads only the
-- migrations listed in drizzle/meta/_journal.json).
--
-- DATA LOSS: every security event recorded since 0011 was applied (sign-ins,
-- refused sign-ins, sign-outs, login and role changes, password resets and
-- changes, demo-mode changes, Reset Demo, masters changes), which logins still
-- had to change a password set for them (they could then keep using it), and
-- how each open session started. The logins, passwords and sessions themselves
-- stay. Take `npm run db:backup` (or db:backup:prod) first: it includes
-- security_event.
--
-- It drops only what 0011 added: the security_event table (its indexes,
-- sequence and foreign keys go with it) and two columns. No other column, table
-- or row is touched.
--
-- After running it, remove 0011's history row so the migrator would apply it
-- again: DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <0011's
-- "when" in drizzle/meta/_journal.json>;
DROP TABLE IF EXISTS "security_event";
ALTER TABLE "session" DROP COLUMN IF EXISTS "method";
ALTER TABLE "app_user" DROP COLUMN IF EXISTS "must_change_password";
