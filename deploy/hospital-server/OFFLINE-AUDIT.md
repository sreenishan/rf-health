# Offline audit: what needs the internet, and what was done

Audit of the code on `claude/ops-modules` (Next 16.4.6, pg 8.23.0,
pg-connection-string 2.14.0, drizzle-orm 0.45) for anything that needs the
internet, Vercel or Supabase **at runtime**, for running on a hospital server
with no internet (README.md in this folder).

**Result: no application code change is needed.** Every item is handled by
configuration in `docker-compose.yml` / `windows/install.ps1` or is not
applicable. The app on Vercel is untouched.

Status key: **configured** (handled by the hospital-server settings, no code
change), **documented** (an action for the IT person/owner), **OK** (nothing
needed).

| # | Item | Where | Offline effect | Status / fix |
|---|---|---|---|---|
| 1 | Database connection always asks for TLS (`ssl: { rejectUnauthorized: false }`, or verified with `DATABASE_CA_CERT`) | `src/lib/db/index.ts` `tls()` | The stock postgres image and PostgreSQL for Windows have no certificate: the driver fails with "The server does not support SSL connections". | **Configured.** `DATABASE_URL` ends in `?sslmode=disable`. pg-connection-string turns that into `ssl: false`, and pg merges the parsed URL **over** the Pool options (`Object.assign({}, config, parse(connectionString))` in `pg/lib/connection-parameters.js`), so it wins over `tls()`. The database is on the private Docker network or localhost only. (Alternative if wanted: give PostgreSQL a certificate, drop `sslmode=disable`, set `DATABASE_CA_CERT`.) |
| 2 | Supabase transaction pooler assumptions (port 6543, `pg` instead of postgres.js, no `prepare: false`) | `src/lib/db/index.ts` (comments), `scripts/database-target.mjs`, `scripts/test-data-check.mjs` (comments) | None: port comes from the URL; pool is 10 connections off Vercel; no prepared-statement switch exists. | **OK.** Local URL uses port 5432 directly. `checkDatabaseTarget()` prints "project ref (none), port 5432" for a local URL: cosmetic. |
| 3 | Supabase-specific SQL: RLS enabled on every table with no policies; comments about `anon`/`authenticated` | `drizzle/0001_rls_and_indexes.sql` and later migrations | Plain PostgreSQL 16 accepts it. RLS without policies hides every row from any role that is **not the table owner** (no `FORCE ROW LEVEL SECURITY` is used, so the owner is exempt). | **Configured / documented.** The app, migrations, restore and backups all use the **same login, which owns the database** (`POSTGRES_USER` in Docker; `CREATE DATABASE ... OWNER rfhealth` in install.ps1). No extensions, `auth` schema, grants or Supabase roles are needed. |
| 4 | Sign-in cookies are `Secure` (and always with `HMS_ENV=production`) | `src/lib/deployment.ts` `secureCookies()` | Over `http://<LAN IP>` browsers drop the cookie: nobody can sign in. | **Configured.** Caddy serves HTTPS on the LAN with `tls internal` + `local_certs` (own CA, never contacts an ACME server). Devices trust its root once (README section 5). `HMS_INSECURE_COOKIES` is ignored on production and is not used. |
| 5 | Vercel Cron `GET /api/cron/reset-demo` nightly | `vercel.json` `crons`, `src/app/api/cron/reset-demo/route.ts` | Not run off Vercel (nothing calls it). | **OK / documented.** It is the public demo's reset and must not run on real data: `HMS_PUBLIC_DEMO`, `HMS_ALLOW_RESET`, `CRON_SECRET` stay unset (route answers 401 without the secret, and reset is refused on production). Scheduled work runs in the `jobs` container / "Jobs" task (`npm run jobs`, guarded until `scripts/jobs.ts` exists). |
| 6 | Vercel environment branches: `VERCEL` (pool size 5, no request-time migrations), `VERCEL_ENV=production` (production marker) | `src/lib/db/index.ts`, `src/lib/db/bootstrap.ts`, `src/lib/deployment.ts` | Unset off Vercel: pool 10, and request-time migrations would be allowed **unless** production-marked. | **Configured.** `HMS_ENV=production` is set, which replaces `VERCEL_ENV` as the production marker: no Reset Demo, no auto-seed, no seed password, Secure cookies, and no migrations from a request (schema changes only through `scripts/db.ts migrate`, after a backup). `vercel.json` (`regions`, `maxDuration`, `installCommand`) is ignored by `next start`. No `@vercel/*` packages are used. |
| 7 | Time zone pinned in `instrumentation.ts` because Vercel runs on UTC | `src/instrumentation.ts` | The web app is fine. Scripts (`scripts/*.ts`, jobs, backups) do not run instrumentation, so they use the machine's zone. | **Configured.** `TZ=Asia/Kolkata` on every container (and `PGTZ` on the database); install guide sets the Windows time zone to India. |
| 8 | Fonts | `src/app/layout.tsx` imports `@fontsource-variable/inter` | None: the font files are bundled into `.next/static` at build time. No `next/font/google`, no Google Fonts or CDN `<link>`. | **OK.** |
| 9 | Image optimisation (`next/image`, sharp) | none used; `src/proxy.ts` only excludes `/_next/image` | None: pages use plain `<img>` with files in `public/`. | **OK.** |
| 10 | External link "www.rapdfly.com" in the login page footer | `src/app/login/_picker/brand-visual.tsx` | A plain link: it simply does not open while offline. Nothing loads from it. | **OK** (cosmetic). |
| 11 | Next.js anonymous telemetry during `next build` / `next start` | Next.js | Fails silently offline; no functional effect. | **Configured.** `NEXT_TELEMETRY_DISABLED=1` in the image, compose and `.env.local`. |
| 12 | Browser-side requests | `src/components/command-palette.tsx`, `header-menus.tsx`, `patient-quick-view.tsx` | Same-origin `/api/*` only. | **OK.** |
| 13 | Supabase CA certificate (`DATABASE_CA_CERT`) | `src/lib/db/index.ts` | Not needed for a local database. | **OK** (leave unset; see #1 for the TLS alternative). |
| 14 | Internet needed at **install/update** time: `npm ci` (registry), Docker base images, git | Dockerfile, install.ps1 | Cannot build or update while offline. | **Documented.** Build/update when online; for an air-gapped server build elsewhere and `docker save` / `docker load` (README section 2). Running needs nothing from outside. |
| 15 | Project npm scripts name env files (`--env-file=.env.local`, `.env.prod.local`) | `package.json` | In the container there is no real env file. | **Configured.** The image contains an empty `.env.local` (values come from compose; Node never overrides them), so `npm run db:migrate` / `npm run jobs` start. The guide calls `npx tsx --conditions=react-server scripts/db.ts migrate` directly. The `:prod` scripts are not used on the hospital server. On Windows install.ps1 writes a real `.env.local`. |
| 16 | `AADHAAR_ENCRYPTION_KEY` | `src/lib/aadhaar-crypto.ts` | Not internet-related, but a restored cloud database's Aadhaar numbers only open with the cloud's key. (Not listed in the root `.env.example` on this branch.) | **Documented** (README sections 4 and 11). |
| 17 | Playwright (`@playwright/test` devDependency) | `package.json` | `npm ci` does not download browsers; tests are not run on the server. | **OK.** |
| 18 | Line endings of container scripts on a Windows checkout (`core.autocrlf=true`) | `deploy/hospital-server/*.sh`, `Caddyfile` | CRLF would break bash/sh inside Linux containers. | **Configured.** `deploy/hospital-server/.gitattributes` forces LF for them. |

## Not provided (by design)

- **Two-way sync** between the hospital server and the cloud. The hospital
  server is the single system of record; the cloud only receives encrypted
  backup files (optional `offsite` service).
- An "empty hospital" first-run setup: `scripts/db.ts seed` loads the demo
  data set. Moving the cloud data (`scripts/backup.ts restore`) is the
  intended path for a live hospital.
