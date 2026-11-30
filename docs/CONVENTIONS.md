# Build Conventions — RF Hospital HMS Demo

Every screen in this codebase follows these. They exist so seven parallel
workstreams produce one coherent application rather than seven dialects.

## Non-negotiables from the brief

- **Forward-only.** No edit, reverse, void, or delete anywhere, except the
  owner-approved exceptions below: two bill corrections (void, and a reversal
  entry on a voided bill), a calendar event's correction by its owner (below)
  and two result corrections (a
  lab value corrected before release or amended after it, and a signed
  addendum to a radiology report). Records are created and move
  forward through their lifecycle. Some
  lifecycles end in a terminal state instead of completing (an appointment can be
  **cancelled** or a **no-show**; an OPD or casualty visit can be closed as
  **entered in error** or **left without being seen**; a bed cycles vacant →
  reserved/occupied → cleaning → vacant, or vacant → maintenance → vacant).
  Those are forward moves with a reason recorded, never an undo: a cancelled
  visit is rebooked as a new row.
- **Real sign-in, enforced.** `getCurrentUser()` (from `@/lib/auth`) is the
  signed-in user, backed by a server-side session. A role opens only the screens
  in its own menu (`canAccess` in `@/lib/access`, checked by the app shell), and
  **every server action that changes data starts with `await authorize([...roles])`**
  (the administrator passes, except the actions it is refused: below). Demo mode
  (Masters, Security) adds one-click profiles and the role switcher; the server
  refuses them when it is off.
- **Clinical records are authored by clinical roles only** (owner decision D-09,
  option B, P0-15; 19 and 21 Oct 2026). The administrator is refused every
  action in `ADMIN_REFUSED` (`@/lib/action-roles`): the `CLINICAL_ACTIONS`
  (36 at D-09, the consent and history actions since OD-2b, and since 13 Nov
  2026 a nurse's ward round note on a doctor's behalf and a doctor's
  confirmation of it, and since the Specialty EMR a visit's specialty change
  and a refraction; notes and addenda, orders and imaging orders, prescriptions, discharge,
  follow-ups, the change of treating consultant, every surgery action from
  planning to completion, the fitness decision included, sample collection,
  result entry, release, correction and amendment, radiology orders, study
  performed, reports and addenda, dispensing and drug mapping, OPD and ward
  vitals, nursing notes, casualty registration with its triage, MRD coding and
  visit closures) and the two bill corrections, `voidBill` and
  `reverseBillLine`. That list is the one source: each of those actions names
  itself to its role check, `await authorize(["doctor"], "addPrescription")`,
  which refuses the administrator as it refuses any role outside the list
  ("Your role does not allow that action."), before anything is read or
  written, and records the refusal (GAP-090); `canAct` hides those forms and
  buttons on every screen; `canAccess` closes a screen that only runs one of
  them (`/surgeries/new`, `/emergency/new`; a departure from option B's
  "canAccess unchanged", taken because each screen is only a form for a refused
  action (GAP-210, UI-11); accepted by the owner on 21 Oct 2026). The administrator keeps every other
  screen, the clinical ones read-only (`<ReadOnlyNotice>` from
  `@/components/read-only-notice` says so), the masters, users, audit and
  reports, and every other operational and financial action. No break-glass: a
  clinician who also administers has two logins. The one-click Administrator
  card stays (demo mode); its clinical screens are read-only.
- **Specialty EMR** (owner approval; Phases 1 to 3, migrations 0019 to 0021).
  - *Template versions.* Every note template carries a `version`; its content
    hash per version is in `src/lib/templates/versions.ts`, checked when the
    registry loads. A change to a template is a version bump that only adds
    fields (a key is never removed or renamed) and records the new hash. A
    signed note (consultation, ward round, a nurse's round note, discharge)
    stores the definition it was signed in (`clinical_template_version`,
    written in the signing transaction) and reads in it on every screen and
    print; a note from before 0019 (no stored definition) reads in version 1
    of its key, kept in code (`src/lib/templates/v1`, `firstVersionTemplate`;
    a template new since 0019 has no older version and reads in its current
    one). Every screen and print resolves a note's template through
    `noteTemplateOf`. The sign actions
    check template values on the server (`checkTemplateValues`): required
    fields, numbers within `min`/`max` (whole where `integer`), list values,
    lens powers (`format: "dioptre"`); keys the template does not have are
    dropped. New and changed clinical templates are drafts: their `$comment`
    says they must be reviewed by a qualified clinician before production use.
  - *Several specialties per consultant.* `consultant_specialty` holds a
    consultant's primary and additional specialties; `consultant.department`
    stays the primary's name. Booking lists a consultant under each active
    specialty and asks which when there are several (primary by default). An
    inactive consultant (`consultant.active`) is not offered or accepted for
    new bookings, visits, surgeries or hand-overs. Before a visit's first note
    a doctor may file it under another of its consultant's specialties
    (`changeVisitSpecialty`, audited, OPD visits only, the appointment
    following; refused once a note or a charge exists, or while the
    consultant is inactive). The consultation sign and the consultation
    charge are refused if the visit's specialty changed after they were drawn
    or priced. Surgery capability is any active specialty that performs
    surgery; a case is scheduled only while its surgeon is active and still
    practises the case's specialty. A consultant hand-over keeps the stay's
    specialty.
  - *Refraction.* The refractionist role (Refraction Queue only; a record
    opens from it, read as a nurse reads one, with prints but no History tab)
    and the doctor record a refraction (`recordRefraction`, one new row each
    time) on an outpatient eye clinic visit (a specialty writing its notes in
    the ophthalmology template); the eye consultation shows the latest at the
    top and copies it into the note only on a click. Migration 0021 adds
    Ophthalmology inactive (its template is a draft for clinical review); the
    demo seed turns it on. A hospital already holding a specialty of that name
    keeps it as it is, template key included.
  - *More specialty templates* (owner request, 30 Nov 2026). Migration 0036
    adds Cardiology, ENT, General Surgery and Dermatology to the Specialties
    master, each writing its notes in a draft template of its own
    (`src/lib/templates/<key>.json`; ENT and General Surgery perform surgery),
    inactive until a consultant of the specialty has reviewed its template,
    exactly as 0021 added Ophthalmology. The demo seed turns them on, with a
    consultant, a doctor login and a consultation tariff for each.
  - *Every clinical department its own template* (owner request, 30 Nov
    2026). Migration 0037 adds Neurology, Nephrology, Gastroenterology,
    Pulmonology, Endocrinology, Rheumatology, Medical Oncology, Psychiatry,
    Urology, Dental, Anaesthesiology and Physiotherapy the same way, inactive,
    each in a draft template of its own (Urology and Dental perform surgery).
    The demo seed turns them on, with two consultants, their doctor logins and
    a consultation tariff for each, and a second consultant for each of the
    four of 0036.
- **Need-to-know, stage 1** (owner decision D-10, option B, P0-16; 19 and 21
  Oct 2026). Three role lists in `@/lib/access`, used by the server and the
  screens alike:
  - Patient search (Ctrl+K, `/api/search`, which matches names, UHIDs and
    phone numbers) answers only `PATIENT_SEARCH_ROLES`: the front desk, doctor,
    billing and the administrator (the patient register's roles). Any other
    signed-in role gets 403 and nothing else, and the shell offers it no search
    box, no Ctrl+K and no Help entry for it (`canSearchPatients`). No rate
    limit (owner: not now).
  - A bill (`/print/bill/*`, provisional or final) prints for
    `BILL_PRINT_ROLES` only: billing, insurance and the administrator, not the
    front desk. The page starts with `requirePageAccess()` and `canAccess`
    decides, so any other role gets the No access screen and a refusal event
    (GAP-090), and a link to a bill is shown only where `canAccess` allows it
    (the patient record's Documents tab lists bills only to those roles).
  - **Stage 2: billing sees billing only** (owner, 13 Nov 2026, hospital
    feedback round 1). A prescription, discharge summary, lab report and
    imaging report (`/print/prescription/*`, `/print/discharge-summary/*`,
    `/print/lab-report/*`, `/print/radiology-report/*`) print for
    `CLINICAL_PRINT_ROLES`: every role but billing (insurance keeps them for
    claims). Each of the four pages starts with `requirePageAccess()`, so
    billing gets the No access screen and a refusal event, and the record's
    Documents tab lists only what `canAccess` lets the role print. For billing
    the record shows no Prescriptions, Investigations, Follow-ups or Surgeries
    tab (`RECORD_CLINICAL_TAB_ROLES`; their data is not read), no closure note
    on a visit, and no allergies or blood group (`CLINICAL_FLAG_ROLES`: the
    banner, the Overview's Clinical Flags, the quick view, and the summary API,
    which leaves them out), and the bill screen no Prescriptions panel. Billing
    (and the administrator, read-only) has a patient's Bills & Payments at
    `/billing/patient/<id>`. The consent forms print for their own roles
    (OD-14, B5).
  - The follow-up list shows a patient's mobile number under the name only to
    `FOLLOW_UP_PHONE_ROLES`: the front desk and the administrator (UI-36).
  - **The staff role sees no patient** (owner decision, 30 Nov 2026). `staff`
    (label "Staff") is a non-clinical employee's login: no menu of its own
    (`NAV_BY_ROLE.staff` is empty), so its menu is `SELF_SERVICE_NAV` (My
    Leave, where it lands; My Requests; Report a Fault; Department Requests)
    plus a module's screens while granted one. It is the one role in
    `NO_PATIENT_ROLES` (`@/lib/access`): `canAccess` refuses it a patient's
    record (which `OPEN_TO_ALL` opens to every other role) and every printed
    document but a module's own (the payslip, with Payroll), and it is in no
    patient list (search, consents, clinical prints and flags, alerts). Its
    actions are the ones every login runs, whose own rules decide (assets,
    leave, staff requests, maintenance, department requests), and Payroll's
    while granted it (it is not a clinical role). A role check that lists
    every role lists `staff` too (`tests/staff-role-rules.spec.ts`).
    `app_user.role` has no CHECK in SQL, so the role needed no migration. A
    department Head or Deputy with this role decides through the department
    request and staff request flows, as any Head does.
- **Corrections are audited.** A change to an existing record writes an
  `audit_log` row via `recordAudit()` from `@/lib/audit`: who, when, each field's
  old and new value, and a required reason. Clinical notes are never edited
  (add a signed addendum); bills are voided and reissued, never altered.
- **Owner-approved bill exceptions to forward-only.** Two, both billing role
  only (the administrator is refused both, D-09) and both audited in the same
  transaction as the change:
  - **Void** (`voidBill`): a final bill is voided with a reason from
    `VOID_REASONS`; it stays on record (`bill_void`), the visit reopens for
    billing and the next final bill is a revision (`…-R1`). It reopens **for
    billing only** (owner decision D-06, 19 Oct 2026; `@/lib/void-reopen`): a
    void corrects money, it does not reopen care. The visit keeps the
    `ended_at` its final bill stamped. Derived charges, manual lines,
    reversals and the revised bill go on, and the pharmacy may still issue
    the prescribed quantities (charged to the revised bill). Orders, imaging,
    prescriptions and follow-ups stay refused; Advise Admission is neither
    offered nor accepted on a visit that has ended (`canAdviseAdmission`), and
    `admitPatient` refuses an ended encounter ("This visit has ended (billed
    or voided); advise admission on a new visit."). OPD vitals are refused on
    an ended or billed visit too (owner decision 20 Oct 2026;
    `canRecordOpdVitals`): the nurse's queue and vitals screen offer no Record
    Vitals or Repeat Reading on it, and `recordOpdVitals` refuses it under the
    encounter row lock ("Not recorded. This visit has ended (billed or
    voided); record vitals on a new visit."). Ward vitals on a stay are
    unchanged (refused once the stay is discharged). The doctor's screens and
    the nurse's vitals screen say "This visit's bill was voided for
    correction; clinical work goes on a new visit."
  - **Reversal entry** (`reverseBillLine`, GAP-010): while a bill is voided
    (the visit not billed and at least one `bill_void` row on it), a wrong
    charge line is reversed with a reason from `REVERSAL_REASONS` and an
    optional note. The reversal is a NEW `bill_line` with the original's qty,
    amount and shares negated, named "Reversal of …", linked to the original
    by `bill_line_reversal` (reason, note, who, when). Nothing is deleted or
    edited; both lines stay visible on the screen and the printed bill, and
    every total (the revised bill, the payer share and claim, worklists,
    revenue) is a sum of the lines, so it is net. One full reversal per line;
    a reversal is never reversed; never on a billed visit. A reversed derived
    charge stays posted in the ledger and is not derived again: a corrected
    charge goes on as a manual line.
- **Appointments became the Calendar** (hospital feedback step 2, owner
  decision 17 Nov 2026). Patients are not booked ahead: they come in person
  and join the OPD queue (Register, Book OPD Visit, OPD Queue); a patient who
  phoned ahead does not jump it. The Appointments screens and their actions
  are gone (`/appointments` redirects to `/calendar`); the `appointment` rows
  already on file are kept unchanged and read on the patient record only (the
  Visits tab, the quick view, the summary API, the audit log). `/calendar` is
  each doctor's schedule of NON-patient events (`calendar_event`, 0022:
  meeting, surgery block, leave, rounds, other; rules in `@/lib/calendar`): a
  doctor adds, corrects and cancels events on their own calendar only, the
  administrator on anyone's (not clinical, so not in `ADMIN_REFUSED`), the
  front desk reads every calendar; the owner is checked in the action, not
  only on screen. An event is cancelled with a reason, never deleted; a
  correction changes it in place; each create, correction and cancellation
  writes an `audit_log` row in its transaction. A doctor's event covering now
  is shown as their status on Book OPD Visit and the OPD Queue ("In a meeting
  until 3:30 pm"), informational only. A follow-up is attended by itself once
  the patient has a later OPD visit with the same consultant (read, never
  written; `@/lib/follow-up`).
- **Discharge summaries: Draft, Sign, Discharge** (hospital feedback step 3,
  owner decision 17 Nov 2026; migration 0023, rules in `@/lib/discharge`).
  A stay has one `discharge_summary` (structured fields, its take-home
  medicines in `discharge_medication`). A doctor saves it as a draft at any
  time during the stay (`saveDischargeSummaryDraft`; the draft is updated in
  place and its medicines replaced as a set, each save audited with the
  fields it changed; saving never discharges) and signs it as last saved
  (`signDischargeSummary`), which locks it: a correction is a signed
  `discharge_summary_addendum` with a reason (`addDischargeSummaryAddendum`).
  `dischargePatient` refuses a stay whose summary is not signed, under the
  stay's row lock, and takes its discharge type from it (written on the
  admission as its label, with an audit row). All three are doctor actions in
  `CLINICAL_ACTIONS`. The first opening of the signed summary's print by a
  `CLINICAL_PRINT_ROLES` role records who and when and moves it to printed
  (one write, audited). Discharge types are Normal, On request, LAMA,
  Referred, Absconded and Death (a death needs its time and both causes,
  CHECKed); older free-text types on the admission read through
  `dischargeTypeLabel`. A stay discharged before 0023 keeps its summary as a
  signed clinical note, read and printed as before. `/summaries` (doctor,
  medical records, administrator) lists every stay's summary, current
  inpatients first; nurses print them from the ward chart and the record.
  `/print/ipd-summary/<admission>` is a live inpatient summary assembled from
  the chart when printed (released results only; nothing stored or signed).
- **Leave management** (hospital feedback step 5d, owner approval 18 Nov
  2026; migration 0027, rules in `@/lib/leave`, actions in
  `src/app/actions/leave.ts`). My Leave (`/leave`, with Awaiting My Approval
  and the Team Calendar under it) is a **self-service screen**:
  `SELF_SERVICE_NAV` in `@/lib/access` puts it in every login's menu
  (`navFor`) and `canAccess` opens it to every role; what it shows comes from
  the login's own staff record, and a request's page opens only for the staff
  member, the applicant, their reporting manager and the approvers. Staff
  Leave (`/staff-leave`, every request and the balances) is the Leave module's
  (`MODULE_NAV`). Leave types are a Masters list (administrator). Days are
  calendar days inclusive (a half day is 0.5, single day only), within one
  calendar year; overlapping pending or approved leave is refused; a type with
  a balance is refused beyond it (Leave without pay has none). The reporting
  manager's enabled login decides, else the administrator; the administrator
  and a Leave-granted login may decide any; nobody decides their own.
  Approving deducts the balance (never below nought, a CHECK) and, for a
  doctor, writes a Leave event on their Calendar in the same transaction;
  cancelling (pending, or approved before its first day) restores the balance
  and cancels that event, which the Calendar does not correct or cancel on its
  own. Applied, approved, rejected, cancelled, balance adjusted and leave type
  changed are each audited in their transaction.
- **Approval requests** (hospital feedback step 5e, owner approval 18 Nov
  2026, "up the chain with limits"; migration 0028, rules in
  `@/lib/requests`, reads in `@/lib/request-data`, actions in
  `src/app/actions/requests.ts`). My Requests (`/requests`, with Awaiting My
  Approval and each request's page under it) is a self-service screen
  (`SELF_SERVICE_NAV`); All Requests (`/staff-requests`) is the Requests
  module's (`MODULE_NAV`; it reads, it does not decide); Approval Limits
  (`/staff/approval-limits`, `staff.approval_limit`, whole rupees, null = no
  authority to finalise) is the administrator's. A login with an active
  staff record raises a Purchase (amount at least ₹1), an Asset transfer
  (asset, receiving department, reason) or Other (optional amount). It goes
  up `staff.reports_to`, skipping a manager who has left, has no login or
  whose login is disabled, to the administrator when the line runs out. A
  manager approves (final when their limit covers the amount; a request with
  no amount is final only with the administrator), rejects or returns it
  (comment required); the administrator decides at any step and is always
  final; nobody decides their own. A returned request is edited and
  resubmitted from the first manager; the raiser withdraws while returned or
  before the first approval. Every step is an `approval_request_step` row and
  an audit row, in the transition's transaction, guarded on status, the
  manager waited for and the approvals so far. A finally approved Asset
  transfer opens the 5b transfer already approved (5b's rules re-checked
  under the asset's lock) and links it. A request page opens only for the
  raiser, the manager it waits for, anyone who acted on it, the
  administrator and Requests-granted logins.
- **Staff and payroll** (hospital feedback step 5f, owner approval 18 Nov
  2026; migration 0029, rules in `@/lib/payroll`, the register's lines in
  `@/lib/payroll-register` (shared with the seed), reads in
  `@/lib/payroll-data`, actions in `src/app/actions/payroll.ts`). Payroll
  (`/payroll`, `MODULE_NAV`) is the administrator's and a Payroll-granted
  login's, never a clinical role's (`hasModule`; the actions' role check
  already leaves the clinical roles out). The payslip print
  (`/print/payslip/<line>`) opens as the module's screens do
  (`MODULE_PRINTS`); the register's CSV (`/payroll/<month>/csv`, a route
  handler, hand-written CSV) checks `hasModule` itself, is never cached and
  audits each export. Deductions are amounts Accounts enters: nothing
  calculates PF, ESI, professional tax or TDS. A `salary_structure` runs from
  its effective date (a raise is a new row; one is corrected in place only
  until a finalised month paid from it). A month is generated once
  (`payroll_month_month_unique`), never before it begins: a `payroll_line`
  per staff member working in it, the person and the structure in force on
  the month's first day copied on (a new joiner: the first structure within
  the month; none: "structure not set", every amount nought, not paid). Days
  payable = days in the month less days not employed less approved leave
  without pay (a leave type with no balance) on the days employed; earnings
  pro rata, rounded to the rupee (half up) and shared by largest remainder;
  fixed deductions in full; net pay never below nought (the rest is
  `unrecovered`, shown). A draft is generated again only while no line has
  an adjustment; `payroll_adjustment` (arrears, bonus, extra deduction, with
  a reason; an extra deduction at most the net pay) recomputes its line;
  finalising (guarded on status = 'draft') locks the month, and a later
  correction is an adjustment in a later month. Structure created and
  corrected (every amount), month generated, generated again and finalised,
  adjustment added, payslip printed and CSV exported are each audited in
  their transaction; the Audit Log shows payroll rows (`PAYROLL_ENTITIES`)
  only to a viewer who may open Payroll.
- **Former follow-up exception (retired 17 Nov 2026).** Until appointments
  were retired, one move was made by the front desk's booking and audited in
  the same transaction: a follow-up marked
  **Attended** at arrival whose visit was then closed as **entered in error**
  or **left without being seen** (the review never happened) is booked again
  on a new appointment (`linkFollowUp`, part of `bookAppointment`), and the
  SAME follow-up moves from Attended back to **Booked**. The `follow_up` audit
  row names the closed visit (department, time, closure) and its reason, with
  the appointment and status changes. Only in that case: an Attended follow-up
  whose visit was not closed that way never moves back. Until it is booked
  again it can also be cancelled, with a reason (`cancelFollowUp`).
- **Transfers during a stay (GAP-005, owner decision).** Each audited in the
  same transaction, with its history kept (`transferBed`, `changeConsultant`;
  rules in `@/lib/transfers`):
  - **Bed move** (nurse or front desk): an admitted patient goes to a vacant
    bed in any ward, with a reason from `BED_TRANSFER_REASONS` and an optional
    note. The open `bed_occupancy` is closed and a new one opens at the same
    instant; the old bed goes to Cleaning (as at discharge), the new one to
    Occupied; `bed_transfer` keeps why, who and when. Never on a discharged
    stay, never into a bed that is not vacant, and a move sent twice moves the
    patient once.
  - **Treating consultant** (doctor): `encounter.consultant_id` (the one
    field of a stay that is updated in place) moves to another consultant of
    an active specialty, with a reason from `CONSULTANT_CHANGE_REASONS`;
    `consultant_transfer` keeps who it was before, and the OPD activity report
    keeps the visit with the consultant who saw it. The visit's department
    (the specialty admitted under) does not change. Only on an open stay; a
    change sent twice changes it once. A document names the consultant as of
    its own time (`consultantAsOf` in `@/lib/stay-movements`): a prescription
    as of its note, a lab or imaging report's referring consultant as of its
    order; a change never re-attributes what was already issued.
  - **Room rent never gains a day from a move**: the stay is counted in 24-hour
    blocks from admission (`bedDays`), each charged at the ward where the
    patient spent most of that block (a tie goes to the tied ward occupied
    latest in the block, which in a two-ward block is the ward occupied at its
    end; `@/lib/room-rent`). Bed-day postings stay keyed by the stay's first
    occupancy, and a posted block is never priced again, so a block still
    running on an open stay is shown on the running bill but posted only once
    its 24 hours are up or the patient is discharged.
- **Owner-approved result-correction exceptions to forward-only (GAP-008).**
  Two, each made under the order's row lock (SELECT ... FOR UPDATE) and
  audited in the same transaction as the change; the rules are in
  `@/lib/result-corrections`. Nothing is deleted.
  - **Lab correction and amendment** (`correctLabResult`, `amendLabResult`,
    lab role): before release, an entered value is corrected with a reason
    from `LAB_CORRECTION_REASONS` and an optional note; after release, a
    released value is amended the same way. The value in force stays on
    `lab_result` with its flag recomputed (a value that becomes critical is a
    critical alert from that moment); every change writes a
    `lab_result_revision` row (old and new value and flag, stage, reason, who,
    when). The values pass the rules of first entry (no defaults, choices from
    their list, numbers that are numbers) and must really change; a value on
    record is never removed. An amendment sets the order's amended marker
    (`lab_order.amended_at`/`amended_by`): every screen and the printed report
    then say "Amended" and show the value in force with the value first
    released, and the ordering doctor (the visit's consultant) is alerted in
    the header bell for 48 hours (who has viewed it is not tracked). A
    correction before release is never an amendment: nobody outside the
    laboratory saw that value. A correction is refused once the report is
    released (amend instead), an amendment before it.
  - **Radiology addendum** (`addRadiologyAddendum`, radiology role): a signed
    report's text never changes. A signed, dated `radiology_addendum` with a
    reason from `ADDENDUM_REASONS`, its text and the signing radiologist
    (chosen as for the report) is shown beneath the original on the radiology
    screens, the doctor's screens, the patient record and the print, and the
    doctor is alerted as above. Refused on a study with no signed report.
  - Both forms post `basis`, the count of changes (or addenda) they were
    drawn on: a double submission writes one row ("Already recorded"), and a
    form drawn before someone else's change saves nothing.
- **A lab report is captioned by fact** (owner decision D-03, option A, 19 Oct
  2026; `@/lib/lab-attribution`). The printed report names the releasing login
  over "Released by · Laboratory"; "Reporting Pathologist" is printed only for
  a releaser linked to a consultant, which no lab or administrator login can
  be yet (`saveUser` links doctor logins only; D-03 B will link lab logins to
  a pathology consultant). The result screen and the print name the login that
  entered the results ("Entered by", the `entered_by` of the first entry; a
  row a correction adds is named by its change on the result screen; the
  print lists only amendments after release, so a correction before release
  is not attributed there). The caption wording is with the owner's advisers
  and is written only in that module. Who may release is unchanged (D-03 C
  not approved), and so is the print footer (D-40).
- **Security events are audited.** Sign-ins, sign-outs, user and role changes,
  passwords set or changed, demo mode, Reset Demo and every masters save write
  a `security_event` row via `recordSecurityEvent()` from `@/lib/security-log`,
  in the same transaction as the change, never with a password or a hash.
  A signed-in user refused a screen (`requirePageAccess` or the shell) or an
  action (`authorize`) is recorded too (GAP-090), once per login and target a
  minute; signed-out requests are not. Switching demo mode off ends every
  one-click session in the same transaction (GAP-088), and a one-click
  sign-in re-reads demo mode under the same row lock as its session starts.
- **Bill numbers belong to final bills (GAP-066).** Before a visit is billed
  (and while a voided bill awaits its revision) `/print/bill` prints a
  PROVISIONAL BILL with no bill number, and the claim screen shows none.
- **Sign-in lock.** Five unsuccessful password attempts for one username in
  15 minutes lock it (`@/lib/sign-in-lock`, counted in `@/lib/sign-in-throttle`
  under an advisory lock, so parallel guesses cannot pass the limit). The
  current-password check on My Account counts towards the same lock. An
  administrator's new password, or "Clear sign-in lock" in Users & Roles,
  clears it ("Clear sign-in lock" on a login that is not locked changes
  nothing). An attempt that cannot be counted is refused unchecked ("try
  again shortly"); only a missing `sign_in_failure` table (SQLSTATE 42P01)
  lets sign-in through without the lock.
- **Pages that only run one action** (`/surgeries/new`, `/calendar/new`,
  `/emergency/new`) open for exactly the roles of that action (`ACTION_SCREENS`
  in `@/lib/access`, by `canAct`: `ACTION_ROLES`, and the administrator unless
  the action is in `ADMIN_REFUSED`). A link to another module's screen is
  shown only when `canAccess` allows it. Route ids are read with `parseId`
  (`@/lib/ids`): an id outside the integer range is not found, not an error.
  `tests/access-matrix.spec.ts` holds every screen, document, API route and
  server action to these rules for every role (and signed out), and every
  action to `authorize([...])` as its first statement, copied exactly in
  `ACTION_ROLES` and naming itself exactly when it is in `ADMIN_REFUSED` (the
  administrator refused those, with one refusal event each): a new screen or
  action is covered the day it is added.
- **Safe by default.** Reset Demo, auto-seeding and non-Secure cookies need an
  explicit environment flag (`@/lib/deployment`); no password is ever written
  in the code (seeded logins use `HMS_SEED_PASSWORD`).
- **The public demo** (`HMS_PUBLIC_DEMO=1`, owner decision 14 Nov 2026; see
  README, Public demo). The nightly `GET /api/cron/reset-demo` is the one
  route that answers without a session (it needs `CRON_SECRET` as its bearer)
  and runs the same reset as the button (`resetDemoData`, `@/lib/demo-reset`).
  The actions that could take the demo away from its visitors (`saveUser`,
  `changePassword`, `saveSecurity`, `saveHospitalProfile`, `clearSignInLock`,
  and the manual `resetDemo`) call `refuseOnPublicDemo` (`@/lib/public-demo`)
  straight after their role check (each refusal is a "Refused on the public
  demo" security event, merged per login and action a minute like every
  refusal, GAP-090); their screens show the form disabled
  under `<PublicDemoLockNotice>`. A new action that could lock visitors out
  joins that list. Screens show a request's address masked and its browser
  summarised (`@/lib/request-display`); what is stored is unchanged.
- **No dead ends.** Every clickable element does something. No "coming soon",
  no placeholder copy, no screen that renders nothing on the happy path.
- **Do not build:** audit logs, permission checks, duplicate detection, locking,
  CSV import, dashboards, settings screens, validation beyond `required`. If the journey seems to need one,
  stop and report rather than building it. Owner exception (19 and 21 Oct
  2026): the permission checks of D-09 (`ADMIN_REFUSED` in
  `@/lib/action-roles`) and of D-10 stage 1 (`PATIENT_SEARCH_ROLES`,
  `BILL_PRINT_ROLES`, `FOLLOW_UP_PHONE_ROLES` in `@/lib/access`) are approved
  and kept as code-level lists; anything further (per-document print lists, a
  view and print log, a permissions screen) still needs the owner first.
- **Never invent data.** Realistic Indian names, plausible rates. No "Test
  Patient 1", no lorem ipsum.

## Stack facts

- Next.js 16 App Router, React 19, **server components by default**.
- Mutations are **server actions** in `src/app/actions/*.ts` (`"use server"`),
  not API routes. Follow with `revalidatePath(...)` then `redirect(...)`.
  On success, call `await flash("Patient registered successfully.")` from
  `@/lib/flash` just before the redirect; the shell shows it once as a toast.
  Validation exits and refusals keep their on-page messages instead.
  Errors and warnings stay until dismissed or until you leave the screen that
  raised them. They sit on a tinted ground; a success or info toast leaves
  after five seconds, paused while hovered or focused (UI-10). A toast that
  stays is dismissed with its own Dismiss button (or Escape while focus is
  inside it); the screen that raised it is the path it was shown on, after any
  redirect, so a new path removes it and a new query string on the same path
  keeps it. The same message again replaces it; dismissing the focused toast
  moves focus to the next toast or back to `#main-content`. Every toast takes the pointer (a click on
  it never presses what it covers), and the stack sits clear of a sticky
  action bar at every width (mark a new sticky bar `data-sticky-action-bar`,
  as `NoteActionBar` does) and beneath any open dialog (`aria-modal="true"`).
  While a toast that stays is shown, the page gains room at its end for the
  stack (`--toast-stack-clear`), so the last control can be scrolled clear of
  it. Errors are each a `role="alert"`; every other toast is read out through
  one always-mounted `role="status"` region beside them.
- **Choices start empty.** Where the user must decide (a reason, a ward, a
  role, a category, a payer's terms), a select opens on a disabled option
  that names what to pick ("Choose a payer…", "Choose a reason…"; owner
  decision D7 A, not a bare "Choose…") and stays `required`; nothing is
  chosen for them (UI-14).
  Not yet converted: Book OPD Visit's walk-in 'Billed to' (Cash pre-selected) and the bed page's 'Reserve for an admission' (the first waiting request pre-selected), both approved to start empty in the tidy-up release (owner decision D14). The bed maintenance reason ("Choose a reason…") and the admission type ("Choose a type…") start empty since Wave 4.
  **Amounts start empty too** (owner decision D-17, GAP-071): the insurance
  Estimate, Amount approved, Settled and Disallowed carry no value; each is
  `required`, and a button whose outcome uses none of them is `formNoValidate`
  (Approve in Full, Payer Raised Query, Record Rejection). A suggested figure
  is offered beside the field with a one-click "Use", never filled in. Not
  yet decided: the admission advance (GAP-073).
- **Prints go back where they came from.** The print toolbar's back link
  returns to the screen that opened the document (noted by the shell in the
  tab's sessionStorage and checked by `inAppReturnPath` from
  `@/lib/return-path` and by `canAccess` for the signed-in role; never read
  from the print's address; forgotten on sign-out and on switching user),
  else "/". A print page exports its tab title with the document and its
  number, never the patient's name (UI-12).
- **A form that writes a new record carries a one-time token** (GAP-057,
  migration 0016, `form_submission`). Put `<SubmissionToken />` from
  `@/components/submission-token` (a server component: a fresh random token
  per render) inside the form. In the action, read it with
  `submissionOf(fd, "actionName", user.id)` and claim it with
  `claimSubmission(tx, sent)` inside the transaction that writes, after the
  locks and refusals and just before the first write, with the transaction
  wrapped in `sentOnce(back, ...)` (all from `@/lib/submission`). The same
  rendered form sent twice, back to back or at the same moment, then writes
  once, and the second answer is "Already recorded: this form was sent once
  already." A refusal or an error rolls the claim back, so the form can be sent
  again. Where a path writes nothing because this form already moved the
  record on, check `alreadySubmitted(sent)` and answer with `alreadySent(back)`
  instead of the success message. A post without a token behaves as before.
  Every success must re-render the form (a redirect or a revalidated page), so
  the next entry on the same screen gets a new token. Used tokens are purged
  after 30 days by the claims themselves.
- **Enter never submits a consequential form** (owner decision, 20 Oct 2026).
  Enter in a one-line field presses the form's first submit button. A form
  whose buttons decide something (sign, approve, settle, admit, discharge,
  correct, close, reverse, issue, receive, charge, book, cancel, move) opens
  on `<NoImplicitSubmit />` from
  `@/components/no-implicit-submit`, FIRST among its submit buttons, so Enter
  sends nothing and only a click submits. It is two things: a disabled default
  button, which stops Enter in text-type fields (text, number, tel and the
  like) even before the page's script loads; and, once it has, a keydown
  handler on the form for the fields the browser passes a disabled default
  button over (date, time and datetime-local fields, radio buttons and
  checkboxes, where Enter would press the first enabled button). Without
  JavaScript only text-type fields are covered. Enter in a textarea still
  starts a new line, and Enter on a button still presses it.
  `tests/no-implicit-submit.spec.ts` reads every form in the source,
  including fields a local or imported helper renders in place
  (`{slotFields({...})}`, `{fields}`, `{rows.map(row)}`):
  a form with a one-line field must be guarded if its action is in
  `CONSEQUENTIAL`, and a new action posted from such a form fails until it is
  listed there or in `ENTER_SUBMITS`. `tests/enter-guard.spec.ts` presses
  Enter in each guarded form, date fields and radio buttons included.
  Guarded (`GUARDED` in the spec, 19 forms then; 30 with the consents,
  the nurse's round note and Save Refraction): the 13 of the first 20 Oct
  list (pre-authorisation decision, claim outcome, admission, bed move,
  change of consultant, lab correction and amendment, close visit, reverse
  charge, dispense, ward indent issue, cancel follow-up, surgery decision,
  reschedule surgery), the consultation note, and the five the owner added
  later that day: Complete Discharge, the signed ward round note, Schedule
  Surgery, Receive Batch and Add Charge.
- **One open casualty arrival per patient** (GAP-023): under the patient's row
  lock, `registerCasualtyArrival` refuses a new arrival while the patient has
  one still to be seen and not closed (`openCasualtyArrival` in
  `@/lib/casualty`), and the board opens on the existing arrival.
- Data access is Drizzle + Postgres (Supabase), imported from `@/lib/db`.
  Every query is **async**: `await db.select()...`. One row:
  `.then(first)` (row or undefined); an `INSERT ... RETURNING` row:
  `.then(one)`. Cast aggregates, e.g. `count(*)::int`, and use `ilike` for
  case-insensitive search.
- Put `export const dynamic = "force-dynamic";` at the top of every page. The
  database changes constantly during a demo; nothing may be statically cached.
- Tailwind v4. Design tokens are CSS variables in `globals.css` surfaced as
  utilities: `bg-accent`, `text-ink-3`, `border-line`, `bg-ok-soft`, etc.

## Writing a migration

Hand-written SQL stays the norm. `npm run db:generate` (drizzle-kit) is used
only to draft: it writes the SQL file, its journal entry (dated now, after
every earlier one; the migrator skips an entry dated before the newest one
applied) and its snapshot together. The latest snapshot,
`drizzle/meta/0037_snapshot.json`, describes the schema after 0037, so
generate on an unchanged `schema.ts` finds no changes (G-11; 0017 itself was
written by hand under OD-17 and its snapshot generated afterwards; 0018 to
0032 and 0034 to 0037, were started from generate; 0036 and 0037 are data
only, from `--custom`).

- **Start every migration with generate**, never by writing a journal entry or
  a snapshot by hand, and never edit a snapshot afterwards.
  - Schema change (a table or column in `schema.ts`, which is frozen: report
    the change first, see below): run
    `npm run db:generate -- --name <what>`, then rewrite the SQL it drafted.
    Keep the snapshot it wrote.
  - SQL-only change (an index, a CHECK, a data fix): run
    `npm run db:generate -- --custom --name <what>`. It writes an empty SQL
    file and copies the latest snapshot, which is right because `schema.ts`
    did not change. Then write the SQL.
- **Review everything generate drafts.** It knows only what `schema.ts`
  declares: tables, columns, primary and foreign keys and plain unique
  constraints. The CHECKs (100 as of 0017, 103 as of 0018, 116 as of 0021, 120 as of 0022, 127 as of 0023, 136 as of 0024, 145 as of 0025, 158 as of 0026, 171 as of 0027, 192 as of 0028, 210 as of 0029, 236 as of 0030, 243 as of 0031, 249 as of 0032, 277 as of 0033, 292 as of 0034, 303 as of 0035 to 0037), the indexes (94 as of 0017 and 0018, 98 as of 0021, 99 as of 0022, 101 as of 0023, 107 as of 0024, 111 as of 0025, 116 as of 0026, 119 as of 0027, 125 as of 0028, 128 as of 0029, 136 as of 0030 and 0031, 138 as of 0032, 147 as of 0033, 150 as of 0034, 154 as of 0035 to 0037,
  partial, unique and expression ones among them), RLS and the REVOKEs live
  only in the SQL files (tooling report TL-I1), so generate never writes
  them, nor IF NOT EXISTS, nor a `DO $$` guard around an `ADD CONSTRAINT`.
  Some keys differ too. 0017's two composite UNIQUEs
  (`general_consent_id_patient_id_unique`,
  `procedure_consent_id_patient_surgery_unique`), its two composite foreign
  keys (`general_consent_supersedes_same_patient_fk`,
  `procedure_consent_supersedes_same_case_fk`) and its guarded
  `procedure_consent_surgery_patient_fk` live only in SQL. The
  `medication_history_revision` foreign key is named
  `medication_history_revision_medication_fk` in the database, but the
  snapshot records it as
  `medication_history_revision_medication_id_medication_history_id_fk`, a
  66-character name past the 63 Postgres keeps, so it was never created.
  Generate drafts DROP and ALTER by the snapshot's names and never knows the
  SQL-only keys, so rewrite by hand any draft that drops or alters one of
  these keys or their columns (`tests/migration-snapshot.spec.ts` lists them,
  so a new mismatch fails there).
  Add by hand what the change needs, `IF NOT EXISTS` (or the guard) so the
  file can run again, and a header comment saying what changes and why. Add
  `drizzle/rollback/<tag>.down.sql`, as every migration since 0006 has. Never
  adopt an introspected snapshot (`drizzle-kit pull`): it holds those
  SQL-only objects, and the next generate would propose turning RLS off and
  dropping them.
- **Every new table enables RLS and revokes Supabase's public API roles**, in
  the same file, after its `CREATE TABLE`, with one sequence line for each
  serial or identity column (also one added later with `ADD COLUMN`, or made
  an identity with `ALTER COLUMN ... ADD GENERATED ... AS IDENTITY`):

  ```sql
  ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
  REVOKE ALL ON TABLE "t" FROM anon, authenticated;--> statement-breakpoint
  REVOKE ALL ON SEQUENCE "t_id_seq" FROM anon, authenticated;
  ```

  Never grant anything to `anon`, `authenticated` or `public`, and never
  disable RLS. The 37 tables of `0000_baseline` are the one exemption, closed
  by 0001. The 23 tables 0003 to 0017 added are each closed in their own
  file, as are the three of the Specialty EMR (0019 `clinical_template_version`,
  0020 `consultant_specialty`, 0021 `refraction`), the Calendar's
  (0022 `calendar_event`) and the Summaries' three (0023
  `discharge_summary`, `discharge_medication`, `discharge_summary_addendum`) and the
  medicine requests' three (0024 `medicine_request`, `ward_stock`, `ward_stock_use`) and the
  administration foundation's three (0025 `department`, `staff`, `module_access_grant`) and the
  assets' three (0026 `asset`, `asset_condition_change`, `asset_transfer`) and the
  leave management's three (0027 `leave_type`, `leave_balance`, `leave_request`) and the
  approval requests' two (0028 `approval_request`, `approval_request_step`; 0028
  also adds the nullable `staff.approval_limit` with its CHECK, in its `ADD COLUMN`) and
  payroll's four (0029 `salary_structure`, `payroll_month`, `payroll_line`, `payroll_adjustment`) and
  billing payments' five (0030 `document_counter`, `receipt`, `refund`, `discount_request`, `bill_discount`) and
  the Aadhaar side table (0031 `patient_identity`) and
  the medication administration record's two (0032 `medication_administration`, `medication_stop`) and
  the operations modules' five (0033 `maintenance_plan`, `maintenance_ticket`, `maintenance_event`,
  `department_request`, `department_request_step`) and
  the background jobs' three (0034 `job_run`, `job_alert`, `bed_census_snapshot`) and
  the AI assistants' two (0035 `ai_setting`, `ai_suggestion`).
- **A migration creates only tables (`CREATE TABLE name (...)`) and
  indexes.** Every other kind of object is refused by the check until it is
  extended to cover that kind: `CREATE TABLE ... AS`, `SELECT ... INTO`,
  `PARTITION OF`, views and materialized views (a view runs as its owner, so
  RLS does not protect the rows it shows), sequences, functions, procedures,
  types and the rest, and dynamic SQL (`EXECUTE`, as in a `DO` block), whose
  statement the check cannot read. A `DO $$` guard that only checks
  `pg_constraint` and adds a constraint (as in 0012, 0015 and 0017) creates
  nothing and passes. If a change needs another kind, close it in the same
  file (`REVOKE ALL ON ... FROM anon, authenticated`; for a function or
  procedure, `REVOKE EXECUTE ON FUNCTION ... FROM public, anon,
  authenticated`) and extend `tests/migration-rls.spec.ts` to check that
  kind, in the same change.
- **Never edit or re-save an applied migration**: its recorded hash depends on
  its exact bytes, line endings included (HMIS-157). Correct it with a new one.
- **The tests hold this.** `tests/migration-snapshot.spec.ts` runs generate on
  a scratch copy and expects "No schema changes" (so the committed snapshot
  matches `schema.ts`), and checks the journal, the snapshot chain and that
  the CHECKs and indexes stay out of the snapshot.
  `tests/migration-rls.spec.ts` checks the RLS and REVOKE lines of every table
  and refuses every object of a kind it does not cover.
- **Owner prerequisite (D-11 A).** Supabase's default privileges still give
  `anon` and `authenticated` full rights on every new table, sequence and
  function in `public` (HMIS-154). Before a migration drafted with generate is
  applied anywhere, the owner revokes those default privileges (tables,
  sequences and functions) in the Supabase dashboard (or turns the Data API
  off for `public`). The per-table lines above stay required after that.

## Shared modules — import, never re-implement

| Need | Import from |
|---|---|
| Tables, buttons, inputs, badges, panels | `@/components/ui/*` |
| Patient identity strip | `@/components/patient-header` |
| Printed letterhead, signature block | `@/components/print-layout` |
| Clinical note form / read-only view | `@/components/template-form`, `@/components/template-view` |
| Template JSON loader | `@/lib/templates` |
| Money formatting + payer split maths | `@/lib/money` |
| Dates, `cn`, age/sex | `@/lib/utils` |
| Statuses, wards, payers | `@/lib/constants` |
| Specialties (departments): list, note template, performs surgery | `@/lib/specialties` (a database master; never list specialty names in code) |
| A consultant's specialties (primary and additional), active consultants | `@/lib/consultant-specialties` (never `consultant.department` alone) |
| A signed note's stored template definition | `@/lib/template-versions` (`storedTemplates`, `noteTemplateOf`) |
| Refraction values, checks and the note prefill | `@/lib/refraction` (pure), `@/lib/refraction-data` (reads) |
| Role labels (the frozen ones, the refractionist and staff) | `@/lib/role-labels` |

`src/lib/constants.ts`, `src/lib/db/schema.ts`, `src/lib/money.ts` and
`src/components/ui/*` are **frozen**. If your screen genuinely needs a change
there, report it instead of editing — someone else is building against the same
file right now.

## Money and time

- **Every rupee amount is an integer.** No paise, no floats. Format with
  `inr()` from `@/lib/money`. Right-align money in tables via `<TD numeric>`.
- Every timestamp is a JS `Date` (stored as epoch ms). Format with `fmtDate`,
  `fmtDateTime`, `fmtTime`.

## Status strings

Never hardcode a status literal. Import `ENCOUNTER_STATUS` from
`@/lib/constants` and render with `<StatusBadge status={...} />`. The lifecycle
is: `waiting → vitals_done → in_consultation → consulted → admission_advised →
admitted → discharged → billed`.

An OPD or casualty visit may instead end in one of two terminal closures,
`entered_in_error` or `left_unseen`, each with a fixed reason, its author, time
and an audit row (`closeVisit`; the rules are in `@/lib/visit-closure`). They
are not stages of `ENCOUNTER_STATUS_ORDER`: a closed visit is never "before" or
"past" any stage, so leave it out (`isClosedVisit`) before comparing positions,
and leave it out of every queue, board, worklist and count of active or seen
visits.

## Visual rules (RF Health design system)

All colours, type and elevation are tokens in `globals.css`; never hardcode a
palette on a page. Shared pieces carry the look, so a page built from them is
on-brand by default.

- **Palette.** Navy (`rail`) is structure: the sidebar only (its active item
  and focus use the light teal `rail-accent`). Healthcare teal #0F766E
  (`accent`) is for primary actions, links, focus and selection, and is never a
  status. White, gray and slate are structural. Status colours carry meaning
  and nothing else: **ok green, info navy, warn amber, critical red, done
  graphite**, plus housekeeping cyan (`clean`) on the bed board only
  (`<Badge tone>` / `<StatusBadge>`). No other blue anywhere: use a token.
- **Type.** Inter (self-hosted, works offline). Page title 26px, panel title
  14px, body/table 13.5px, labels 12.5px, micro-labels 11px uppercase. The root
  font is 13px, so size things in `px` (`h-[36px]`), not rem steps (`h-9`).
- **Spacing.** 4/8px rhythm; panel gutters are 20px (16px in compact areas).
- **Tables** for lists. Default rows are 48px; pass `density="compact"` for
  secondary tables in narrow panels. Identifiers go in `<TDCode>` (monospace).
- **Responsive.** Two-column pages stack below `xl` (`col-span-12
  xl:col-span-8`); inline form rows stack below `md`. A table that would not
  fit its card stacks its rows into small records below a card width
  (`@/components/ui/stacked-table`, the card measuring itself), so no
  control, status or reading sits behind a sideways scroll; from 1024px no
  table scrolls sideways. The shell switches to a drawer below 1024px, and content
  is capped at 1680px (2000px on very wide screens).
- **Motion.** 150–200ms colour/transform transitions only. No entrance
  animations, no blur over data.
- **Placeholders.** A placeholder never shows a value that could be read as
  data: no example reading, dose, batch number, rate or report sentence in an
  empty box. Units go in the label, formats and "Optional" in the field's
  hint, and what stays as a placeholder is a prompt with no clinical content,
  set italic with `PROMPT_PLACEHOLDER` from `@/lib/placeholder`
  (UI-03). The note templates and the discharge summary ask with prompts,
  set italic by TemplateForm (UI-B2-PREFILL, Wave 3).
- **Buttons in Title Case** (owner decision D-50, UI-49): "Clear Filters",
  "Book OPD Visit", "Back to Day Grid"; after the first word, the short words
  (a, an, the, as, to, of, for, in, on, by, and, or) stay lower case. Card
  links and links inside a sentence keep sentence case, and so does a phrase
  a button writes into a field ("No Known Allergies" writes "No known
  allergies"). One primary button per action on a screen: a repeat of the
  same action elsewhere on it is secondary (owner decision D21).
- **One way back** (owner decision D20): where a page breadcrumb used to lead
  back, the first page-header action is a secondary "Back to <place>" with a
  small left arrow ("Back to Patients", "Back to Patient Record"), drawn by
  the shared `BackLink` (`@/components/back-link`), never by hand. The
  patient record has none (it is a starting point), Edit Patient keeps its
  Cancel, and Case Records links "Coding Worklist". Page-header actions are
  `md`: 36px, 40px on a touch screen (D21).
- **A patient in one cell** (owner decision D22, UI-06): a worklist shows the
  name, UHID, age / sex and department in one `PatientCell`
  (`@/components/patient-cell`), not in separate columns, so a patient reads
  the same on every list and a phone does not scroll sideways.
- Empty states always explain themselves and offer the next action
  (`<EmptyState>`). Route-level loading skeleton and error surface live in
  `app/(app)/loading.tsx` and `error.tsx`.

## Page skeleton

```tsx
export const dynamic = "force-dynamic";

export default async function Page() {
  const rows = db.select().from(patient).all();
  return (
    <>
      <PageHeader title="Patients" subtitle={`${rows.length} registered`} actions={…} />
      <Panel bodyClassName="p-0">
        <Table>…</Table>
      </Panel>
    </>
  );
}
```
