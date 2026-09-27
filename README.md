# RF Hospital — HMS Demo

A functional demonstration of a Hospital Management System, built to be shown to
hospital management. It persists data, clicks through a complete patient journey
without dead ends, and prints documents on the hospital's letterhead.

This is **not production software.** It is a sales demo and will be rebuilt.

## Running it

```bash
npm install
npm run dev          # development, http://localhost:3000
```

**For a live presentation, use the production build instead:**

```bash
npm run demo         # builds once (about a minute), then serves http://localhost:3000
```

In `dev` mode every screen compiles on its first visit (15 to 20 seconds each)
and the server's memory grows with every route it compiles. The production build
serves every screen in well under half a second. Stop any running `npm run dev`
first: both use port 3000 and the `.next` folder. After a build,
`npm start` restarts the server without rebuilding.

That is the whole setup. The database is a single SQLite file at
`./data/demo.db`; the schema is created and seeded automatically on first
request. There are no external services, no API keys and **no internet
dependency at runtime** — it runs from a laptop in a conference room with no
wifi.

## Before the demo

1. **Hospital logo** is `public/logo.png` (square PNG). It appears on screen
   and on every printed document. It currently holds the red RF square; to
   change hospitals, replace that one file. Platform branding lives separately
   in `public/brand/` (`rf-health-mark.png` for RF HEALTH, `rapdfly-logo.png`
   beside "Powered by RAPDFLY"); the browser tab icon is `src/app/icon.png`.
2. Hospital name, address, phone, registration number and GSTIN live in
   `src/lib/constants.ts` (`HOSPITAL`) and are seeded into `hospital_profile`.
   Edit them, delete `data/demo.db`, and restart to re-seed.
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
- Locked out with demo mode off? Stop the server, delete `data/demo.db`, and
  start again: the demo re-seeds with demo mode on.

## The walkthrough

In demo mode, log in by clicking a user and switch roles from the header menu
at any point.

| # | Role | Action |
|---|---|---|
| 1 | Front Desk | Register a patient — UHID auto-generates as `RFH/2026/00XXX` |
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

Ward tariffs are seeded into the database, so run **Reset Demo** once if
`data/demo.db` predates a change to them.

## Printing

Three documents print on the hospital letterhead: **prescription**, **discharge
summary**, **final bill**. Print from the browser (Ctrl/Cmd + P) — the page is
already sized for A4 with correct margins, repeating table headers on
multi-page bills, and rows that never split across a page break.

In Chrome's print dialog, leave **Headers and footers** on if page numbers are
wanted; the document's own running footer carries the hospital identity.

## Scope

Deliberately not built, per the brief: audit logging, permission checks,
duplicate detection, concurrency locking, pre-authorisation, CSV import, roster
management, reports and dashboards, lab result entry, refunds and credit notes,
validation beyond required fields, mobile layouts.

The application is **forward-only** — there is no edit, cancel, reverse, void or
delete anywhere. If a walkthrough goes wrong, reset the database.

## Notes for the rebuild

The five core tables — `patient`, `encounter`, `admission`, `bed_occupancy`,
`bill_line` — are shaped to carry forward into the real product. Everything else
is disposable. Two additive side tables (`encounter_payer`, `bill_posting`) exist
so those five keep exactly their specified shape.

All money is stored as **integer rupees**. Clinical note templates are four JSON
files in `src/lib/templates/` read by one generic renderer — there is no template
engine, versioning or admin editor behind them.

See `docs/CONVENTIONS.md` for the code conventions used throughout.
