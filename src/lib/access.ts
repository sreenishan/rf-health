import { canAct, type ActionName } from "@/lib/action-roles";

export type Role =
  | "front_desk"
  | "doctor"
  | "nurse"
  | "billing"
  | "lab"
  | "radiology"
  | "pharmacy"
  | "insurance"
  | "mrd"
  | "admin"
  // Specialty EMR Phase 3 (owner approved): records refraction for the eye clinic.
  | "refractionist"
  // Owner decision 30 Nov 2026: a non-clinical employee (housekeeping, stores,
  // IT, kitchen, laundry, security and the like). Self-service only.
  | "staff"
  // Hospital Operations (0038): dedicated roles for Laundry and Housekeeping.
  | "laundry_supervisor"
  | "laundry_staff"
  | "housekeeping_supervisor"
  | "housekeeping_staff"
  // Dietary Management module: kitchen staff view diet orders and log meal delivery.
  | "dietary_supervisor"
  | "dietary_staff";

/**
 * Who may open what. Pure rules with no server imports, so the shell (client)
 * and the server share one definition.
 */

/** Nav items per role. Also the access map: a role may open what is in its menu. */
export const NAV_BY_ROLE: Record<string, { href: string; label: string; icon: string }[]> = {
  front_desk: [
    // D-54 A (UI-46): the desk's landing (LANDING below) heads its menu. Order only; access is unchanged.
    { href: "/opd", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/patients/new", label: "Register Patient", icon: "UserPlus" },
    { href: "/calendar", label: "Calendar", icon: "CalendarDays" },
    { href: "/follow-ups", label: "Follow-ups", icon: "CalendarCheck" },
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    { href: "/admissions", label: "Admission Requests", icon: "BedDouble" },
    { href: "/surgeries", label: "Surgeries", icon: "Scissors" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
    // Consents dashboard (Phase 8, B6): read and filter; each row action checks its own roles.
    { href: "/consents", label: "Consents", icon: "FileSignature" },
    // Billing payments (owner, 24 Nov 2026): the front desk takes deposits and
    // payments (/billing/payments and each visit's page under it) and reads
    // the day's collections; nothing else under /billing opens for it.
    { href: "/billing/payments", label: "Payments", icon: "IndianRupee" },
    { href: "/billing/collections", label: "Collections", icon: "Banknote" },
  ],
  doctor: [
    // The doctor's dashboard (owner approval, 15 Nov 2026): the doctor's landing
    // (LANDING below) heads the menu, as D-54 A put the desk's first. Its
    // address sits under /doctor, so what a doctor may open is unchanged.
    { href: "/doctor/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    // D-42 (owner decision A): both lists show every consultant's patients (by
    // owner decision), so the names promise no personal filter. The doctor's
    // own rows say "You" instead.
    { href: "/doctor", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/doctor/inpatients", label: "Inpatients", icon: "BedDouble" },
    // AI Assist (demonstration, 30 Nov 2026): a frontend-only preview with
    // sample data. Its address sits under /doctor, so access is unchanged.
    { href: "/doctor/ai-assist", label: "AI Assist", icon: "Bot" },
    // Discharge summaries (hospital feedback step 3, 17 Nov 2026): a doctor
    // drafts, signs and corrects them here (the actions check their own roles).
    { href: "/summaries", label: "Summaries", icon: "ClipboardCheck" },
    // Medicine requests to Pharmacy and ward stock (hospital feedback step 4,
    // 18 Nov 2026): a doctor raises a request (as the ordering doctor) and may
    // give a dose from ward stock; the actions check their own roles.
    { href: "/medicine-requests", label: "Medicine Requests", icon: "Pill" },
    { href: "/ward-stock", label: "Ward Stock", icon: "Layers" },
    // Read only: the board, never the intake (NARROWER below; HMIS-004).
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    { href: "/surgeries", label: "Surgeries", icon: "Scissors" },
    { href: "/calendar", label: "Calendar", icon: "CalendarDays" },
    { href: "/follow-ups", label: "Follow-ups", icon: "CalendarCheck" },
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
    // Dietary Management (0041): doctors order diets from the inpatient chart;
    // /dietary is the kitchen view but doctors can also see all current orders.
    { href: "/dietary", label: "Dietary", icon: "UtensilsCrossed" },
    // No Consents dashboard (hospital feedback round 1, 13 Nov 2026): a doctor
    // works procedure consents on the surgery case and reads a patient's
    // consents on the record's Consents & History tab, the detail pages and
    // the prints (CONSENT_VIEW_ROLES, PROCEDURE_CONSENT_ROLES unchanged).
  ],
  nurse: [
    { href: "/nurse", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/nurse/inpatients", label: "Ward Patients", icon: "BedDouble" },
    { href: "/surgeries", label: "Surgeries", icon: "Scissors" },
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    // Medicine requests to Pharmacy and the ward's stock (step 4, 18 Nov 2026).
    { href: "/medicine-requests", label: "Medicine Requests", icon: "Pill" },
    { href: "/ward-stock", label: "Ward Stock", icon: "Layers" },
    { href: "/pharmacy/indents", label: "Ward Indents", icon: "PackageCheck" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
    // Dietary (0041): nurses see all current diet orders (kitchen view, read-only for nurses).
    { href: "/dietary", label: "Dietary", icon: "UtensilsCrossed" },
    // Consents dashboard (Phase 8, B6): read and filter; each row action checks its own roles.
    { href: "/consents", label: "Consents", icon: "FileSignature" },
  ],
  lab: [
    { href: "/lab", label: "Pending Samples", icon: "TestTube" },
    { href: "/lab/results", label: "Result Entry", icon: "FlaskConical" },
    { href: "/lab/reports", label: "Released Reports", icon: "FileCheck" },
  ],
  radiology: [
    { href: "/radiology", label: "Worklist", icon: "ScanLine" },
    { href: "/radiology/reports", label: "Reported Studies", icon: "FileCheck" },
  ],
  pharmacy: [
    { href: "/pharmacy", label: "Dispensing", icon: "Pill" },
    // The ward and casualty medicine requests (step 4): ready, issue or not available.
    { href: "/pharmacy/requests", label: "Medicine Requests", icon: "ClipboardList" },
    { href: "/pharmacy/stock", label: "Stock", icon: "Boxes" },
    { href: "/pharmacy/indents", label: "Ward Indents", icon: "PackageCheck" },
    // Each ward's stock list and minimum levels (step 4: set up by Pharmacy and the administrator).
    { href: "/ward-stock", label: "Ward Stock", icon: "Layers" },
  ],
  insurance: [
    { href: "/insurance", label: "Pre-Authorisation", icon: "ShieldCheck" },
    { href: "/insurance/claims", label: "Claims", icon: "FileSpreadsheet" },
  ],
  mrd: [
    { href: "/mrd", label: "Coding Worklist", icon: "FileSearch" },
    { href: "/mrd/records", label: "Case Records", icon: "Files" },
    // Discharge summaries (step 3): read and print only; drafting and signing are a doctor's.
    { href: "/summaries", label: "Summaries", icon: "ClipboardCheck" },
    // Consents dashboard (Phase 8, B6): read and filter; each row action checks its own roles.
    { href: "/consents", label: "Consents", icon: "FileSignature" },
    // NMC Compliance (0040): doctor verification, MRR tracking, certificate register, compliance dashboard.
    { href: "/nmc", label: "NMC Compliance", icon: "BadgeCheck" },
  ],
  // Specialty EMR Phase 3 (owner approved): the refraction queue (today's eye
  // clinic OPD visits awaiting refraction) and its form, /refraction/<visit>.
  // Patients are read as a nurse reads them: a record opens from the queue
  // (OPEN_TO_ALL), with no patient register, search or consents dashboard.
  refractionist: [{ href: "/refraction", label: "Refraction Queue", icon: "Glasses" }],
  // Staff (owner decision, 30 Nov 2026): a non-clinical employee's login. No
  // screen of its own: its menu is the self-service screens every login has
  // (SELF_SERVICE_NAV: My Leave, My Requests, Report a Fault, Department
  // Requests), plus a module's screens while an administrator has granted
  // one (the Biomedical & Maintenance head holds Maintenance on the demo).
  // Never a patient record, a patient search or a patient document
  // (NO_PATIENT_ROLES below).
  staff: [],
  // Hospital Operations (0038): Laundry and Housekeeping management roles.
  laundry_supervisor: [
    { href: "/operations", label: "Operations Dashboard", icon: "LayoutDashboard" },
    { href: "/laundry", label: "Laundry Management", icon: "WashingMachine" },
    { href: "/laundry/requests", label: "Linen Requests", icon: "ClipboardList" },
    { href: "/laundry/batches", label: "Wash Batches", icon: "RefreshCw" },
    { href: "/laundry/inventory", label: "Linen Inventory", icon: "Package" },
    { href: "/operations/reports", label: "Reports", icon: "ChartColumn" },
  ],
  laundry_staff: [
    { href: "/laundry", label: "My Tasks", icon: "WashingMachine" },
    { href: "/laundry/requests", label: "Linen Requests", icon: "ClipboardList" },
    { href: "/laundry/batches", label: "Wash Batches", icon: "RefreshCw" },
    { href: "/laundry/inventory", label: "Linen Inventory", icon: "Package" },
  ],
  housekeeping_supervisor: [
    { href: "/operations", label: "Operations Dashboard", icon: "LayoutDashboard" },
    { href: "/housekeeping", label: "Housekeeping", icon: "Sparkles" },
    { href: "/housekeeping/tasks", label: "Tasks", icon: "ClipboardCheck" },
    { href: "/housekeeping/requests", label: "Cleaning Requests", icon: "MessageSquare" },
    { href: "/operations/reports", label: "Reports", icon: "ChartColumn" },
  ],
  housekeeping_staff: [
    { href: "/housekeeping", label: "My Tasks", icon: "Sparkles" },
    { href: "/housekeeping/tasks", label: "All Tasks", icon: "ClipboardCheck" },
    { href: "/housekeeping/requests", label: "Cleaning Requests", icon: "MessageSquare" },
  ],
  // Dietary Management module (0041).
  dietary_supervisor: [
    { href: "/dietary", label: "Diet Orders", icon: "UtensilsCrossed" },
    { href: "/operations", label: "Operations Dashboard", icon: "LayoutDashboard" },
  ],
  dietary_staff: [
    { href: "/dietary", label: "Diet Orders", icon: "UtensilsCrossed" },
  ],
  billing: [
    { href: "/billing", label: "Billable Encounters", icon: "Receipt" },
    { href: "/billing/history", label: "Bill History", icon: "Files" },
    // Billing payments (owner, 24 Nov 2026): deposits and payments on any open
    // or billed visit, discounts awaiting approval, the day-end collections.
    { href: "/billing/payments", label: "Payments", icon: "IndianRupee" },
    { href: "/billing/discounts", label: "Discount Approvals", icon: "BadgePercent" },
    { href: "/billing/collections", label: "Collections", icon: "Banknote" },
    { href: "/insurance/claims", label: "Claims", icon: "FileSpreadsheet" },
    { href: "/patients", label: "Patients", icon: "Users" },
  ],
  admin: [
    { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/reports", label: "Reports & MIS", icon: "ChartColumn" },
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/calendar", label: "Calendar", icon: "CalendarDays" },
    { href: "/follow-ups", label: "Follow-ups", icon: "CalendarCheck" },
    { href: "/opd", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
    { href: "/surgeries", label: "Surgeries", icon: "Scissors" },
    { href: "/lab", label: "Laboratory", icon: "TestTube" },
    { href: "/radiology", label: "Radiology", icon: "ScanLine" },
    { href: "/pharmacy", label: "Pharmacy", icon: "Pill" },
    { href: "/pharmacy/indents", label: "Ward Indents", icon: "PackageCheck" },
    // Step 4: each ward's stock list and minimums (requests and doses are ADMIN_REFUSED; read only).
    { href: "/ward-stock", label: "Ward Stock", icon: "Layers" },
    { href: "/insurance", label: "Insurance", icon: "ShieldCheck" },
    { href: "/mrd", label: "Medical Records", icon: "FileSearch" },
    // Discharge summaries (step 3): read and print only (drafting and signing are ADMIN_REFUSED).
    { href: "/summaries", label: "Summaries", icon: "ClipboardCheck" },
    { href: "/billing", label: "Billing", icon: "Receipt" },
    // Billing payments (owner, 24 Nov 2026): the administrator approves or
    // rejects a discount above the approval limit, and never applies one.
    { href: "/billing/discounts", label: "Discount Approvals", icon: "BadgePercent" },
    { href: "/masters", label: "Masters", icon: "Settings" },
    // The administration foundation (hospital feedback step 5a, 18 Nov 2026):
    // staff records and reporting lines, and who is granted which
    // administration module. The administrator's only: no other role has
    // these in its menu, so canAccess refuses them to every other role. The
    // later modules (assets, leave, requests, payroll) will open to a granted
    // login through hasModule (@/lib/modules), not through this menu.
    { href: "/staff", label: "Staff", icon: "IdCard" },
    { href: "/module-access", label: "Module Access", icon: "KeyRound" },
    // Assets and transfers (step 5b): the administrator has every module.
    // Another login reaches them only through a grant (MODULE_NAV below).
    { href: "/assets", label: "Assets", icon: "Warehouse" },
    // Inventory Overview (step 5c): read-only pharmacy and ward stock for
    // management; another login reaches it only through a grant (MODULE_NAV).
    { href: "/inventory-overview", label: "Inventory Overview", icon: "Boxes" },
    // Staff Leave (step 5d): every staff member's leave, applications on
    // behalf of staff without a login, and balances. Another login reaches it
    // only through a grant of Leave (MODULE_NAV below). The administrator's
    // own My Leave joins the menu from SELF_SERVICE_NAV, as for every login.
    { href: "/staff-leave", label: "Staff Leave", icon: "CalendarRange" },
    // All Requests (step 5e): every staff request and its approval steps.
    // Another login reaches it only through a grant of Requests (MODULE_NAV
    // below). The administrator's own My Requests joins the menu from
    // SELF_SERVICE_NAV, as for every login.
    { href: "/staff-requests", label: "All Requests", icon: "ListChecks" },
    // Payroll (step 5f): salary structures, the monthly salary register and
    // payslips. Another login reaches it only through a grant of Payroll
    // (MODULE_NAV below), which a clinical role never holds (hasModule).
    { href: "/payroll", label: "Payroll", icon: "Wallet" },
    // Equipment maintenance and every department request (0033, owner 29 Nov
    // 2026). Another login reaches them only through a grant (MODULE_NAV).
    { href: "/maintenance", label: "Maintenance", icon: "Wrench" },
    { href: "/all-department-requests", label: "All Dept Requests", icon: "PackageSearch" },
    // Roles & Permissions (0033): every role's screens and actions, and who
    // holds which module, in one read-only matrix. The administrator's only.
    { href: "/roles-permissions", label: "Roles & Permissions", icon: "ShieldCheck" },
    { href: "/audit", label: "Audit Log", icon: "History" },
    // Background Jobs (jobs lane, 30 Nov 2026): each scheduled job, its last
    // run and the alerts it raised. Read only; the administrator's only.
    { href: "/background-jobs", label: "Background Jobs", icon: "Timer" },
    // Consents dashboard (Phase 8, B6): read and filter; each row action checks its own roles.
    { href: "/consents", label: "Consents", icon: "FileSignature" },
    // NMC Compliance (0040): doctor verification, MRR tracking, certificate register, compliance dashboard.
    { href: "/nmc", label: "NMC Compliance", icon: "BadgeCheck" },
    // Hospital Operations (0038): the administrator oversees both modules.
    { href: "/operations", label: "Operations Dashboard", icon: "LayoutDashboard" },
    { href: "/laundry", label: "Laundry Management", icon: "WashingMachine" },
    { href: "/laundry/requests", label: "Linen Requests", icon: "ClipboardList" },
    { href: "/laundry/inventory", label: "Linen Inventory", icon: "Package" },
    { href: "/housekeeping", label: "Housekeeping", icon: "Sparkles" },
    { href: "/housekeeping/tasks", label: "HK Tasks", icon: "ClipboardCheck" },
    { href: "/housekeeping/requests", label: "Cleaning Requests", icon: "MessageSquare" },
    { href: "/operations/reports", label: "Ops Reports", icon: "ChartColumn" },
  ],
};


/**
 * The administration modules' screens (hospital feedback step 5, owner
 * approval 18 Nov 2026, design note section 0), by module. A module is not
 * a role: the administrator has every one, and any other login has one only
 * while an administrator's grant of it is active (hasModule, modulesOf in
 * @/lib/modules, which read the database; this file stays pure). So these
 * screens sit in no other role's NAV_BY_ROLE entry: the shell adds a module's
 * entries to a login's menu (navFor) and canAccess opens its screens, both
 * from the modules the server read for that login. Each page and each action
 * checks hasModule again on the server.
 */
export const MODULE_NAV: Record<string, { href: string; label: string; icon: string }[]> = {
  assets: [{ href: "/assets", label: "Assets", icon: "Warehouse" }],
  inventory_overview: [{ href: "/inventory-overview", label: "Inventory Overview", icon: "Boxes" }],
  leave: [{ href: "/staff-leave", label: "Staff Leave", icon: "CalendarRange" }],
  requests: [{ href: "/staff-requests", label: "All Requests", icon: "ListChecks" }],
  // Payroll (step 5f): never a clinical role's (grantRefusal and hasModule in
  // @/lib/modules), so it never joins a clinical role's menu.
  payroll: [{ href: "/payroll", label: "Payroll", icon: "Wallet" }],
  // 0033 (owner, 29 Nov 2026): the maintenance team, and every department request.
  maintenance: [{ href: "/maintenance", label: "Maintenance", icon: "Wrench" }],
  department_requests: [{ href: "/all-department-requests", label: "All Dept Requests", icon: "PackageSearch" }],
};

/**
 * Printed documents that belong to an administration module (step 5f: the
 * payslip). Printed by the administrator and a login holding the module, as
 * the module's screens open, never by a role alone.
 */
export const MODULE_PRINTS: readonly { pattern: RegExp; module: string }[] = [{ pattern: /^\/print\/payslip\/[^/]+$/, module: "payroll" }];

/** The module whose printed document this path is, or null. */
export function moduleOfPrintPath(pathname: string): string | null {
  return MODULE_PRINTS.find((p) => p.pattern.test(pathname))?.module ?? null;
}

/**
 * Self-service screens (hospital feedback step 5d, leave management): what
 * a login does for itself as an employee, whatever its role or modules. My
 * Leave (/leave, with Awaiting My Approval and the Team Calendar under it)
 * is the first. Not a module (nothing is granted) and not in NAV_BY_ROLE
 * (it would be one more line in each of twelve menus): navFor adds these to
 * every login's menu, last, and canAccess opens them to every signed-in
 * role. The page decides what the login sees from its own staff record (no
 * record: an empty state saying so), and every action checks it again on the
 * server; nobody else's leave is shown beyond what the page's rules allow.
 */
export const SELF_SERVICE_NAV: { href: string; label: string; icon: string }[] = [
  { href: "/leave", label: "My Leave", icon: "CalendarOff" },
  // My Requests (step 5e, approval requests), with Awaiting My Approval and
  // each request's page under it: raised by a login with a staff record,
  // decided by the managers up its reporting line.
  { href: "/requests", label: "My Requests", icon: "Send" },
  // 0033 (owner, 29 Nov 2026): any staff member reports a breakdown of their
  // department's equipment; a Head of Department (or deputy) raises replace
  // and add requests, and the approvers up the line decide them here.
  { href: "/report-fault", label: "Report a Fault", icon: "TriangleAlert" },
  { href: "/dept-requests", label: "Department Requests", icon: "PackagePlus" },
];

/** Is this path a self-service screen (its own entry or anything under it)? */
export function isSelfServicePath(pathname: string): boolean {
  return SELF_SERVICE_NAV.some((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
}

/** The module whose screens hold this path (its own entry or anything under it), or null. */
export function moduleOfPath(pathname: string): string | null {
  for (const [module, items] of Object.entries(MODULE_NAV)) {
    if (items.some((i) => pathname === i.href || pathname.startsWith(i.href + "/"))) return module;
  }
  return null;
}

/**
 * A login's menu: its role's (NAV_BY_ROLE), then the screens of each
 * administration module it holds (`modules`, from modulesOf) that the menu
 * does not already have (the administrator's menu lists them already), then
 * the self-service screens every login has (SELF_SERVICE_NAV).
 */
export function navFor(role: string, modules: readonly string[] = []): { href: string; label: string; icon: string }[] {
  const own = NAV_BY_ROLE[role] ?? [];
  const have = new Set(own.map((i) => i.href));
  const extra = [...modules.flatMap((m) => MODULE_NAV[m] ?? []), ...SELF_SERVICE_NAV].filter(
    (i) => !have.has(i.href) && have.add(i.href)
  );
  return [...own, ...extra];
}

/** The first screen each role works on. Roles without one land on the patient register. */
export const LANDING: Record<string, string> = {
  front_desk: "/opd",
  doctor: "/doctor/dashboard",
  nurse: "/nurse",
  billing: "/billing",
  lab: "/lab",
  radiology: "/radiology",
  pharmacy: "/pharmacy",
  insurance: "/insurance",
  mrd: "/mrd",
  admin: "/dashboard",
  refractionist: "/refraction",
  // Staff (owner decision, 30 Nov 2026): My Leave, the first self-service
  // screen, which heads the staff menu (navFor) and shows every employee
  // something of their own.
  staff: "/leave",
  // Hospital Operations (0038): landing pages for the new ops roles.
  laundry_supervisor: "/operations",
  laundry_staff: "/laundry",
  housekeeping_supervisor: "/operations",
  housekeeping_staff: "/housekeeping",
};

export function landingFor(role: string): string {
  return LANDING[role] ?? "/patients";
}

/** Screens every signed-in user may open, whatever their menu (a patient's record: not NO_PATIENT_ROLES). */
const OPEN_TO_ALL = [/^\/patients\/\d+$/, /^\/account$/, /^\/no-access$/];

/** A patient's record: opened by every role that works with patients, never by NO_PATIENT_ROLES. */
const PATIENT_RECORD = /^\/patients\/\d+$/;

/**
 * Roles that never see a patient (owner decision, 30 Nov 2026): the staff
 * role, a non-clinical employee's self-service login. canAccess refuses them
 * a patient's record (which every other role opens from somewhere,
 * OPEN_TO_ALL) and every printed document but a module's own (the payslip,
 * for a login granted Payroll); the quick view's summary API asks canAccess
 * for the record, so it refuses them too. They are in no patient list in this
 * file (search, consents, clinical prints and flags), and no action that
 * writes patient data names them.
 */
export const NO_PATIENT_ROLES: readonly Role[] = [
  "staff",
  "laundry_supervisor",
  "laundry_staff",
  "housekeeping_supervisor",
  "housekeeping_staff",
];

/** Does this role work with patients at all (it is not in NO_PATIENT_ROLES)? */
export function seesPatients(role: string | null | undefined): boolean {
  return !!role && !(NO_PATIENT_ROLES as readonly string[]).includes(role);
}

/**
 * Screens that exist only to run one server action, opened by exactly the
 * roles that action accepts (canAct: ACTION_ROLES, a copy of its authorize()
 * call, and the administrator unless the action is in ADMIN_REFUSED), so a
 * menu, a link or an address never opens a form the server would refuse
 * (GAP-210). The page keeps its own canAct check, and the action its
 * authorize(): the server stays the authority.
 */
export const ACTION_SCREENS: readonly { pattern: RegExp; action: ActionName }[] = [
  // The front desk and the nurses read the surgery list; planning is a doctor's.
  { pattern: /^\/surgeries\/new$/, action: "planSurgery" },
  // The front desk reads the doctors' calendars; adding an event is a
  // doctor's (on their own calendar) or the administrator's (hospital
  // feedback step 2, 17 Nov 2026).
  { pattern: /^\/calendar\/new$/, action: "createCalendarEvent" },
  // Registering a casualty arrival (with its triage) is the front desk's and
  // the nurses'; a doctor and the administrator read the board only.
  { pattern: /^\/emergency\/new$/, action: "registerCasualtyArrival" },
  // A general consent is created by the front desk, doctors and nurses (OD-2,
  // B5); the administrator and medical records read and print it only.
  { pattern: /^\/patients\/\d+\/consents\/general\/new$/, action: "createGeneralConsent" },
  // A procedure consent is written by a doctor for one surgery (OD-11, B5).
  { pattern: /^\/patients\/\d+\/consents\/procedure\/new$/, action: "createProcedureConsent" },
  // A valuables declaration is recorded by the front desk and nurses (B5, Phase 4).
  { pattern: /^\/patients\/\d+\/valuables\/new$/, action: "recordValuables" },
  // An allergy and a medicine are added by the front desk, doctors and nurses (B5, OD-9, Phase 5).
  { pattern: /^\/patients\/\d+\/allergies\/new$/, action: "addAllergy" },
  { pattern: /^\/patients\/\d+\/medications\/new$/, action: "addMedicationHistory" },
  // A report delivery consent is recorded by the front desk and doctors (B5, OD-6, Phase 7).
  { pattern: /^\/patients\/\d+\/report-delivery\/new$/, action: "recordReportDeliveryConsent" },
];

/* ── Consents and patient history (owner decisions OD-2, OD-12, OD-12b, OD-14; 31 Oct 2026) ── */

/**
 * Who may open a consent and its history (B5, the V column): the front desk,
 * doctors, nurses, medical records and the administrator. Lab, radiology,
 * pharmacy, billing and insurance never see a consent.
 */
export const CONSENT_VIEW_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "mrd", "admin"];

/** Who may print a consent form (OD-14, /print/consent-*): the same roles as view it. */
export const CONSENT_PRINT_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "mrd", "admin"];

/**
 * Who may open a procedure consent and print its form (B5, Phase 3): doctors,
 * nurses, medical records and the administrator. The front desk records the
 * general consent only; a procedure consent is a clinical document.
 */
export const PROCEDURE_CONSENT_ROLES: readonly Role[] = ["doctor", "nurse", "mrd", "admin"];

/** Who may print a procedure consent form: CONSENT_PRINT_ROLES (OD-14) that may also view one (B5). */
export const PROCEDURE_CONSENT_PRINT_ROLES: readonly Role[] = CONSENT_PRINT_ROLES.filter((r) => PROCEDURE_CONSENT_ROLES.includes(r));

/**
 * Who is shown the patient record's History tab (OD-12b): it lists clinical
 * corrections, so not the lab, radiology, billing or insurance desks.
 */
export const RECORD_HISTORY_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "pharmacy", "mrd", "admin"];

/**
 * Who may open a valuables declaration (B5, Phase 4, the V column): the front
 * desk, doctors, nurses, medical records and the administrator.
 */
export const VALUABLES_VIEW_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "mrd", "admin"];

/** Who may print a valuables receipt (B5, the P column): not a doctor, who views only. */
export const VALUABLES_PRINT_ROLES: readonly Role[] = ["front_desk", "nurse", "mrd", "admin"];

/** Whose login may be named as the custodian of items kept by the hospital: the roles that record a declaration. */
export const VALUABLES_CUSTODIAN_ROLES: readonly Role[] = ["front_desk", "nurse"];

export function canViewValuables(role: string | null | undefined): boolean {
  return !!role && (VALUABLES_VIEW_ROLES as readonly string[]).includes(role);
}

export function canViewConsents(role: string | null | undefined): boolean {
  return !!role && (CONSENT_VIEW_ROLES as readonly string[]).includes(role);
}

export function canViewProcedureConsents(role: string | null | undefined): boolean {
  return !!role && (PROCEDURE_CONSENT_ROLES as readonly string[]).includes(role);
}

export function canSeeRecordHistory(role: string | null | undefined): boolean {
  return !!role && (RECORD_HISTORY_ROLES as readonly string[]).includes(role);
}

/**
 * Who may open the allergy list and an allergy (B5, Phase 5): the front desk,
 * doctors, nurses, pharmacy and the administrator. Medical records, the lab,
 * radiology, billing and insurance see the allergy banner only, as before.
 */
export const ALLERGY_VIEW_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "pharmacy", "admin"];

/** Who may open the medication history and a medicine on it (B5, Phase 5): the allergy roles and medical records. */
export const MEDICATION_VIEW_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "pharmacy", "mrd", "admin"];

/**
 * Who may open a report delivery consent (B5, Phase 7, the V column): the
 * front desk, doctors, nurses, medical records and the administrator. The
 * laboratory and radiology see the method only, on the order's own screen;
 * pharmacy, billing and insurance never see it.
 */
export const REPORT_DELIVERY_VIEW_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "mrd", "admin"];

/** Who may print a report delivery consent form: CONSENT_PRINT_ROLES (OD-14) that may also view one (B5). */
export const REPORT_DELIVERY_PRINT_ROLES: readonly Role[] = CONSENT_PRINT_ROLES.filter((r) => REPORT_DELIVERY_VIEW_ROLES.includes(r));

export function canViewReportDelivery(role: string | null | undefined): boolean {
  return !!role && (REPORT_DELIVERY_VIEW_ROLES as readonly string[]).includes(role);
}

export function canViewAllergies(role: string | null | undefined): boolean {
  return !!role && (ALLERGY_VIEW_ROLES as readonly string[]).includes(role);
}

export function canViewMedications(role: string | null | undefined): boolean {
  return !!role && (MEDICATION_VIEW_ROLES as readonly string[]).includes(role);
}

/**
 * Who opens the consents dashboard (/consents, B6, Phase 8), from their menu
 * (NAV_BY_ROLE): the front desk, nurses, medical records and the
 * administrator. Not a doctor (hospital feedback round 1, 13 Nov 2026): a
 * doctor keeps every consent on the record, the surgery case, the detail
 * pages and the prints. The administrator and medical records read it only;
 * each row action checks its own roles.
 */
export const CONSENTS_DASHBOARD_ROLES: readonly Role[] = ["front_desk", "nurse", "mrd", "admin"];

export type ConsentsDashboardKind = "general" | "procedure" | "valuables" | "report_delivery";

/**
 * The kinds the dashboard lists for a role: each one only to the roles that
 * may open it (B5), so the front desk is never shown a procedure consent and
 * no other role is shown anything. The server reads no row of a kind left out.
 */
export function consentsDashboardKinds(role: string | null | undefined): ConsentsDashboardKind[] {
  if (!role || !(CONSENTS_DASHBOARD_ROLES as readonly string[]).includes(role)) return [];
  const kinds: ConsentsDashboardKind[] = [];
  if (canViewConsents(role)) kinds.push("general");
  if (canViewProcedureConsents(role)) kinds.push("procedure");
  if (canViewValuables(role)) kinds.push("valuables");
  if (canViewReportDelivery(role)) kinds.push("report_delivery");
  return kinds;
}

/**
 * The sections of the record's "Consents & History" tab a role is shown
 * (OD-12): the general consent to CONSENT_VIEW_ROLES, the procedure consents
 * to PROCEDURE_CONSENT_ROLES (B5), the valuables declarations to
 * VALUABLES_VIEW_ROLES (B5, Phase 4), the report delivery consents to
 * REPORT_DELIVERY_VIEW_ROLES (B5, Phase 7); the allergy list to ALLERGY_VIEW_ROLES
 * and the medication history to MEDICATION_VIEW_ROLES (Phase 5), so pharmacy
 * is shown those two sections only. A role with no section is not shown the
 * tab, and its data is never read for it.
 */
export function consentTabSections(role: string | null | undefined): {
  allergies: boolean;
  medications: boolean;
  generalConsent: boolean;
  procedureConsent: boolean;
  valuables: boolean;
  reportDelivery: boolean;
} {
  return {
    allergies: canViewAllergies(role),
    medications: canViewMedications(role),
    generalConsent: canViewConsents(role),
    procedureConsent: canViewProcedureConsents(role),
    valuables: canViewValuables(role),
    reportDelivery: canViewReportDelivery(role),
  };
}

export function canSeeConsentTab(role: string | null | undefined): boolean {
  return Object.values(consentTabSections(role)).some(Boolean);
}

/**
 * Who opens a patient's Bills & Payments history (/billing/patient/<id>; need-to-know stage 2, 1.3):
 * billing, and the administrator read-only. Held to it by NARROWER below, not only by the Billing menu.
 */
export const BILL_HISTORY_ROLES: readonly Role[] = ["billing", "admin"];

/** Screens narrower than their menu section. The administrator is always allowed. */
const NARROWER: { pattern: RegExp; roles: readonly string[] }[] = [
  { pattern: /^\/patients\/\d+\/edit$/, roles: ["front_desk"] },
  { pattern: /^\/patients\/new$/, roles: ["front_desk"] },
  // A general consent: view, decide, revoke and re-consent (each action also checks its own roles).
  { pattern: /^\/consents\/general\/\d+$/, roles: CONSENT_VIEW_ROLES },
  // A procedure consent: view, sign, decide and revoke (B5; each action also checks its own roles).
  { pattern: /^\/consents\/procedure\/\d+$/, roles: PROCEDURE_CONSENT_ROLES },
  // A valuables declaration: view, return an item, void (B5; each action also checks its own roles).
  { pattern: /^\/valuables\/\d+$/, roles: VALUABLES_VIEW_ROLES },
  // An allergy and a medicine on the history (B5, Phase 5; each action also checks its own roles).
  { pattern: /^\/allergies\/\d+$/, roles: ALLERGY_VIEW_ROLES },
  { pattern: /^\/medications\/\d+$/, roles: MEDICATION_VIEW_ROLES },
  // A report delivery consent: view and revoke (B5, Phase 7; each action also checks its own roles).
  { pattern: /^\/report-delivery\/\d+$/, roles: REPORT_DELIVERY_VIEW_ROLES },
  // A patient's Bills & Payments (1.3): its own roles, whoever else is given a Billing menu later.
  { pattern: /^\/billing\/patient\/\d+$/, roles: BILL_HISTORY_ROLES },
  // Discount approvals (billing payments): billing follows its requests, the administrator decides them.
  { pattern: /^\/billing\/discounts$/, roles: ["billing"] },
];

/* ── Need-to-know, stage 1 (owner decision D-10, option B; 19 and 21 Oct 2026; P0-16) ── */

/**
 * Who may search patients by name, UHID or phone number from Ctrl+K
 * (/api/search): the roles of the patient register. Anyone else is refused the
 * search and is not offered the search box or its shortcut.
 */
export const PATIENT_SEARCH_ROLES: readonly Role[] = ["front_desk", "doctor", "billing", "admin"];

/** Who may print a bill, provisional or final (/print/bill/*). Not the front desk (owner, 21 Oct 2026). */
export const BILL_PRINT_ROLES: readonly Role[] = ["billing", "insurance", "admin"];

/**
 * Billing payments (owner, 24 Nov 2026). A receipt slip (/print/receipt/*) and
 * the day's collections (/print/collections) print for the desks that take
 * money (billing, the front desk) and the administrator; a refund voucher
 * (/print/refund/*) for billing, which pays refunds, and the administrator.
 */
export const RECEIPT_PRINT_ROLES: readonly Role[] = ["billing", "front_desk", "admin"];
export const REFUND_PRINT_ROLES: readonly Role[] = ["billing", "admin"];
export const COLLECTIONS_PRINT_ROLES: readonly Role[] = RECEIPT_PRINT_ROLES;

/** Who is shown a patient's phone number on the follow-up list (UI-36): the desk that calls them. */
export const FOLLOW_UP_PHONE_ROLES: readonly Role[] = ["front_desk", "admin"];

/* ── Need-to-know, stage 2: billing sees billing only (hospital feedback round 1, 1.3; owner, 13 Nov 2026) ── */

/**
 * Who may print a clinical document: a prescription, a discharge summary, a
 * lab report and an imaging report (/print/prescription/*,
 * /print/discharge-summary/*, /print/lab-report/*, /print/radiology-report/*),
 * and the live inpatient summary (/print/ipd-summary/*, hospital feedback
 * step 3).
 * Every role that printed them before but the billing desk. Insurance keeps
 * them: a claim needs them. The refractionist (Specialty EMR Phase 3) prints
 * them as a nurse does. The four pages start with requirePageAccess(), so
 * billing gets the No access screen and a refusal event.
 */
export const CLINICAL_PRINT_ROLES: readonly Role[] = ["front_desk", "doctor", "nurse", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin", "refractionist"];

/**
 * Who is shown the patient record's clinical tabs (Prescriptions,
 * Investigations, Follow-ups, Surgeries) and a visit's closure note: every
 * role but the billing desk (the refractionist too, Specialty EMR Phase 3: it
 * reads a record's clinical side as a nurse does). For billing the tabs are not offered, ?tab=
 * naming one opens the Overview, and their data is never read.
 */
export const RECORD_CLINICAL_TAB_ROLES: readonly Role[] = CLINICAL_PRINT_ROLES;

/**
 * Who is shown a patient's allergies (the banner, the Overview's clinical
 * flags, the quick view) and blood group: every role but the billing desk
 * (owner decision, 13 Nov 2026), the refractionist included (drops are put in
 * at refraction). The summary API leaves both out for billing.
 */
export const CLINICAL_FLAG_ROLES: readonly Role[] = CLINICAL_PRINT_ROLES;

export function canSeeRecordClinical(role: string | null | undefined): boolean {
  return !!role && (RECORD_CLINICAL_TAB_ROLES as readonly string[]).includes(role);
}

export function canSeeClinicalFlags(role: string | null | undefined): boolean {
  return !!role && (CLINICAL_FLAG_ROLES as readonly string[]).includes(role);
}

export function canSearchPatients(role: string | null | undefined): boolean {
  return !!role && (PATIENT_SEARCH_ROLES as readonly string[]).includes(role);
}

export function canSeeFollowUpPhones(role: string | null | undefined): boolean {
  return !!role && (FOLLOW_UP_PHONE_ROLES as readonly string[]).includes(role);
}

/** A bill as printed: final, or provisional before the final bill (GAP-066). */
const BILL_PRINT = /^\/print\/bill\/[^/]+$/;
/** A procedure consent form (OD-14 and B5): PROCEDURE_CONSENT_PRINT_ROLES only. */
const PROCEDURE_CONSENT_PRINT = /^\/print\/consent-procedure\/[^/]+$/;
/** A consent form (OD-14): CONSENT_PRINT_ROLES only. */
const CONSENT_PRINT = /^\/print\/consent-[^/]+\/[^/]+$/;
/** A valuables receipt (B5, Phase 4): VALUABLES_PRINT_ROLES only. */
const VALUABLES_PRINT = /^\/print\/valuables-receipt\/[^/]+$/;
/** A report delivery consent form (OD-14, B5, Phase 7): REPORT_DELIVERY_PRINT_ROLES only. */
const REPORT_DELIVERY_PRINT = /^\/print\/report-delivery\/[^/]+$/;
/** A receipt slip, a refund voucher, the day's collections (billing payments): their own roles. */
const RECEIPT_PRINT = /^\/print\/receipt\/[^/]+$/;
const REFUND_PRINT = /^\/print\/refund\/[^/]+$/;
const COLLECTIONS_PRINT = /^\/print\/collections$/;
/** A clinical document (stage 2, 1.3): CLINICAL_PRINT_ROLES only, so not the billing desk. */
const CLINICAL_PRINT = /^\/print\/(prescription|discharge-summary|lab-report|radiology-report|ipd-summary)\/[^/]+$/;
/** Every other printed document: any signed-in role prints it. */
const PRINTED = /^\/print\//;

/**
 * May this role open this path? The administrator opens everything but a
 * screen that only runs an action it is refused (ACTION_SCREENS: Plan Surgery
 * and the casualty intake, D-09). Anyone else opens what sits under an entry
 * in their own menu, plus a patient's record (every role reaches it from
 * somewhere). A printed document: a bill for BILL_PRINT_ROLES only (D-10), a
 * consent form for CONSENT_PRINT_ROLES only (OD-14; a procedure consent's
 * for PROCEDURE_CONSENT_PRINT_ROLES, B5), a valuables receipt for
 * VALUABLES_PRINT_ROLES (B5), a report delivery consent for
 * REPORT_DELIVERY_PRINT_ROLES (B5, Phase 7), a prescription, discharge
 * summary, lab or imaging report for CLINICAL_PRINT_ROLES (stage 2: not the
 * billing desk), a payslip (MODULE_PRINTS) for the administrator and a login
 * holding Payroll, any other for every signed-in role but NO_PATIENT_ROLES
 * (which never open a patient's record either). An administration
 * module's screen (MODULE_NAV) opens for the administrator and for a login
 * whose `modules` include it; a self-service screen (SELF_SERVICE_NAV) for
 * every signed-in role.
 */
export function canAccess(role: string, pathname: string, modules: readonly string[] = []): boolean {
  if (BILL_PRINT.test(pathname)) return (BILL_PRINT_ROLES as readonly string[]).includes(role);
  if (RECEIPT_PRINT.test(pathname)) return (RECEIPT_PRINT_ROLES as readonly string[]).includes(role);
  if (REFUND_PRINT.test(pathname)) return (REFUND_PRINT_ROLES as readonly string[]).includes(role);
  if (COLLECTIONS_PRINT.test(pathname)) return (COLLECTIONS_PRINT_ROLES as readonly string[]).includes(role);
  if (PROCEDURE_CONSENT_PRINT.test(pathname)) return (PROCEDURE_CONSENT_PRINT_ROLES as readonly string[]).includes(role);
  if (CONSENT_PRINT.test(pathname)) return (CONSENT_PRINT_ROLES as readonly string[]).includes(role);
  if (VALUABLES_PRINT.test(pathname)) return (VALUABLES_PRINT_ROLES as readonly string[]).includes(role);
  if (REPORT_DELIVERY_PRINT.test(pathname)) return (REPORT_DELIVERY_PRINT_ROLES as readonly string[]).includes(role);
  if (CLINICAL_PRINT.test(pathname)) return (CLINICAL_PRINT_ROLES as readonly string[]).includes(role);
  // A module's printed document (step 5f, the payslip): opened as its screens are.
  const printModule = moduleOfPrintPath(pathname);
  if (printModule) return role === "admin" || modules.includes(printModule);
  // Every other printed document is a patient's: never for NO_PATIENT_ROLES.
  if (PRINTED.test(pathname)) return seesPatients(role);
  const actionScreen = ACTION_SCREENS.find((s) => s.pattern.test(pathname));
  if (actionScreen) return canAct(role, actionScreen.action);
  // An administration module's screen (step 5): the administrator, or a login
  // holding the module (`modules`: what modulesOf read for it; none when the
  // caller passes none, so a role alone never opens one).
  const module = moduleOfPath(pathname);
  if (module) return role === "admin" || modules.includes(module);
  // A self-service screen (step 5d, My Leave; step 5e, My Requests): every
  // signed-in role. What it shows is decided by the page from the login's own
  // staff record.
  if (isSelfServicePath(pathname)) return true;
  if (role === "admin") return true;
  const narrower = NARROWER.find((n) => n.pattern.test(pathname));
  if (narrower) return narrower.roles.includes(role);
  if (PATIENT_RECORD.test(pathname)) return seesPatients(role);
  if (OPEN_TO_ALL.some((p) => p.test(pathname))) return true;
  if (pathname === "/") return true;
  return (NAV_BY_ROLE[role] ?? []).some((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
}
