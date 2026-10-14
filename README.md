# RF Hospital — HMS Demo

A functional demonstration of a Hospital Management System, built to be shown to
hospital management. It persists data, clicks through a complete patient journey
without dead ends, and prints documents on the hospital's letterhead.

This is **not production software.** It is a sales demo and will be rebuilt.

## Running it

```bash
npm install
# put DATABASE_URL in .env.local first (see Database below)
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

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | `.env.local` locally; Vercel Production (sensitive) | Supabase transaction-pooler connection string (port 6543). Server only. |
| `HMS_SECURE_COOKIES` | Vercel Production, value `1` | Marks the session cookie `Secure` (HTTPS only). |

Never commit `.env.local`; it is git-ignored. Get the connection string from
the Supabase dashboard (Connect, Transaction pooler).

```bash
npm run db:migrate   # applies the SQL in ./drizzle (schema, RLS, indexes)
npm run db:seed      # seeds demo data; refuses to run on a non-empty database
```

In local development, migrations also apply automatically on the first
request and an empty database is seeded. On Vercel, migrations never run from
a request: run `npm run db:migrate` deliberately.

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
Take a production backup before every production migration and before any
Reset Demo on the live site.

### Test data

`scripts/test-data.ts` adds one fixed batch of realistic, fictional records on
top of whatever the database already holds, for testing and demos. It is an
add-only batch: it never deletes or updates existing rows.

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
npx vercel deploy --prod --scope d302   # manual fallback
```

Server times are pinned to India Standard Time in `src/instrumentation.ts`,
because Vercel runs on UTC.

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
   header. It wipes and re-seeds in one click — run it between stakeholder
   walkthroughs so the demo never degrades.

## Signing in

Every login has a username and password. The demo starts in **demo mode**,
which also offers one-click profiles on the login page and a role switcher in
the header, for presentations. The administrator switches demo mode off under
**Masters, Security**; after that everyone signs in with a username and
password, and each role can only open its own screens.

- Usernames are the first name in lower case (`sujatha`, `ramesh`, `mary`,
  `ravi` ...), and `admin` for the administrator. See **Masters, Users & Roles**.
- Every seeded login starts with the demo password defined in
  `src/lib/seed/credentials.ts`. Change it there before seeding, per user in
  Masters, or from **Change password** in the header menu.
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
details, appointment reschedules, note addenda, bill void and reissue), shown
per record and in the administrator's **Audit Log**.

Still not built: duplicate detection, CSV import, roster management, refunds
and credit notes, validation beyond required fields. Nothing is ever hard
deleted; if a walkthrough goes wrong, run **Reset Demo**.

## Notes for the rebuild

The five core tables — `patient`, `encounter`, `admission`, `bed_occupancy`,
`bill_line` — are shaped to carry forward into the real product. Everything else
is disposable. Two additive side tables (`encounter_payer`, `bill_posting`) exist
so those five keep exactly their specified shape.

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
