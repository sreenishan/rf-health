# RF Hospital — HMS Demo

A functional demonstration of a Hospital Management System, built to be shown to
hospital management. It persists data, clicks through a complete patient journey
without dead ends, and prints documents on the hospital's letterhead.

This is **not production software.** It is a sales demo and will be rebuilt.

## Running it

```bash
npm install
# put DATABASE_URL in .env.local first (see Database below); .env.example
# lists every variable, and Environment safeguards below says which you need
npm run dev          # development, http://localhost:3000
```

Live deployment: https://rf-health.vercel.app
Source: https://github.com/sreenishan/rf-health (private)

**For a live presentation, use the production build instead:**

```bash
npm run demo         # builds once (about a minute), then serves http://localhost:3000
```

In `dev` mode every screen compiles on its first visit (15 to 20 seconds each)
and the server's memory grows with every route it compiles. The production build
serves every screen in well under half a second. Stop any running `npm run dev`
first: both use port 3000 and the `.next` folder. After a build,
`npm start` restarts the server without rebuilding.

`dev`, `start` and `demo` listen on this computer only (127.0.0.1). To open the
app from another device on the same network (a tablet or phone in the room),
use `npm run dev:lan`, `npm run start:lan` or `npm run demo:lan` instead. Those
listen on every network interface, so use them only on a network you trust.

## Database

The database is **Supabase Postgres** (project `rf-health`, Mumbai), accessed
through Drizzle, the `pg` driver and the Supabase transaction pooler (port 6543). The app now **needs an
internet connection** at runtime; it no longer runs offline.

To run it on a server inside the hospital that keeps working without the
internet (local PostgreSQL, HTTPS on the LAN, nightly backups), see
[deploy/hospital-server/README.md](deploy/hospital-server/README.md).

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | `.env.local` locally; Vercel Production (sensitive) | Supabase transaction-pooler connection string (port 6543). Server only. |
| `HMS_ENV` | Vercel Production, value `production` | Real data here: Reset Demo (except with `HMS_PUBLIC_DEMO=1` and `HMS_ALLOW_RESET=1`, see Public demo), auto-seeding and `HMS_SEED_PASSWORD` refused, cookies Secure, no migrations from a request. See Environment safeguards. |
| `HMS_ALLOW_RESET` | `.env.local` on a demo laptop, value `1`; the public demo, with `HMS_PUBLIC_DEMO` | Offers Reset Demo. Off by default everywhere. |
| `HMS_PUBLIC_DEMO` | the public demo's Vercel deployment only, value `1` | The public demo: the nightly reset (with `HMS_ALLOW_RESET=1`, also on production), the banner, and the locked settings. See Public demo. |
| `CRON_SECRET` | the public demo's Vercel project, a long random value (sensitive) | The bearer the nightly reset requires. Vercel Cron sends it by itself. Unset: the reset route answers 401. |
| `HMS_ALLOW_SEED` | `.env.local`, value `1`, only to auto-seed an empty database | Seeds an empty database on the first request. Off by default. |
| `HMS_INSECURE_COOKIES` | only for plain http on another address, value `1` | Cookies without `Secure`. Not needed on `http://localhost`. |
| `HMS_SEED_PASSWORD` | the environment of whoever seeds or resets | Starting password for seeded logins, changed at first sign-in. Unset: no password. Refused with `HMS_ENV=production`. |

`.env.example` lists them all with comments. `HMS_SECURE_COOKIES` is no longer
needed: cookies are Secure by default. Never commit `.env.local`; it is
git-ignored. Get the connection string from the Supabase dashboard (Connect,
Transaction pooler).

```bash
npm run db:migrate   # applies the SQL in ./drizzle (schema, RLS, indexes)
npm run db:seed      # seeds demo data; refuses to run on a non-empty database
```

In local development, migrations also apply automatically on the first
request. An empty database is seeded on the first request only with
`HMS_ALLOW_SEED=1`; otherwise it shows a "not set up" page and `npm run db:seed`
sets it up. On Vercel, migrations never run from a request: run
`npm run db:migrate` deliberately.

Migrations apply in journal order, and drizzle skips a migration whose journal
`when` is older than the newest one already applied: apply `0014_transfers`
(GAP-005) before `0015_result_corrections`, and that before
`0016_form_submission` (GAP-057), or all in the same `db:migrate` run. Code
from 0016 on needs its table: deploy it only after `0016` is applied.

Row Level Security is on for every table with no policies, and the public
`anon`/`authenticated` roles have no grants, so the Supabase REST API exposes
nothing. Only the server, through `DATABASE_URL`, reads the data.

**Two databases.** Local development, tests and Vercel preview deployments
use `rf-health-dev`. The live site alone uses `rf-health`.

| File (git-ignored) | Database | Loaded by |
|---|---|---|
| `.env.local` | dev | `npm run dev`, `npm start`, tests, `db:*` scripts |
| `.env.prod.local` | **production** | only the `:prod` scripts below; Next.js never loads it |

```bash
npm run db:migrate:prod   # apply migrations to production (back it up first)
```

### Backups

```bash
npm run db:backup:prod                 # production rows -> backups/prod-<time>/
npm run db:backup                      # dev rows -> backups/dev-<time>/
npm run db:restore -- backups/<folder> # into the dev database
```

A backup is one JSON file per table plus a manifest, kept in `./backups`
(git-ignored; copy it somewhere safe). The schema itself lives in `./drizzle`.
Restore only runs into an empty, freshly migrated database and refuses
otherwise, so it can never overwrite data. (The one exception is the default
specialties migration 0009 inserts: restore replaces them with the backup's.)
Take a production backup before every production migration. Reset Demo is
refused on the live site (and on any deployment with `HMS_ENV=production`).

### Test data

`scripts/test-data.ts` adds one fixed batch of realistic, fictional records on
top of whatever the database already holds, for testing and demos. It is an
add-only batch: it never deletes or updates existing rows.

Reset Demo and the nightly reset load the same batch after the demo seed, in
the reset's own transaction (the generator is `loadTestData` in
`src/lib/seed/test-data.ts`; the script is its command-line wrapper). On a
database reset since then the batch is already there, and the script refuses
to add it twice. The demo seed's own patients also carry registration and
General Consents, report delivery consents, structured allergies and
medication history (`src/lib/seed/patient-details.ts`), and their mobiles
(90000…) tell them apart from visitors in `scripts/visitor-patients.ts`.

```bash
npm run db:backup && npm run db:testdata            # dev
npm run db:backup:prod && npm run db:testdata:prod  # production
npm run db:testdata:check                           # read-only check (…:prod for production)
```

**What it adds**

- 4 consultants, one per specialty. Registration numbers are `SMC/7xxxx`.
- 40 patients, each with a registration consent. Phone numbers are `70000xxxxx`.
- Today's OPD queue of 12 visits: waiting, vitals done, in consultation and consulted.
- 24 consulted visits over the last 14 days. They carry vitals and a signed note in the specialty's template. They also carry prescriptions, lab tests (sample, results flagged by the app's own reference ranges, validation), imaging studies (performed and reported), and follow-ups.
- 43 appointments: upcoming, seen, no-show and cancelled.

**How it writes the data.** It writes rows exactly as the app's actions do, and creates no logins, specialties, services, bills or audit rows.

**Safety rules**

- Everything happens in one transaction: all or nothing.
- It refuses to run twice; the batch marker is the phone and registration-number ranges above.
- It refuses a connection that is not the named database.
- It writes the inserted ids to `backups/testdata-<schema>-<time>.json`.

**Things to know**

- The 27 consulted visits appear on the billing worklist, as unbilled visits always do.
- Notes for consultants without a login read "Signer not recorded".
- Today's queue is only "today" on the day it is added.
- Reset Demo removes the batch along with everything else.
- To remove only the batch, delete its ids from the manifest, children first, in `WIPE_ORDER` order.

## Deploying

Vercel project `rf-health (Vercel account sreenivasanshanmugham@gmail.com, team d302)`, region `bom1`.

```bash
git push                  # deploys automatically (Vercel is connected to GitHub)
npx vercel deploy --prod --scope d302   # manual fallback for new code (see below)
```

The CLI fallback uploads the folder it runs in, exactly as it is: run it only
from a clean checkout of `main`, never from a worktree, which may be on
another branch. Link that checkout once first: `npx vercel link --scope d302`
and choose the existing `rf-health` project (answer Yes to "Link to existing
project?"); never create a new one.

**A change to environment variables only** (a rotated `DATABASE_URL`,
`HMS_ENV`, any flag) needs no new code and no CLI deploy. Vercel applies
changed variables only to new deployments, so after saving them open the
Vercel Dashboard, **Deployments**, the current **Production** deployment,
the ⋯ menu, **Redeploy**: the same commit is deployed again with the new
values.

**Instant Rollback** (or promoting an older deployment) brings back that
deployment's environment values as well, an old `DATABASE_URL` included.
After rotating a credential, do not roll back to a deployment made before the
rotation; fix forward and redeploy instead.

Server times are pinned to India Standard Time in `src/instrumentation.ts`,
because Vercel runs on UTC.

## Environment safeguards

Every dangerous convenience is off unless a deployment switches it on
explicitly, and a deployment marked `HMS_ENV=production` (or Vercel's
production deployment) refuses them even then:

- **Reset Demo** (empties every table, the audit trail included, and re-seeds)
  is offered only with `HMS_ALLOW_RESET=1`. The action itself refuses without it,
  whatever the browser sends. On a production-marked deployment it is refused
  even then, except with `HMS_PUBLIC_DEMO=1` and `HMS_ALLOW_RESET=1` together
  (the public demo's nightly reset; see Public demo). A reset runs in one
  transaction under an advisory lock: it completes or changes nothing, and
  only one runs at a time.
- **Auto-seeding**: an empty database is seeded on the first request only with
  `HMS_ALLOW_SEED=1`. Otherwise every page shows "RF Health is not set up yet"
  and nothing is created.
- **Cookies** are `Secure` (HTTPS only) by default. Chrome, Edge and Firefox
  accept them on `http://localhost`, so local sign-in works unchanged (Safari
  may not: use Chrome, or set `HMS_INSECURE_COOKIES=1` locally).
  `HMS_INSECURE_COOKIES=1` opts out for plain http on another address (a LAN
  demo); it is ignored on Vercel and in production.
- **Demo mode** fails closed when the hospital profile row is missing, and
  Masters, Security will not switch it off while no active administrator login
  has a password (nobody could sign in afterwards).
- **Schema migrations** are applied from a request only in local development:
  never on Vercel, never with `HMS_ENV=production` (run `npm run db:backup:prod`,
  then `npm run db:migrate:prod`), never with `HMS_SKIP_MIGRATE=1`.
- **Seed password**: `HMS_SEED_PASSWORD` is refused with `HMS_ENV=production`,
  so a production database is seeded without passwords and the administrator
  sets each one.
- `dev`, `start` and `demo` listen on 127.0.0.1 unless a `:lan` script is used.

## Public demo

The live site doubles as the public demo (owner decision, 14 Nov 2026: reset
it nightly; the administrator's card on the login page stays, but
administrator changes are blocked there). `HMS_PUBLIC_DEMO=1` turns it on:

- **Nightly reset.** `vercel.json` schedules `GET /api/cron/reset-demo` at
  `30 20 * * *` (20:30 UTC, 02:00 IST). The route runs the same reset as the
  Reset Demo button (every table emptied, the seed run again, relative to
  now) and records it in the Audit Log as "Demo data reset" by the nightly
  schedule. It answers 401 unless the request carries
  `Authorization: Bearer <CRON_SECRET>` (and always while `CRON_SECRET` is
  unset or empty), and 403 unless reset is allowed: `HMS_ALLOW_RESET=1`, and
  on a production-marked deployment `HMS_PUBLIC_DEMO=1` as well. Vercel sends
  the project's `CRON_SECRET` as that bearer by itself; nothing else is
  needed. Vercel runs crons only on the Production deployment, so set
  `CRON_SECRET`, `HMS_PUBLIC_DEMO` and `HMS_ALLOW_RESET` with Production scope
  only (never Preview or Development). On the Hobby plan Vercel runs a daily cron at some point within
  the hour it is set for, so the reset may happen any time between 02:00
  and 02:59 IST. A reset seeds without passwords on production
  (`HMS_SEED_PASSWORD` is refused there and must stay unset): the one-click
  cards are how visitors sign in.
- **Locked settings.** The server refuses a change to a login (Users &
  Roles), a password change (My Account), the sign-in mode (Masters,
  Security), the hospital profile and clearing a sign-in lock, each with
  "Not saved. This is a public demo: user, password, sign-in and hospital
  settings cannot be changed here." and a "Refused on the public demo"
  security event (like every refusal, recorded once per login and action a
  minute: repeats within that minute are refused but not written again);
  those forms are shown disabled. The Reset Demo button is
  not offered (the schedule resets). Everything else, the other masters and
  all clinical and billing work, is as on any deployment.
- **Banner.** "Demo environment. Data resets nightly." on every signed-in
  screen and on the login page.
- **Visitor records.** `npx tsx --env-file=.env.prod.local scripts/visitor-patients.ts`
  lists, read-only, how many patients the seed did not create, with their
  record ids and creation times only.

Off the public demo (the flag unset), nothing above changes anything.

The Audit Log shows every request's address masked (`203.0.113.x`, or an
IPv6 address's first three groups then `::x`) and its browser in a few words
("Chrome on Windows"), on every deployment; the row keeps both as reported.

**Local development** (`.env.local`, next to `DATABASE_URL`): nothing is needed
to run the app on the dev database. For presentations that use Reset Demo, add:

```bash
HMS_ALLOW_RESET=1
HMS_SEED_PASSWORD=<a password of your own: 10+ characters, letters and numbers>
```

Add `HMS_ALLOW_SEED=1` only to have an empty database seeded by the first
request, and `HMS_INSECURE_COOKIES=1` only when another device opens the app
over plain http (`npm run dev:lan`). Restart the server after editing.

**Tests on the disposable copy** (`.harness/test-schema.mjs`): the server gets
the environment of the shell plus `.env.local`, and `HMS_SKIP_MIGRATE=1`. Create
the copy with the new migration (`create 0011_security_events_and_password_change`).
For the environment checks, start it without `HMS_ALLOW_RESET` and
`HMS_INSECURE_COOKIES` (a shell value overrides `.env.local`, for example
`$env:HMS_ALLOW_RESET='0'` in PowerShell before `serve`); the specs read the
server's Security page and skip, not fail, if they are on.

The test run's own variables (`HMS_URL`, `HMS_TEST_PASSWORD`,
`HMS_TEST_ALLOW_PASSWORD_WRITES`) are read by Playwright from the shell that
runs it, never from `.env.local`:

```powershell
$env:HMS_URL = 'http://localhost:3100'          # localhost, not 127.0.0.1
$env:HMS_TEST_PASSWORD = '<a password of your own>'   # optional
npx playwright test -c .harness/playwright.disposable.config.ts tests/credentials.spec.ts
```

- `HMS_URL` must name the server as `http://localhost:<port>`, not
  `http://127.0.0.1:<port>`: cookies are Secure, and Playwright's API requests
  (`page.request`) leave Secure cookies out on any http address but
  `localhost`, so they would run signed out.
- `HMS_TEST_PASSWORD` (otherwise a random password per run) is set on the test
  logins through the screens, the administrator's included before a spec
  switches demo mode off. Those passwords stay changed: run the password specs
  only on a disposable copy or the dev database. They refuse a server that is
  not on this computer unless `HMS_TEST_ALLOW_PASSWORD_WRITES=1` says it is
  disposable.

**Vercel** (Project settings, Environment Variables):

- Production: add `HMS_ENV` = `production`. Do not set `HMS_ALLOW_RESET`,
  `HMS_ALLOW_SEED`, `HMS_INSECURE_COOKIES` or `HMS_SEED_PASSWORD`.
  `HMS_SECURE_COOKIES` can be removed.
- Preview (dev database): add `HMS_ALLOW_RESET` = `1` only if previews should
  offer Reset Demo. Without `HMS_SEED_PASSWORD` there as well, a reset leaves
  every login without a password (one-click only until the administrator sets
  them).
- Apply `npm run db:migrate:prod` (after `npm run db:backup:prod`) before
  deploying code that needs a new migration, then redeploy.

## Before the demo

1. **Hospital logo** is `public/logo.png` (square PNG). It appears on screen
   and on every printed document. It currently holds the red RF square; to
   change hospitals, replace that one file. Platform branding lives separately
   in `public/brand/` (`rf-health-mark.png` for RF HEALTH, `rapdfly-logo.png`
   beside "Powered by RAPDFLY"); the browser tab icon is `src/app/icon.png`.
2. Hospital name, address, phone, registration number and GSTIN live in
   `src/lib/constants.ts` (`HOSPITAL`) and are seeded into `hospital_profile`.
   Edit them, then run **Reset Demo** to re-seed.
3. Log in as **Hospital Administrator** (it opens on the **Dashboard**, a
   live overview of today) to get the **Reset Demo** button in the
   header (only with `HMS_ALLOW_RESET=1` in `.env.local`). It wipes and
   re-seeds in one click — run it between stakeholder walkthroughs so the
   demo never degrades.

## Signing in

Every login has a username, and a password once one is set. The demo starts in
**demo mode**, which also offers one-click profiles on the login page and a
role switcher in the header, for presentations. The administrator switches demo
mode off under **Masters, Security**; after that everyone signs in with a
username and password, and each role can only open its own screens. Set the
passwords (Masters, Users & Roles) before switching demo mode off: Masters,
Security refuses to switch it off while no active administrator login has a
password, and names the logins to set first.

- Usernames are the first name in lower case (`sujatha`, `ramesh`, `mary`,
  `ravi` ...), and `admin` for the administrator. See **Masters, Users & Roles**.
- No password is written in the code. Seeded logins get the password in
  `HMS_SEED_PASSWORD` from the environment of whoever seeds (or resets), or
  none when it is unset; a login without a password signs in by one-click
  (demo mode) until the administrator sets one in Masters.
- A password someone else chose (seeded, or set by the administrator when
  creating a login or resetting it) must be changed at the next password
  sign-in: until then only **My Account** opens. One-click sign-in is not
  affected. Masters, Security counts the logins still to change.
- Passwords: at least 10 characters with letters and numbers; common
  passwords, the username and the person's name are refused, and a new
  password must differ from the current one.
- Logins created before this rule may still use the old shared demo password.
  The owner checks, read-only, how many still do (prints usernames, never a
  hash): `npm run db:check-passwords:prod` (or `db:check-passwords` for dev),
  with the old password in `HMS_CHECK_PASSWORD` for that one command, or typed
  at the hidden prompt. The prompt is offered only in a terminal (PowerShell,
  Windows Terminal); where input is not one (Git Bash's window, a CI job, input
  redirected or closed) it asks for `HMS_CHECK_PASSWORD` instead. It first
  prints which database it reads (project reference and port). Reset each
  login listed in Masters, Users & Roles. Exit codes:
  - `0`: no login matches, and only together with the line "Logins that
    still sign in with this password: 0.";
  - `1`: at least one login matches (each is listed);
  - `2`: no password given (none typed, the input closed, or no terminal to
    ask at): nothing checked;
  - `3`: the connection or the query failed: nothing checked;
  - `4`: it could not start (its modules, no `DATABASE_URL`, or a
    `DATABASE_URL` in the shell that would win over `.env.prod.local`):
    nothing checked.
- Locked out with demo mode off? In the Supabase SQL editor run
  `update hospital_profile set demo_mode = true;` and reload the login page.

## The walkthrough

In demo mode, log in by clicking a user and switch roles from the header menu
at any point.

| # | Role | Action |
|---|---|---|
| 1 | Front Desk | Register a patient — UHID auto-generates as `RFH/<year>/00XXX` (the registration year, India time) |
| 2 | Front Desk | Book an OPD visit against a department and consultant |
| 3 | Nurse | Record vitals from the OPD queue → *Vitals Done* |
| 4 | Doctor | Open the consultation, fill the specialty note, raise two lab orders and a prescription, advise admission, sign. **Print the prescription.** |
| 5 | Front Desk | Admit from the pending request — pick a bed on the visual bed board, capture attendant details and a ₹20,000 advance |
| 6 | — | Bed board: the bed is now occupied, showing patient, consultant and day of stay |
| 7 | Nurse | Add a nursing note and a vitals entry on the ward |
| 8 | Doctor | Add a round note, raise one more lab, then discharge. **Print the discharge summary.** |
| 9 | Billing | Post the unbilled items, add two pharmacy lines |
| 10 | Billing | Final bill — payer split, room-rent differential, advance adjusted. **Print the bill.** |

Two choices inside that flow decide whether the closing bill lands as designed:

- **Step 2 — Billed to.** Pick **Arogya TPA Services**. Cash is the default and covers
  nothing; only a TPA gives the bill a payer share and a room-rent differential.
- **Step 5 — Admitted On.** Take a **Private** bed, then back-date **Admitted
  On** by two days, leaving the time as it is. Room rent charges every 24-hour
  period begun, so the stay prices **three bed-days** (the bed board reads Day 3)
  instead of one, and the bill closes near **₹4,200 payable** after the ₹20,000
  advance. Leave the date at *now* and it honestly prices a single bed-day.
  A stay may not start before the bed's previous patient left, and may not be
  back-dated more than seven days. So run **Reset Demo** before repeating the
  walkthrough, or pick a Private bed nobody left in the last two days; the
  admit screen says when a bed was last freed if the date is refused.

Ward tariffs are seeded into the database, so run **Reset Demo** once if
the data predates a change to them.

## Printing

Three documents print on the hospital letterhead: **prescription**, **discharge
summary**, **final bill**. Print from the browser (Ctrl/Cmd + P) — the page is
already sized for A4 with correct margins, repeating table headers on
multi-page bills, and rows that never split across a page break.

In Chrome's print dialog, leave **Headers and footers** on if page numbers are
wanted; the document's own running footer carries the hospital identity.

## Scope

Built since the original brief: sign-in with role-restricted screens, a
dashboard, mobile layouts, and corrections with an audit trail (patient
details, appointment reschedules, note addenda, bill void and reissue, a
reversal entry for a wrong charge on a voided bill, a lab value corrected
before release or amended after it, and a signed addendum to a radiology
report), shown
per record and in the administrator's **Audit Log**. During a stay a nurse or
the front desk moves the patient to another vacant bed (ward chart, or the
bed's page on the Bed Board) and a doctor hands the stay to another
consultant, each with a reason, shown on the charts, the bed page and the
patient record. A move never adds a room-rent day: each 24-hour block from
admission is charged at the ward the patient spent most of it in. The Audit Log's
**Security Events** view records sign-ins (password, one-click, user switch,
refused), sign-outs, logins created and changed (role, disable, enable,
password set), password changes, demo mode, Reset Demo and every masters
change: who, which login, what changed, and the request's address. It never
holds a password.

Every form that writes a new record (registration, a casualty arrival, vitals,
notes, orders, issues, charges, pre-auth and claims, stores and new masters
rows) carries a one-time token: the same form sent twice, by a double click,
a resubmitted page or two posts at the same moment, writes once, and the
second is told "Already recorded". A patient with a casualty arrival still to
be seen is not given a second one; the board opens on the first.

Still not built: duplicate detection, CSV import, roster management, refunds
and credit notes, validation beyond required fields. Nothing is ever hard
deleted; if a walkthrough goes wrong, run **Reset Demo**.

## Notes for the rebuild

The five core tables — `patient`, `encounter`, `admission`, `bed_occupancy`,
`bill_line` — are shaped to carry forward into the real product. Everything else
is disposable. Additive side tables (`encounter_payer`, `bill_posting`,
`bill_line_reversal`, `bed_transfer`, `consultant_transfer`) exist so those
five keep exactly their specified shape.

All money is stored as **integer rupees**. Clinical note templates are JSON
files in `src/lib/templates/` read by one generic renderer — there is no template
engine, versioning or template editor behind them. Specialties are a database
master (Masters, Specialties): each names the template its notes use (the
specialty-neutral `general-consultation` unless it has its own), whether it
performs surgery, and any clinical fields the administrator adds to its notes
(never deleted, only deactivated; each note keeps a snapshot of the fields it
was written with). A signed note always reads in the template it was written with.
A new note starts empty: templates carry no default values, and normal findings
go into a field only when the clinician clicks its "Normal" button. The discharge
summary lists the chart's diagnosis and prescriptions under "On the chart" for
reference; each goes in only through its own Add button, and the discharge type
is always chosen. An unsaved note is kept as a draft for its own author only, for
up to 8 hours, and is cleared on sign-out or switching user.

See `docs/CONVENTIONS.md` for the code conventions used throughout.
