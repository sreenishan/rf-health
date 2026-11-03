# RF Health: Project Audit and Pending-Items Checklist

Living checklist for the audit, redesign and hardening pass started on 13 October 2026
(branch `claude/audit-redesign`, from `main` @ 455e5c1; 23 commits, 129 files). An item is
ticked only after it has been verified at runtime or by a test that exercises it.

**Status on 15 October 2026:**
- Merged to `main` and live: this pass (#2), the multi-specialty round (#3), the one-click Administrator card (#4), the dashboard redesign (#5), the test-data script and this document (#6), three low-defect fixes (#7) and their audit note (#8), P0 batch 1 (#9) and P0 batch 2 (#10).
- Dev and production are migrated to 0011 (12 migrations, 0000-0011).
- Section 10 records the round of 14 October. `docs/EVIDENCE_REPORT.md` holds its migration and test evidence.
- Section 11 records the two P0 batches of 14 and 15 October.

Status legend: `[x]` verified · `[~]` implemented and type-checked, not exercised at runtime ·
`[ ]` open · `[?]` needs an owner decision · `[-]` out of scope by the project's own documents.

---

## 1. Baseline (Phase 1)

| Check | Result |
|---|---|
| Git | Clean working tree at start; all work on `claude/audit-redesign`; not pushed |
| Stack | Next.js 16.4.1 since #10 (App Router; 15.2.9 when this audit was taken), React 19, TypeScript, Tailwind v4, Drizzle ORM 0.45.4 (0.38.4 until the follow-ups after #10), `pg` on Supabase Postgres (transaction pooler) |
| Size | 180 source files, ~38.7k lines; 66 pages, 3 API routes, 14 server-action modules (59 actions) |
| TypeScript | `tsc --noEmit` passed at start and after every batch |
| Lint | **Not configured** (no ESLint config or dependency; builds skip lint, and Next.js 16 has no `next lint`). Not added: new dependency. See §9 |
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
| Not set up | `/not-initialised` (#10): an empty database where seeding from a request is not allowed | public |
| Account | `/account`, `/no-access` (new). After a password sign-in with a password someone else chose, only `/account` opens until it is changed (#10) | all |
| Dashboard, Reports, Audit | `/dashboard`, `/reports`, `/audit` (Corrections; Security Events since #10) | AD |
| Masters | `/masters` + services, wards, beds, consultants, drugs, payers, icd, users, security | AD |
| Patients | `/patients`, `/patients/new` (FD), `/patients/[id]` (all), `/patients/[id]/edit` (FD), `/patients/[id]/book-opd` | FD DR BI |
| Appointments | `/appointments`, `/appointments/new`, `/appointments/[id]` | FD DR |
| Emergency | `/emergency`, `/emergency/new` | FD NU (AD menu entry added); DR reads `/emergency` only (#10) |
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
| Print | bill, discharge summary, prescription, lab report, radiology report | any signed-in user (not while a password someone else chose is still to be changed) |
| API | `GET /api/alerts`, `/api/search`, `/api/patients/[id]/summary` | signed-in |

Named in the brief but **not part of this product** (not invented here): staff rostering, a
refractionist role, privacy policy and terms pages, CSV import, refunds and credit notes.

---

## 3. Prioritised checklist

### P0: security, patient safety, data integrity

These are this audit's P0 items. The P0 roadmap items in section 11 (P0-1 to P0-16) have their own numbering.

| # | Item | Status |
|---|---|---|
| P0-1 | Page access was enforced only in the layout; a forbidden page's data was serialized into the HTML (a Laboratory user's `/billing` response held the billing worklist). `requirePageAccess()` now opens all 59 app pages and `requireSignedIn()` all 5 print pages; refusals land on `/no-access`. | [x] probe: no data in the response; `auth`; `layout` |
| P0-2 | Reset Demo's production guard existed only as a hidden button. The action now refuses on the server. Since #10 (section 11, roadmap P0-11) it also needs `HMS_ALLOW_RESET=1` and is refused when `HMS_ENV` or `VERCEL_ENV` is production. | [x] direct action call on a `VERCEL_ENV=production` server: redirected, row counts unchanged |
| P0-3 | Live site open by default. Owner decision (13 Oct): keep demo mode; on the live site no one-click Administrator, demo mode fails closed, staff list sent only in demo mode. **Revised by the owner on 14 Oct 2026 (PR #4):** the live site now offers a one-click Administrator card too, while demo mode is on; one-click is still refused with demo mode off and for disabled accounts, and Reset Demo stays refused on the live site. Consequence: while demo mode is on, anyone with the URL can sign in as administrator; switch demo mode off outside demos. | [x] live site: 10 cards, admin one-click lands on the dashboard, Reset Demo not offered; `auth.spec` "demo mode off refuses one-click" passes |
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
| P1-12 | DB constraints (migration 0002: 8 unique + 12 foreign-key indexes). | [x] dev: duplicates checked, applied, Reset Demo reseeds cleanly. Production: applied 14 Oct 2026 together with 0003-0009, after a backup and a rolled-back dry run on a copy of its data (no duplicates) |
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
| P2-12 | Session cookie `Secure` depended on an env var. Now always on Vercel. Since #10 (roadmap P0-11), Secure by default everywhere: only `HMS_INSECURE_COOKIES=1` turns it off, and never on Vercel or production. Session, flash and draft cookies share the rule. | [x] `deployment-flags` spec |
| P2-13 | Security-relevant changes not audited. Done in #10 (roadmap P0-12): the `security_event` table (0011) and Audit Log > Security Events. | [x] `security-audit`, `security-events` specs |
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
Also done: the booking reason no longer travels in redirect URLs. Done on 14 Oct (#3, section 10):
- the last-administrator guard covers role changes, under a lock on every active administrator row, and re-checks the acting admin;
- UHID, bill, pre-auth and claim numbers take their year from the record's own date;
- `UHID_YEAR` is removed;
- the kept booking reason is tied to its patient.

Done on 15 Oct (#10, section 11):
- the username of a refused sign-in comes back from a short-lived http-only cookie, never the URL;
- no password is committed: `DEMO_PASSWORD` is gone and seeded logins take `HMS_SEED_PASSWORD`.

Open:
- type scale (25 sizes) and radii tokens;
- rem steps on a 13 px root (a `--spacing` token was deliberately not added: it would rescale ~700 utilities at once);
- full CSP (needs nonces);
- scrypt parameters.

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
| Live-site access | Keep demo mode and block Reset Demo there. One-click Administrator was blocked on 13 Oct, then allowed while demo mode is on by owner decision on 14 Oct (#4; see P0-3). Recorded again with the P0 batches (section 11): the one-click Administrator card shows only while demo mode is on, and Reset Demo is refused on production |
| Database migrations | 0002-0009 applied to dev and production on 14 Oct 2026, each after a backup and an approved, rolled-back dry run. 0010 followed on 14 Oct and 0011 on 15 Oct, the same way (section 11) |
| Prescription quantity ceilings | Kept: tablets and capsules 360, sachets and injections 120, IV fluid 60, syrup 20, drops and ointment 10 (section 11) |
| Scope of the product | A general multi-specialty HMS, one hospital per deployment. No subscriptions or licensing, no billing or insurance modules beyond those that exist, no SMS or WhatsApp. Teal #0F766E accent, navy sidebar |
| Specialties | Database master (Masters > Specialties): add, edit, activate, deactivate, surgery capability, administrator-defined clinical fields. Seeded: Orthopaedics and Obstetrics & Gynaecology (surgical), General Medicine and Paediatrics. Each saved note keeps the field definitions it was written with |
| Clinical content | Nothing clinical is ever pre-filled. "Normal" inserts text only when the clinician clicks it; the discharge summary offers chart lines one by one |
| Surgery | Tentative → Under review → doctor's decision (Fit / Not fit / Deferred with a review date / Investigations) → Scheduled → Completed or Cancelled. Only the doctor role decides. Gated by the specialty's surgery capability. History kept |
| Same-day visits | A second visit with the same consultant is refused, and Mark arrived is offered. Another department needs explicit confirmation |
| Imaging orders | A doctor's imaging order becomes a radiology order, billed once |
| Deferred to a later migration batch | Prescriber per drug; prescription discontinue; a sign-once constraint on notes; critical-value acknowledgement; who ordered each investigation |
| Test data | The fixed `scripts/test-data.ts` batch was added to dev and production on 14 Oct 2026, after backups (section 10) |
| Doctor queue filtering | Keep showing everyone |
| Duplicate patients | Soft warning (done) |
| Dev Reset Demo for tests | Approved and run |
| Still open | P0 roadmap items P0-5, P0-6, P0-8, P0-10, P0-15 and P0-16 (section 11); radiology billing rule (P1-3); bill reversal lines (P1-10); whether casualty arrivals belong in OPD figures (P2-17); clinical thresholds (8 h overdue vitals, 2 h housekeeping, critical lab limits have no cited source). Auditing security changes (P2-13) was done in #10 |

## 7. Known limitations and blockers

- **Production database**: migrated on 14 Oct 2026. 0002-0009 were applied in one transaction after `npm run db:backup:prod`. A rolled-back dry run on a copy of production's data came first: no duplicates, and 0004 renumbered 15 seeded bed-day postings. 0010 (14 Oct) and 0011 (15 Oct) followed, each after a backup and a rolled-back production dry run; production is at 0011 (section 11). Vercel never migrates from a request, so every future migration must reach production before the code that needs it.
- **Production database password** was shared in a working session on 14 Oct 2026 and sits in `.env.prod.local`. Reset it in Supabase, update Vercel's production `DATABASE_URL` and `.env.prod.local`, then redeploy. Still pending with the owner on 15 Oct.
- **Staff passwords**: since #10 no password is in the code. Logins that existed before keep the password they had, and 0011 sets no one's must-change flag, so a login still on the old shared demo password stays on it until reset. `npm run db:check-passwords:prod` (owner-run, read only) lists such logins; reset them in Masters → Users before real use. While demo mode is on, the one-click card needs no password at all (P0-3), so switch demo mode off outside demos.
- **Signer attribution**: only one doctor login exists (Dr. Ramesh Varma). Notes on other consultants' visits, seeded or test data, read "Signer not recorded". One login per consultant would fix it.
- **Test data on production**: the 27 consulted test visits sit on the billing worklist, as unbilled visits do. The seeded demo data is 17 days old, so "vitals overdue" alerts persist, and Reset Demo is refused on the live site.
- **Concurrency** guarantees are by construction (conditional writes, row locks, unique indexes)
  and by review, not by a load test.
- **Disk**: drive C: filled up during parallel agent installs; 2.4 GB free afterwards.
- **No compliance claim** (HIPAA, GDPR, DPDP or other). Present: server-side role checks on every
  action and page, hashed passwords with throttling and a password rule, http-only Secure
  sessions, RLS closing the Supabase REST API, audited corrections, a security-event audit,
  integrity constraints, security headers, account disable. Gaps: P2-14 until the CA is
  configured, P2-15, no retention/deletion policy, no privacy policy page.

## 8. Next recommended actions

1. Reset the production database password, then update Vercel and redeploy (section 7; pending with the owner).
2. Run `npm run db:check-passwords:prod` and reset any login it lists. Switch demo mode off outside demos (P0-3).
3. Decide the P0 roadmap items P0-5, P0-6, P0-8, P0-10, P0-15 and P0-16 (section 11). Decide P1-3, P1-10, P2-17 and the clinical thresholds. Decide on one doctor login per consultant (signer attribution).
4. Done (G-11): `drizzle/meta/0017_snapshot.json`, generated by drizzle-kit from `schema.ts`, describes the schema after 0017, so `npm run db:generate` on an unchanged schema finds no changes (`tests/migration-snapshot.spec.ts`). Draft a new migration as docs/CONVENTIONS.md, "Writing a migration", says.
5. Next migration batch (deferred by owner decision, section 6): prescriber per drug, prescription discontinue, sign-once constraint, critical-value acknowledgement, orderer column.
6. Fix the remaining open low items in section 10. Three were fixed in #7, and the full run on `main` was done on 14 Oct.
7. A load or concurrency test of the locking paths (admission, booking, sample collection, billing).
8. Configure `DATABASE_CA_CERT` (Supabase CA) on Vercel to turn on verified TLS (P2-14).
9. Type and radius tokens; ESLint.

## 9. Lint

ESLint is not set up in this repository and was not added (it is a new dependency). Next.js 16
removed `next lint`, so the dead `npm run lint` script was replaced by `npm run typecheck`
(`tsc --noEmit`). TypeScript strict checks and the build are the static gate.

## 10. Round of 14 October 2026: multi-specialty features, dashboard, production

The method was the same as before. Feature branches were built in separate worktrees. Each was reviewed independently for security and regressions and fixed, then merged and reviewed again as a whole. Every migration was dry-run on a copy of the data, inside a transaction that was rolled back, before the owner approved it.

### Delivered (all on `main`, all live)

| PR | Merge | Contents |
|---|---|---|
| #2 | 2b22218 | This audit and hardening pass (sections 3 to 9) |
| #3 | c918c02 | The features listed below |
| #4 | 01076c2 | One-click Administrator card on the live site, while demo mode is on (P0-3) |
| #5 | a1c30fd | Dashboard redesign |

**Features in #3**

| Area | What was delivered |
|---|---|
| Consent | Consent recorded at registration (0006) |
| Follow-ups | Recommend from the consultation; worklist with overdue / today / week; booked once; arrival marks attended (0007) |
| Surgery / OT | The owner's workflow, a doctor-only fitness decision, clash checks under locks, history (0008, with NULL-safe CHECKs) |
| Specialties | Specialty master with surgery capability (0009) |
| Clinical fields | Administrator-defined clinical fields per specialty. Each note keeps a snapshot of its field definitions |
| No pre-fill | Notes, discharge and the surgery decision start empty. "Normal" inserts only on click |
| Booking rules | Cancelled slots can be rebooked; no past slots; same-day visit rules; the department taken from the consultant |
| Clinical routing | Imaging orders go to Radiology; inpatient prescribing; "Signed by" on notes and printouts |
| Lab bench | Keeps orders on closed visits |
| Critical results | No longer silently capped |
| Administrator guard | The last administrator is protected on role changes too |
| Record numbers | UHID, bill, pre-auth and claim numbers take their year from the record's own date |
| Submit buttons | A shared pending-state SubmitButton on every server-action form (45 files) |
| Tests | Cross-specialty acceptance spec: an administrator creates Cardiology and configures its fields; it then works across registration, booking, EMR, prescriptions, investigations and follow-ups, and surgery stays off until enabled. The same journey runs for the four seeded specialties, plus role-permission checks for all 10 roles |

**Fixes from the integration review**
- The bill revision suffix (a self-comparing subquery).
- The discharge summary prints each investigation's real status, with NOT DONE where it applies.
- The booking reason is scoped to its patient.
- Round notes are refused on a closed stay.
- Round-note drafts are kept per doctor.

**Dashboard (#5)**
- Live figures (Right now) are kept apart from figures for a chosen period (Activity): Today, Yesterday, 7 days, 30 days or custom. Each period is compared with the one before it.
- Needs Attention keeps one row per signal. Work queues are grouped by department.
- New panels: OPD today, activity by specialty, critical results, bed availability, theatre today.
- Every figure comes from the function the linked screen uses, or the Reports & MIS one. The shared queries were extracted for /opd, casualty and MRD; `getMovement`.

### Database

| Database | Migrations | Backup before | Test data |
|---|---|---|---|
| dev (rf-health-dev) | 0006-0009, 14 Oct, about 08:32 IST | `backups/dev-2026-10-14T03-01-20` | 11:47 IST, after `backups/dev-2026-10-14T06-17-36`; ids in `backups/testdata-public-2026-10-14T06-17-49-940Z.json` |
| production (rf-health) | 0002-0009, 14 Oct, 09:39 IST | `backups/prod-2026-10-14T04-08-07` | 13:15 IST, after `backups/prod-2026-10-14T07-44-39`; ids in `backups/testdata-public-2026-10-14T07-45-15-199Z.json` |

**Dry run.** Both runs were on a copy of the data, rolled back. Production's run covered all 8 pending migrations: every statement succeeded, there were no duplicates, 0004 renumbered 15 postings, and the real database was unchanged afterwards. The dev run covered 0006-0009 with 26 constraint probes. It found two CHECKs in 0008 that let NULL through, which were fixed before anything was applied.

**Rollback.** The scripts are `drizzle/rollback/0006-0009_*.down.sql`. They are run by hand only, and they drop the new tables and the data in them.

**Test data.** One fixed batch from `scripts/test-data.ts` (README, "Test data"):
- 4 consultants (`SMC/7xxxx`) and 40 patients (phones `70000xxxxx`, UHIDs RFH/2026/00063-00102).
- 36 OPD visits (today's queue of 12), 27 signed notes, 32 prescriptions.
- 20 lab orders with 153 results, 11 imaging studies.
- 43 appointments and 10 follow-ups.

`npm run db:testdata:check` passes on both databases. A second run is refused; that was verified on dev, and the same check on production was not run.

### Tests and checks (actual results)

| Run | Result |
|---|---|
| Full suite on a disposable copy of dev data, integrated branch | 230 of 250 passed. 13 of the 14 failures were test bugs, fixed and re-run per spec; 1 could not be reproduced (6/6 on its own) |
| Dashboard branch: `dashboard` + `premium-ui` + `smoke` + `layout` (desktop and phone), dev data | 167 passed, 2 skipped, 0 failed |
| Login change (#4), local build in live-site mode | 22 of 23 flow checks (the 1 was a wrong expectation in the check); `auth` + `smoke` 9/9 |
| Live site after each deploy | Read-only click-through of 9 roles × desktop and phone: 94/94; admin one-click to the dashboard |
| Full suite on `main` (b01864d), uninterrupted, on a disposable copy of the dev data (with the test-data batch) | **252 passed, 2 skipped, 1 failed** (1.2 h). The failure was the phone layout check of `/insurance/claims/:id`: the server log shows a DNS lookup failure for the database host (`ENOTFOUND`), a network blip, not an app error. The test passes when re-run alone |
| #7 fixes, on their own disposable copy | 27/27: new `billing-consultation` (3), `booking-choice` (7), the Lab No check, plus `corrections`, `dashboard`, `followups`, `lab-admin` |
| Every merge | `tsc --noEmit`, `next build` |

### Deferred by owner decision (not built, not claimed)

- Prescriber per drug.
- Prescription discontinue.
- A sign-once constraint on notes.
- Critical-value acknowledgement.
- An orderer column on lab and imaging orders.

### Open (low)

- [x] Booking a follow-up whose consultant's specialty was deactivated quietly picked another consultant. Now it warns, names the consultant and the reason, and selects no consultant or slot (#7, 0ff8c4c).
- [x] The printed lab report's "Lab No" took its year from the print date. It now prints the stored `lab_sample.sample_no` (#7, a747a83).
- [x] A manual Consultation bill line plus a tariff added later could charge twice. The visit consultation is now flagged "possibly already charged". Posting it needs a confirmation, enforced on the server, and it no longer blocks the final bill. Other encounters' totals are unchanged (#7, ec00745, 88eebe0).
- [ ] The surgery case page loads all lab and radiology orders to find one patient's (slows with volume).
- [ ] On a day with no activity, the dashboard leaves a short left column; the login cards follow database order.
- [x] Uninterrupted full run on `main`: 252 passed, 2 skipped, 1 network blip (see the table above).
- [ ] No load or concurrency test.
- [ ] The wider 287-feature gap audit has not been re-run since this round.

## 11. P0 batches of 14 and 15 October 2026: patient safety, credentials, environment safeguards

Item numbers in this section are the P0 roadmap's (P0-1 to P0-16), not the P0 rows of section 3.

### Delivered (all on `main`, all live)

| PR | Merge | Date | Roadmap items |
|---|---|---|---|
| #9 | b97156f | 14 Oct 2026 | P0-1, P0-2, P0-3, P0-13, P0-14; migration 0010 |
| #10 | 8792de1 (squash) | 15 Oct 2026 | P0-4, P0-7, P0-9, P0-11, P0-12; migration 0011 |

#9 was merged with a merge commit (b97156f, two parents), so its branch commits stay in `main`'s history. #10 is one squash commit.

**P0 batch 1 (#9)**

| Item | What was delivered |
|---|---|
| P0-1 Lab entry without defaults | Choice analytes open on an empty "Select…" instead of their first normal option. An entry with a missing choice or a non-numeric number is refused, and nothing is written |
| P0-2 Drug identity | A prescription line keeps the drug-master item the prescriber chose, and the pharmacy issues it only from batches of that drug. An older or free-text line is issued only after a pharmacist maps it to a stock item, recorded with who and when (0010) |
| P0-3 Allergy banner rule | The banner, quick view, Clinical Flags and printouts share one rule. Only a whole-value "none" phrase (None, Nil, NKDA, ...) reads as no allergy; anything else shows in red |
| P0-13 One open stay | A patient has at most one open inpatient stay: a second admission is refused. OPD and casualty registration warn that the patient is an inpatient, without refusing |
| P0-14 Nursing attribution | Each vitals set and nursing note records and shows who recorded it (0010). Older rows read "Recorder not recorded" |

**P0 batch 2 (#10)**

| Item | What was delivered |
|---|---|
| P0-4 Casualty acuity | Red, then amber, casualty patients head the doctor's and the nurse's queues. Arrivals not yet seen carry over across midnight with their date and real wait. A red case still waiting raises a critical alert until the doctor calls the patient in. The doctor reads the casualty board; registering stays with the front desk and the nurses |
| P0-7 Next.js 16.4.1 | 15.5.x intermittently left server-action redirects uncommitted (the record saved, the screen stuck on the form). 16.4.1 also carries the fixes for GHSA-p3m5-59mp-jv5r and GHSA-2464-fhr4-w9xw. `src/middleware.ts` is now `src/proxy.ts`. `dev`, `start` and `demo` bind to 127.0.0.1; `dev:lan`, `start:lan` and `demo:lan` keep the every-interface behaviour. `npm run lint` is replaced by `npm run typecheck` (section 9) |
| P0-9 Credentials | No password in the code: seeded logins take `HMS_SEED_PASSWORD`. A password someone else chose (seed, new login, administrator reset) must be changed at the next password sign-in. Password rule: 10 to 128 characters, letters and numbers, no common or simple password, no part of the username or name. `npm run db:check-passwords` (owner-run, read only) lists logins whose password still matches one the owner types |
| P0-11 Environment safeguards | Reset Demo needs `HMS_ALLOW_RESET=1` and seeding an empty database needs `HMS_ALLOW_SEED=1`; both are refused on production. Cookies are Secure by default. An empty database without the seed flag shows `/not-initialised` |
| P0-12 Security events | `security_event` records sign-ins (refused ones too), sign-outs, login and role changes, password resets and changes, demo mode, Reset Demo and every masters save, never a password. Audit Log > Security Events filters by user and event type |

### Database

| Migration | Adds | Applied |
|---|---|---|
| 0010_drug_identity_and_recorders | `prescription.drug_id`, `mapped_drug_id`, `mapped_by`, `mapped_at`; `vitals.recorded_by`; `nursing_note.recorded_by`. All nullable; no existing row is changed | dev and production, 14 Oct |
| 0011_security_events_and_password_change | `app_user.must_change_password` (default false), `session.method`, and the `security_event` table (RLS on; nothing granted to `anon` or `authenticated`) | dev and production, 15 Oct |

**Dry run.** Each migration was applied to dev and production only after backups and a dry run on production inside a transaction that was rolled back. For 0011, 10 read-only checks passed on each database.

**Rollback.** The scripts are `drizzle/rollback/0010_*.down.sql` and `drizzle/rollback/0011_*.down.sql`. They are run by hand only, and each drops only what its migration added, with the data in it.

### Tests and checks (actual results)

| Run | Result |
|---|---|
| #10: full Playwright suite before merge | **394 passed, 0 failed, 2 skipped** |
| 0011: read-only checks | 10/10 on dev and 10/10 on production |
| Live site after each deploy (#9, #10) | 94/94 each time |

### Owner decisions recorded

- Prescription quantity ceilings are kept: tablets and capsules 360, sachets and injections 120, IV fluid 60, syrup 20, drops and ointment 10.
- The one-click Administrator card shows only while demo mode is on.
- Reset Demo is refused on production.

### Open

- [?] P0-5, P0-6, P0-8, P0-10, P0-15 and P0-16 await owner decisions.
- [ ] Production database password rotation is pending with the owner (section 7).
- [x] Follow-ups after #10: Drizzle ORM 0.45.4 and drizzle-kit 0.31.11 (clears GHSA-gpj5-g38j-94v9; `npm audit --omit=dev` reports 0). A failed query's error no longer carries its bound values into the server log (`src/lib/db/redact.ts`, `tests/db-errors.spec.ts`). Try Again on the app and print error screens re-fetches the page (`retry`).
- [ ] Try Again has no browser test yet: it needs a way to inject a transient server error.
- [x] drizzle-kit snapshots: G-11 added `drizzle/meta/0017_snapshot.json`; generate now finds no changes (section 8, item 4).
