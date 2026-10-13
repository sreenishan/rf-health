# RF Health: Project Audit and Pending-Items Checklist

Living checklist for the audit, redesign and hardening pass started on 13 October 2026
(branch `claude/audit-redesign`, from `main` @ 455e5c1; 23 commits, 129 files). An item is
ticked only after it has been verified at runtime or by a test that exercises it.

Status legend: `[x]` verified · `[~]` implemented and type-checked, not exercised at runtime ·
`[ ]` open · `[?]` needs an owner decision · `[-]` out of scope by the project's own documents.

---

## 1. Baseline (Phase 1)

| Check | Result |
|---|---|
| Git | Clean working tree at start; all work on `claude/audit-redesign`; not pushed |
| Stack | Next.js 15.2.9 (App Router), React 19, TypeScript, Tailwind v4, Drizzle ORM, `pg` on Supabase Postgres (transaction pooler) |
| Size | 180 source files, ~38.7k lines; 66 pages, 3 API routes, 14 server-action modules (59 actions) |
| TypeScript | `tsc --noEmit` passed at start and after every batch |
| Lint | **Not configured** (no ESLint config or dependency; builds skip lint). Not added: new dependency. See §9 |
| Tests | Playwright only: `smoke`, `auth`, `layout` (every route × desktop + phone), `demo-journey`, `corrections` |
| TODO/FIXME/HACK | None in `src/` |

Method: four read-only audit agents (routes; security; data integrity and performance; design
system and accessibility); six implementation agents in isolated git worktrees on disjoint files,
each merged and type-checked here; an independent review agent over the whole diff; direct fixes.

## 2. Route and module inventory

Role codes: FD front desk, DR doctor, NU nurse, BI billing, LB lab, RA radiology, PH pharmacy,
IN insurance, MR medical records, AD administrator (opens everything).

| Module | Routes | Roles |
|---|---|---|
| Sign-in | `/login` | public |
| Account | `/account`, `/no-access` (new) | all |
| Dashboard, Reports, Audit | `/dashboard`, `/reports`, `/audit` | AD |
| Masters | `/masters` + services, wards, beds, consultants, drugs, payers, icd, users, security | AD |
| Patients | `/patients`, `/patients/new` (FD), `/patients/[id]` (all), `/patients/[id]/edit` (FD), `/patients/[id]/book-opd` | FD DR BI |
| Appointments | `/appointments`, `/appointments/new`, `/appointments/[id]` | FD DR |
| Emergency | `/emergency`, `/emergency/new` | FD NU (AD menu entry added) |
| OPD and admissions | `/opd`, `/admissions`, `/admissions/[encounterId]/admit` | FD |
| Beds | `/beds`, `/beds/[bedId]` | FD DR NU |
| Doctor | `/doctor`, `/doctor/consult/[id]`, `/doctor/inpatients`, `/doctor/inpatients/[id]` | DR |
| Nursing | `/nurse`, `/nurse/vitals/[id]`, `/nurse/inpatients`, `/nurse/inpatients/[id]` | NU |
| Laboratory | `/lab`, `/lab/results`, `/lab/results/[id]`, `/lab/reports` | LB |
| Radiology | `/radiology`, `/radiology/report/[id]`, `/radiology/reports` | RA |
| Pharmacy | `/pharmacy`, `/pharmacy/[id]`, `/pharmacy/stock`, `/pharmacy/indents` | PH (indents also NU; AD menu entry added) |
| Insurance | `/insurance`, `/insurance/[id]`, `/insurance/claims`, `/insurance/claims/[id]` | IN (claims also BI) |
| Medical records | `/mrd`, `/mrd/[id]`, `/mrd/records` | MR |
| Billing | `/billing`, `/billing/[id]`, `/billing/history` | BI |
| Print | bill, discharge summary, prescription, lab report, radiology report | any signed-in user |
| API | `GET /api/alerts`, `/api/search`, `/api/patients/[id]/summary` | signed-in |

Named in the brief but **not part of this product** (not invented here): staff rostering, a
refractionist role, privacy policy and terms pages, CSV import, refunds and credit notes.

---

## 3. Prioritised checklist

### P0: security, patient safety, data integrity

| # | Item | Status |
|---|---|---|
| P0-1 | Page access was enforced only in the layout; a forbidden page's data was serialized into the HTML (a Laboratory user's `/billing` response held the billing worklist). `requirePageAccess()` now opens all 59 app pages and `requireSignedIn()` all 5 print pages; refusals land on `/no-access`. | [x] probe: no data in the response; `auth`; `layout` |
| P0-2 | Reset Demo's production guard existed only as a hidden button. The action now refuses on the server. | [x] direct action call on a `VERCEL_ENV=production` server: redirected, row counts unchanged |
| P0-3 | Live site open by default. Owner decision: keep demo mode; on the live site no one-click Administrator (card hidden, switcher omits it, `loginAs` refuses), demo mode fails closed, staff list sent only in demo mode. | [x] simulated live site: 9 cards, replayed admin one-click refused |
| P0-4 | Two admissions could take one bed / one encounter admitted twice. One transaction with conditional claims; DB: one admission per encounter, one open occupancy per bed and per stay. | [x] walkthrough + constraints applied; [~] not load-tested under true concurrency |
| P0-5 | Unlimited back-dating overlapped a bed's previous stay. Refused before the bed's last discharge and beyond 7 days. | [x] walkthrough (2-day back-date on fresh data) |
| P0-6 | Discharge was six writes without a transaction. Now one transaction claiming the admission first. | [x] walkthrough |
| P0-7 | Duplicate lab tube numbers / double collection. Sequence-based serial in a transaction; DB uniqueness. | [x] walkthrough; [~] concurrency |
| P0-8 | Dispensing had no quantity cap or prescription-to-encounter check. Both enforced under an encounter lock. | [x] issuing 31 of 30 prescribed (300 in stock) refused, nothing written |

### P1: core workflows and security hardening

| # | Item | Status |
|---|---|---|
| P1-1 | Final bill in any state. Requires discharged/consulted, no unposted charges, at least one line; the page shows the same refusal. | [x] walkthrough + void/reissue test |
| P1-2 | Charges after the bill was final. Every charge-writing action (posting, manual lines, dispensing, lab and imaging orders) takes the unbilled-encounter lock. | [x] walkthrough; [~] race not load-tested |
| P1-3 | Radiology never billed. Now billed from order (like lab); per study, only orders beyond the visit's lab orders and those already posted are charged. | [~] [?] owner to confirm the rule |
| P1-4 | Same item posted twice. One transaction per batch; DB uniqueness. | [x] walkthrough |
| P1-5 | Claim on an unbilled visit; outcomes overwriting each other. Guarded. | [x] replayed claim on an unbilled visit refused, no row written |
| P1-6 | Double arrival, double-booked slots, reschedule reviving a cancelled slot. Conditional writes; DB slot uniqueness. | [x] reschedule test |
| P1-7 | Unconditional encounter status writes. Conditional on allowed previous statuses. | [x] walkthrough |
| P1-8 | No sign-in throttling; username timing leak; blocking scrypt. 5 failures per username per 15 min; dummy-hash compare; async scrypt. | [x] new `auth.spec` test |
| P1-9 | Sessions survived password changes; accounts could not be disabled. Password changes revoke other sessions. `app_user.active` (migration 0005): a disabled account cannot sign in by password or one-click, its sessions end on the next request, it leaves the login cards; you cannot disable yourself or the last active administrator. | [x] new `auth.spec` test |
| P1-10 | Void-and-reissue cannot correct an overcharge. | [?] needs a "reversal line" rule (conflicts with forward-only) |
| P1-11 | "Who did it" from the form: MRD coder from the session; radiology reporter must be the signed-in radiologist when linked. | [~] full fix needs a `signed_by` column |
| P1-12 | DB constraints (migration 0002: 8 unique + 12 foreign-key indexes). | [x] dev: duplicates checked, applied, Reset Demo reseeds cleanly. Production: **not applied** |
| P1-13 | **Pre-existing:** seed numbered bed-days from 1, the app from 0, so every seeded bill showed a phantom unposted "Day 1" (and re-issuing a voided seeded bill could charge a day twice). Seed fixed; migration 0004 re-indexes existing seed postings. | [x] dev migrated and reseeded; void/reissue test passes |

### P2: UI, accessibility, responsive, validation

| # | Item | Status |
|---|---|---|
| P2-1 | Every page scrolled sideways at 1024 px. Header collapses search and Reset Demo to icons below 1280 px. | [x] screenshots 320/768/1024/1920/2560: no overflow |
| P2-2 | Dashboard alerts truncated patient names on phones. | [x] 320 px screenshot |
| P2-3 | Form labels not associated with inputs (~85 fields). | [x] `getByLabel` now works in the tests |
| P2-4 | Contrast: secondary text 4.44:1, control borders 1.48:1, placeholders 2.75:1. Now ≥ 4.5:1 text, ≥ 3:1 borders. | [x] tokens measured |
| P2-5 | Panel `overflow-hidden` broke sticky elements (Sign & Save bar). Now `overflow-clip`. | [x] Sign & Save visible after scrolling 870 px |
| P2-6 | Drawer, palette, quick view: no focus management; no skip link. Added; the focused skip link covered the phone menu button and was moved below the header. | [x] drawer: focus in, 30 Tabs stay inside, Escape returns focus; skip link first in Tab order |
| P2-7 | Notifications popover off-screen on phones; Help hidden. Fixed (Help in account menu on phones). | [x] popover at 16 to 374 px on a 390 px screen |
| P2-8 | Layouts that did not stack; detail pages split too early. | [x] `layout` phone + desktop pass |
| P2-9 | Status by colour only. Text labels added. | [~] |
| P2-10 | Links and forms shown to roles that cannot use them; alerts to forbidden screens. `ACTION_ROLES` + role-aware links. | [x] review confirmed the map matches every `authorize()` |
| P2-11 | Hospital profile did not re-brand the screens. Shell and dashboard read it. | [~] login page and browser title still use the constant |
| P2-12 | Session cookie `Secure` depended on an env var. Now always on Vercel. | [~] |
| P2-13 | Security-relevant changes not audited. | [?] README limits audit to four corrections |
| P2-14 | DB TLS not verified. Optional `DATABASE_CA_CERT` (Supabase CA, PEM) turns on verification; unset, behaviour is unchanged. | [~] takes effect once the certificate is configured |
| P2-15 | Backups held session tokens and password hashes. Sessions and failed sign-ins excluded; hashes still included (needed to restore logins). | [~] |
| P2-16 | Patient edits could silently undo a concurrent edit. Refused if changed since load; audit atomic. | [x] patient-edit test |
| P2-17 | OPD counts dropped visits later admitted. Now counted as "began as an OPD visit" (types opd and ipd; admission is the only path to ipd). Casualty arrivals stay counted, as before. | [~] [?] confirm casualty belongs in OPD figures |
| P2-18 | Outstanding revenue mixed periods. Now bills whose bill date falls in the period, whole patient share minus advance, floored like the bill. | [~] |
| P2-19 | Performance. Dashboard 2.3 s → 0.8 s; billing worklist 0.8 s → 0.33 s; claims 0.7 s → 0.29 s; reports 0.8 s → 0.6 s (grouped queries, parallel reads). | [x] measured; all 24 billing and insurance pages compared with the previous build: identical figures |
| P2-20 | "My Queue" shows every consultant's patients. | owner decision: keep |
| P2-21 | Duplicate patients. Owner decision: soft warning (same name + mobile), values kept, explicit "Register as a new patient"; Enter never confirms. | [x] walkthrough exercises it |

### P3: polish

Done: security headers (frame-ancestors none, Referrer-Policy, nosniff, Permissions-Policy);
safe `returnTo`/`backTo` redirects; alert polling paused in background tabs; MRD link nesting;
masters Edit links with context; disabled pagination not focusable; empty states with a next
action; success toasts only when something was written; branded 404 and print error pages;
title template; navy avatars replaced; deadlocks between crossing bed actions handled.
Also done: the booking reason no longer travels in redirect URLs. Open: an administrator's role can be changed away from admin with no last-admin guard (a role change, not a disable); bill, claim and pre-auth numbers use the fixed `UHID_YEAR` at render time, so the year must first come from each record's own date; type scale (25 sizes) and radii tokens; rem steps on a 13 px root (a `--spacing` token was
deliberately not added: it would rescale ~700 utilities at once); username and visit reason in
URLs; full CSP (needs nonces); scrypt parameters; `UHID_YEAR` hard-coded to 2026; seeded
`DEMO_PASSWORD` committed in the repo.

---

## 4. Implementation log

| Commit | Contents |
|---|---|
| 42cdff5 | Page access in every page; Reset Demo server guard; 1024 px header; alert wrapping |
| 83c9b66 | Admission, discharge, nursing, bed-master, status writes safe under concurrency |
| e21dac8 | Billing, pharmacy, claim guards; radiology billing; void audit atomic |
| 85aa358 | Lab samples, radiology reports, scheduling, UHID, patient edits, MRD |
| 231c03e, 9bef694, 788f9f5 | Live-site rules (owner decision) |
| a9a964c | Role-aware links and actions, hospital branding, admin menu |
| 3e521f7 | Responsive and accessibility fixes across clinical, MRD, masters, login |
| 2e73c2a | Design system: accessible fields, AA contrast, control borders, focus traps, skip link, 404 |
| 063a61e | Duplicate-patient warning; UHID preview from the sequence |
| 39bf581 | Migration 0002 (constraints and indexes) |
| 0f047a1 | Dashboard reads in parallel |
| 02c45a6, 062dbd3 | Sign-in throttling, timing, async scrypt, session revocation, Secure cookie; migration 0003 |
| 245fe69 | Security headers; safe `returnTo`; polling paused in hidden tabs |
| f0bd800 | Review fixes: radiology billing rule, order locks, deadlocks, Enter on warning |
| 322cf72 | Bed-day numbering (pre-existing seed defect); migration 0004; test wait fix |

## 5. Tests executed (actual results)

| Run | Suites | Result |
|---|---|---|
| Final, on the last build | `smoke` + `auth` + `layout` + `demo-journey` | **153 passed, 0 failed, 0 skipped** (26.4 min) |
| Final, on the last build | `corrections` | **5 passed** (after fresh seed) |
| Comparison | `layout` on `main` vs this branch, same hour | main 18.4 min (median 7.0 s/test); branch 19.3 min (7.5 s); both 136 passed, 8 skipped on stale data |
| Probes | page-access, live-site sign-in, Reset Demo guard, no-JS sign-in | all as expected |
| Every batch | `tsc --noEmit`, `next build` | pass |

Earlier failures, all resolved: `corrections` reschedule (stale demo data: no bookings tomorrow;
fixed by Reset Demo), void/reissue (the pre-existing bed-day defect, P1-13), audit-log (test counted
rows during the loading skeleton; the test now waits).

## 6. Owner decisions

| Decision | Answer |
|---|---|
| Live-site access | Keep demo mode; block one-click Administrator and Reset Demo there (done) |
| Database migrations | Dev now (0002-0005 applied); production by the owner after a backup |
| Doctor queue filtering | Keep showing everyone |
| Duplicate patients | Soft warning (done) |
| Dev Reset Demo for tests | Approved and run |
| Still open | Radiology billing rule (P1-3); bill reversal lines (P1-10); auditing security changes (P2-13); whether casualty arrivals belong in OPD figures (P2-17); clinical thresholds (8 h overdue vitals, 2 h housekeeping, critical lab limits have no cited source) |

## 7. Known limitations and blockers

- **Production database**: migrations 0002-0005 are not applied. Run `npm run db:backup:prod`,
  then `npm run db:migrate:prod`. 0002's unique indexes fail if production already holds
  duplicates (dev had none); 0004 only touches seed-made postings. Until 0003 is applied,
  sign-in throttling silently does nothing. **0005 must be applied before or together with
  the deploy**: the new code reads `app_user.active`, so without it sign-in and every page
  that loads the signed-in user fail.
- **Live administrator password** is the committed demo password; change it in Masters → Users.
- **Concurrency** guarantees are by construction (conditional writes, row locks, unique indexes)
  and by review, not by a load test.
- **Disk**: drive C: filled up during parallel agent installs; 2.4 GB free afterwards.
- **No compliance claim** (HIPAA, GDPR, DPDP or other). Present: server-side role checks on every
  action and page, hashed passwords with throttling, http-only Secure sessions, RLS closing the
  Supabase REST API, audited corrections, integrity constraints, security headers, account
  disable. Gaps: P2-13, P2-14 until the CA is configured, P2-15, no retention/deletion policy,
  no privacy policy page.

## 8. Next recommended actions

1. Review and merge `claude/audit-redesign` (pull request), then back up and migrate production.
2. Change the live administrator password.
3. Decide P1-3, P1-10, P2-13 and the clinical thresholds.
4. Configure `DATABASE_CA_CERT` (Supabase CA) on Vercel to turn on verified TLS (P2-14).
5. Next batch: last-administrator guard on role changes; bill/claim/pre-auth year from the
   record's own date; type and radius tokens; ESLint.

## 9. Lint

ESLint is not set up in this repository and was not added (it is a new dependency and a
`next lint` migration decision). TypeScript strict checks and the build were the static gate.
