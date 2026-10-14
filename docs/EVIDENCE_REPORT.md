# RF Health HMS: evidence report and migration approval request

Branch `claude/hms-gap-features` (local only, not pushed), head after this report's commit.
It builds on `claude/audit-redesign` (PR #2, still open), so `main..HEAD` also contains that work.
Nothing has been pushed, deployed, or applied to the real development or production database.

## A. Reference system (VIIO HMS)

Only its public login page was observed ("Eye Hospital Information System"). I did not sign in.
Everything else about VIIO is unverified, and its eye-specific features were treated as not applicable.
RF Health was completed as a general multi-specialty system.

## B. Gap audit

The verified audit covered 287 features (DEFECT 47, COMPLETE 63, PARTIAL 104, MISSING 56, N/A 15, UNVERIFIED 2; 0 P0, 15 P1).
It ran before this round. This round closed the following:

| Area | Before | Now |
|---|---|---|
| Registration consent | MISSING | Done (0006): consent recorded with text version, user and time |
| Follow-ups | MISSING | Done (0007): recommend, worklist, book once, arrival marks attended |
| Surgery / OT | MISSING | Done (0008): Tentative → Under review → doctor decision (Fit / Not fit / Deferred with review date / Investigations) → Scheduled → Completed or Cancelled; history kept; gated by `performs_surgery` |
| Specialty master | DEFECT (hard-coded) | Done (0009): admin adds, edits, activates and deactivates; surgery flag; no code change for a new specialty |
| Specialty clinical fields | MISSING | Done: admin-defined fields; each note snapshots its definitions |
| Pre-filled findings | DEFECT | Fixed: templates carry no defaults; "Normal" inserts only on click; discharge form starts empty with per-line Add |
| Rebooking a cancelled slot, past slots | DEFECT (P1) | Fixed |
| Same-day duplicate visits | DEFECT | Fixed: same consultant refused with Mark arrived offered; another department needs explicit confirmation; patient-row lock |
| Imaging orders | DEFECT | Fixed: become `radiology_order`, billed once |
| Inpatient prescribing | MISSING (P1) | Done |
| Signer attribution on notes | DEFECT (P1) | Done: "Signed by <login>", consultant shown separately |
| Lab bench hides orders on closed visits | DEFECT (P1) | Fixed |
| Critical alerts silently capped | DEFECT (P1) | Fixed: grouped per order, nothing dropped |
| Last-admin lockout | DEFECT (P1) | Fixed: transaction-locked, re-checks the actor |
| Record numbers hard-coded to 2026 | DEFECT (P1) | Fixed: year taken from the record's own date; existing numbers unchanged |
| Double submissions | DEFECT | Fixed: shared SubmitButton (disabled and aria-busy while pending) on every server-action form |
| Teal accent, sidebar scrollbar | Requested | Done |

The full per-feature audit is in `docs/RF_HEALTH_PROJECT_AUDIT.md`. Statuses for items not listed above are as audited.

## C. Implementation

Feature branches merged into `claude/hms-gap-features`, each one built, then given a security review and a regression review, then fixed:

| Branch | Feature |
|---|---|
| gap-teal | Teal accent |
| gap-consent | Consent |
| gap-followup | Follow-ups |
| gap-specialty | Specialty master |
| gap-surgery, gap-surgery2 | Surgery |
| gap-templates | Specialty fields and no pre-fill |
| gap-booking | Booking and visit rules |
| gap-clinical | Imaging routing, inpatient prescribing, signer attribution |
| gap-labadmin | Lab bench, critical alerts, last-admin guard, numbering |
| gap-submit | Shared submit button |
| gap-accept | Cross-specialty acceptance tests |

An independent review of the merged branch then produced `fa4122c` and `a89712e`:

- Bill revision suffix: a void count that compared `bill_void` with itself.
- Printed discharge summary: lists investigations with their real status, and any not done reads NOT DONE.
- Booking reason: tied to its patient and kept out of URLs.
- Doctors no longer see a booking form they cannot submit.
- Round notes are refused on a closed stay.
- Round-note drafts are kept per doctor.
- Dashboard surgery counts link to the matching list.
- Spec fixes.

Across all of `main...HEAD`: 210 files changed, +18,871 / −2,473.

## D. Test results

Every run was on the disposable environment: schema `mig_test`, cloned from dev with 0006–0009 applied there only, served by a production build on port 3100 with `HMS_SKIP_MIGRATE=1`.

- `tsc --noEmit`: pass.
- `next build`: pass.
- **Full Playwright suite, run 2** (250 tests, including cross-specialty, roles and mobile layouts): **230 passed**, 14 failed, 2 skipped, 4 did not run (serial dependants of failures).
  - 13 of the failures were test bugs:
    - specs reusing seeded patients already booked earlier in the same run;
    - tests expecting a redirect where the app refuses in place;
    - a locator regex.
  - These were fixed in `a89712e`. Each affected spec was re-run on its own and passed.
  - The 14th, `lab-admin` "demoting the only admin", passed 6 of 6 times on its own. Its one failure was a redirect that stalled under load; the server response was correct.
  - **Not yet done:** one more uninterrupted full run of all 250 after these fixes (about 1.2 hours).
- **Cardiology acceptance test** (`tests/cross-specialty.spec.ts`): all pass.
  - An admin creates Cardiology in the UI, adds fields and a consultant.
  - The patient goes through registration with consent, booking and arrival.
  - The note asks for the Cardiology fields, which start empty and are required on signing.
  - Prescription, a lab test (to the lab), imaging (to Radiology) and a follow-up all work.
  - Surgery is unavailable until an admin enables it. Only a doctor records the decision.
  - The same journey passes for General Medicine, Paediatrics, Orthopaedics and Obstetrics & Gynaecology. Plan surgery is offered only for the last two.
- **Role permissions:** all 10 roles were checked on `/follow-ups`, `/surgeries`, `/surgeries/new` and `/masters/specialties`.
- **Tenant isolation:** not applicable (one hospital per deployment). Instead, RLS is on for every new table and anon/authenticated have no grants (verified by the dry run).

## E. Migrations 0006–0009

### Dry run

The dry run used a throwaway schema inside one transaction, which was rolled back. The real database was only read.

- **Runner view:** the migrator would apply exactly 0006, 0007, 0008 and 0009, in that order (journal `when` > latest applied `1791904254588`). The 6 applied migrations hash-check. 0000 and 0001 differ by CRLF only.
- **Fresh apply:** 0006 (5 statements), 0007 (10), 0008 (13) and 0009 (7) all succeed.
- **Re-apply:** every statement is either an expected no-op or idempotent. Nothing fails.
- **Constraint probes:** 26 probes, all as expected (foreign keys, CHECKs, partial uniques, the 4 seeded specialties with the agreed surgery flags, Cardiology defaults, case-insensitive unique name).
  - The probes caught two CHECKs in 0008 that let NULL through. Both were fixed in `0a30153` and re-verified.
- **Rollback in reverse order:** all 38 existing tables are identical afterwards (row counts and content checksums), every existing constraint and index is present, and no new table is left behind. Re-applying after the rollback succeeds.
- **Real database after the dry run:** unchanged (38 tables, 6 history rows).
- **Since then:** the migration files are unchanged since that dry run (verified with `git diff 0a30153 -- drizzle`).

### Exact changes (all additive; no existing table is altered or dropped)

| Migration | Change |
|---|---|
| 0006 | Table `patient_consent` (FKs to patient and app_user), index, RLS, revoke |
| 0007 | Table `follow_up` (FKs to patient, encounter, consultant, appointment, app_user), status CHECK, 4 indexes, 2 partial unique indexes (one open follow-up per visit; one per appointment), RLS, revoke |
| 0008 | Tables `surgery` (9 statuses, decision CHECKs, scheduled-only-if-fit, slot, review date, investigations, cancel reason) and `surgery_event` (history); 5 indexes; RLS and revoke on both |
| 0009 | Table `specialty` (name unique, case-insensitive too, `performs_surgery`, `active`, `template_fields` jsonb); seeds General Medicine and Paediatrics (non-surgical), Orthopaedics and O&G (surgical), plus any existing consultant department |

Full SQL is in `drizzle/0006…0009_*.sql`.

### Rollback limitations

- `drizzle/rollback/000N_*.down.sql` are run by hand only.
- Each one drops only its own tables, and that deletes the data recorded in them.
- Each history row may be deleted only when it is the newest applied migration.
- A rollback must go together with redeploying code from before the migration.

### Backup and recovery plan

1. Run `npm run db:backup` (or `db:backup:prod`). It skips tables that don't exist yet.
2. Apply with the migrator in one transaction (all pending migrations commit or roll back together).
3. Verify: 5 new tables, 10 history rows, the app's pages load.
4. On failure the transaction rolls back automatically.
5. After a commit, recover with the rollback files in reverse order, or restore the backup.

### Deployment order

The migrations go before or together with the code. Vercel never migrates from a request, so the new code fails against a database without these tables.

## F. Open defects and deferred items

**Deferred by owner decision (not implemented, and not claimed):**
- Prescriber attribution per drug.
- Prescription discontinue.
- A database constraint enforcing that a note is signed only once.
- Critical-value acknowledgement.
- Recording who ordered each radiology or lab order.

**Open defects (low):**
- A follow-up whose doctor's specialty was deactivated quietly picks another consultant when booked.
- The printed lab report's "Lab No" takes its year from print time (this predates this work).
- A manual Consultation bill line plus a later tariff can charge twice (billing rule, out of scope).
- Seeded demo notes now show "Signer not recorded" except for the doctor login's own patients. Needs your sign-off.

**Not verified:**
- Concurrency under real load.
- The final uninterrupted full run noted in D.

## G. Security summary

- Every new page calls `requirePageAccess` and every new action calls `authorize`, and both match `ACTION_ROLES`.
- Fitness decisions are refused for anyone but a doctor, admin included.
- IDs posted from forms are checked against the right patient.
- Writes are conditional and run inside transactions with locks; reviewers traced the locks and found no common deadlock.
- Nothing clinical is pre-filled.
- RLS is on and grants are revoked on every new table.
- No secrets are in the code or in this report.

## Approval requested

Apply migrations 0006–0009 to the **development** database, after a backup, then check the app against it. Production comes later, as a separate approval.

## H. Development database: applied 2026-10-14 (owner approved)

1. **Backup:** `npm run db:backup` → `backups/dev-2026-10-14T03-01-20` (1,710 rows, 36 tables; the 5 new tables were skipped as not present yet).
2. **Migration:** `npm run db:migrate` → "Migrations applied". History went from 6 to 10 rows; the latest `created_at` is 1791937680000 (0009).
3. **Verified in the database:**
   - The 5 new tables are present with RLS on.
   - The specialties are seeded as agreed: General Medicine and Paediatrics are non-surgical; Orthopaedics and Obstetrics & Gynaecology are surgical.
4. **App check:** the production build was served against the development database with `HMS_SKIP_MIGRATE=1`, using the read-only specs `smoke` and `layout`.
   - Result: **145 passed, 8 skipped, 0 failed**, at desktop 1440 px and phone 390 px.
   - The skips are detail-page checks, which skip themselves when the development data has no record to link to (for example, no surgery case exists yet).
5. **Clean-up:** the disposable `mig_test` schema was dropped and the local servers stopped.

**Production:** not touched. It needs a separate approval. The order is `npm run db:backup:prod`, then `npm run db:migrate:prod`, then the deploy.
