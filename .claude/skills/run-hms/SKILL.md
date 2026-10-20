---
name: run-hms
description: Launch, sign in to, drive and test the RF Health HMS demo (Next.js + Supabase Postgres, deployed on Vercel) on this Windows machine. Use when asked to run, start, screenshot, demo or verify the app, run its Playwright tests, or reset its demo data.
---

# Run the RF Health HMS demo

Verified on Windows 11, Node 24.19, npm 11. Everything below is what actually
worked on this machine; follow it as written.

## 1. Install

```bash
npm install
```

- The database is Supabase Postgres (`postgres` driver, transaction pooler,
  port 6543, `pg` driver; postgres.js stalled on the pooler). `.env.local` must hold `DATABASE_URL`; it is git-ignored.
  **Never print, echo or commit it**; redact `postgres://...` in any output.
- Internet is required at runtime. Inter is still self-hosted.
- `.env.local` points at the **dev** project `rf-health-dev` (also used by
  Vercel Preview). Tests and Reset Demo run locally are safe there.
  `.env.prod.local` holds the **production** URL and is read only by the
  `:prod` scripts. Ask the user before any write to production, and run
  `npm run db:backup:prod` first. Restore: `npm run db:restore -- backups/<dir>`
  (dev only, empty database only). Supabase's statement timeout is short: long
  statements need `set local statement_timeout` inside a transaction.
- Schema: `npm run db:migrate` (SQL in `./drizzle`). Seed an empty database:
  `npm run db:seed` (refuses a non-empty one). Locally, `npm run dev` also
  migrates once per process; on Vercel migrations never run from a request.

## 2. Start the server (pick one, never both)

Both use **port 3000** and the **same `.next` folder**; stop one before starting
the other.

| Purpose | Command | Browser-pane config (`.claude/launch.json`) |
|---|---|---|
| Editing code | `npm run dev` | `hms-dev` |
| Demo / testing / screenshots | `npm run demo` (build + start), or `npm run build` then `npm start` | `hms-prod` (runs `npm start`; build first) |

- **Dev mode** compiles each route on first visit (15 to 20 s) and its memory
  grows with every route compiled. After roughly 50 routes it hits the heap
  limit, restarts, or dies with `JavaScript heap out of memory`. Restart it
  (`preview_start hms-dev`). Never use `import * as Icons from "lucide-react"`
  (it bundles the whole icon set into every route); use `src/components/nav-icons.ts`.
- **Production** serves every page in about 100 to 300 ms. It does **not** pick
  up code changes; rebuild after editing.
- An empty database is seeded on the first request only with
  `HMS_ALLOW_SEED=1`; otherwise pages show "RF Health is not set up yet" and
  `npm run db:seed` seeds it. Reset Demo needs `HMS_ALLOW_RESET=1` in
  `.env.local` (restart after adding it). Cookies are Secure by default, which
  `http://localhost` accepts. `.env.example` lists every variable.
- **Production:** https://rf-health.vercel.app. A change to environment
  variables only: Vercel Dashboard > Deployments > current Production > ⋯ >
  Redeploy (never a CLI deploy). New code deploys on `git push`; the CLI
  fallback (`npx vercel deploy --prod --scope d302`) is for new code only, run
  from a clean, linked checkout of `main`, never a worktree. Link that checkout
  once first: `npx vercel link --scope d302` and choose the existing
  `rf-health` project (answer Yes to "Link to existing project?"); never create
  a new one. Instant Rollback or promoting an older deployment brings back its
  old environment values (an old `DATABASE_URL` included). Env vars
  there: `DATABASE_URL` (sensitive) and `HMS_ENV=production` (Reset Demo and
  auto-seeding refused, cookies Secure). Server time is
  pinned to IST in `src/instrumentation.ts`. Use the `pg` driver on port 6543 (postgres.js stalled; session mode 5432 hit the 15-connection limit);
  Logs:
  `npx vercel logs https://rf-health.vercel.app --json` (redact before showing).

## 3. Sign in and drive it

- `/login` in demo mode (the default) lists ten users: click one. Password
  sign-in also works: usernames are first names (`sujatha`, `ramesh`, `mary`,
  `ravi` ...) or `admin`. No password is in the code: seeded logins get
  `HMS_SEED_PASSWORD` (or none), and a password someone else set must be
  changed at its first password sign-in (only My Account opens until then).
  One-click is unaffected. Sessions are rows in the `session` table, cookie
  `hms_session`. Security events are on `/audit?view=security`.
- Roles are enforced: a role opens only its own menu's screens (others show
  "No access to this screen") and actions outside its role are refused with a
  toast. Sign in as **Administrator** to reach everything. Demo mode is
  switched under Masters, Security; if it gets switched off and you are locked
  out, set `hospital_profile.demo_mode = true` (section 7 script or the
  Supabase SQL editor).
- Landing screens: Front Desk `/opd`, Doctor `/doctor`, Nurse `/nurse`, Billing
  `/billing`, Administrator `/dashboard`, everyone else `/` (then `/patients`).
- Switch role from the header user menu
  (`[data-app-header] button[aria-haspopup="listbox"]`, options are `role="option"`).
- Screenshot / overflow driver bundled with this skill:

  ```powershell
  node .claude/skills/run-hms/drive.cjs shots 1440x900 Administrator /dashboard /patients /opd
  node .claude/skills/run-hms/drive.cjs shots 390x844 "Front Desk" /opd
  ```

  Run it from **PowerShell** (Git Bash rewrites `/patients` into a Windows path;
  in Git Bash, `export MSYS_NO_PATHCONV=1` first). Set `HMS_URL` to drive
  another host, e.g. `HMS_URL=https://rf-health.vercel.app`.
  It prints status, `OVERFLOW` if the page scrolls sideways, and console errors.
  Look at the screenshots; a blank frame means the page did not load.

## 4. Chromium for Playwright

Nothing to set. `playwright.config.ts` finds a browser on its own: the newest
**headless shell** in `%LOCALAPPDATA%\ms-playwright` (here
`chromium_headless_shell-1234`). The full Chromium in `chromium-1234` is broken
on this machine ("side-by-side configuration is incorrect"), which is why the
headless shell is preferred. `PW_CHROMIUM_PATH` still overrides it if ever needed.

Never run `npx playwright install`; the config forbids downloading browsers.

## 5. Tests (a server must already be running; prefer production)

```powershell
npx playwright test tests/smoke.spec.ts     # 10 users on /login. Read-only, ~5 s
npx playwright test tests/layout.spec.ts    # every route x desktop + phone. Read-only, ~5 min
npx playwright test tests/demo-journey.spec.ts  # full walkthrough. WRITES data, ~20 s on prod
npx playwright test tests/auth.spec.ts      # sign-in, access, demo mode. Restores demo mode
npx playwright test tests/corrections.spec.ts  # edits, reschedule, addendum, void. WRITES data
```

- `layout.spec.ts` fails on: HTTP errors, horizontal page overflow, console or
  page errors, and any em dash in user-visible text. It finds record IDs by
  following links, so it survives demo resets.
- `demo-journey.spec.ts` adds a patient, admission and bill. **Reset the demo
  afterwards** (next section).
- Specs that sign in with a password (`auth`, `credentials`, `submit-button`,
  `security-audit`) set the test logins' password through the screens to
  `HMS_TEST_PASSWORD` (or a random one per run): run them on a disposable copy
  or the dev database, never production. They refuse a server that is not on
  this computer unless `HMS_TEST_ALLOW_PASSWORD_WRITES=1`.
- `HMS_URL`, `HMS_TEST_PASSWORD` and `HMS_TEST_ALLOW_PASSWORD_WRITES` come from
  the shell that runs Playwright (`$env:HMS_URL = 'http://localhost:3100'`),
  never from `.env.local`. Name the server `localhost`, not `127.0.0.1`: cookies
  are Secure, and Playwright's API requests drop Secure cookies on any other
  http address.
- The PowerShell tool shows a `NativeCommandError` for Node's `NO_COLOR` warning;
  it is noise, not a failure. Read the pass/fail summary line.

## 6. Reset the demo data

- UI: sign in as Administrator, header **Reset Demo**, then **Yes, reset**. A
  toast confirms. This is the normal way. The button exists only when the
  server has `HMS_ALLOW_RESET=1` (never with `HMS_ENV=production` or on the
  live site); seeded logins get `HMS_SEED_PASSWORD` if it is set.
- It truncates every table in the database the server uses (dev locally, production on the live site) and reseeds
  (about 25 s). Confirm with the user before running it.
- After seed data changes (anything in `src/lib/seed/`), a reset is required for
  the database to reflect them.

## 7. Inspect the database

Use a script file in the repo root (not `node -e`: the shell mangles quotes),
run with `node --env-file=.env.local check.tmp.mjs`, and delete it afterwards:

```js
import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
console.log((await c.query("select status, count(*)::int n from encounter group by status")).rows);
await c.end();
```

Read-only queries only, unless the user approved a change. Timestamps are
`timestamptz`. Stuck requests: check `pg_stat_activity` for long `active` rows.
