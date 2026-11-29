import { canAccess, navFor } from "./access";

/**
 * The dashboards' Quick access tiles (owner request, 24 Nov 2026): the
 * screens a login's menu offers (navFor, the same list the sidebar shows),
 * each kept only if canAccess opens it for that role and those modules, so a
 * tile never leads to "No access". Presentation only: the one-line notes
 * below say what each screen is for; they grant nothing. Pure (no database):
 * the caller passes the modules modulesOf read for the login.
 */

/** One line per screen, by address. A screen with no line here shows its name alone. */
export const QUICK_ACCESS_NOTE: Record<string, string> = {
  "/admissions": "Beds for advised admissions",
  "/all-department-requests": "Every department request",
  "/assets": "Equipment and transfers",
  "/audit": "Who changed what, and why",
  "/background-jobs": "Scheduled checks, their last runs and alerts",
  "/beds": "Wards, beds and occupancy",
  "/billing": "Encounters to bill",
  "/billing/collections": "Receipts and refunds by day",
  "/billing/discounts": "Discounts above the limit",
  "/billing/history": "Final and past bills",
  "/billing/payments": "Deposits, receipts, refunds",
  "/calendar": "Meetings, theatre and leave",
  "/consents": "Signed and pending consents",
  "/dept-requests": "Replace and add requests",
  "/dashboard": "The hospital at a glance",
  "/doctor": "Today's consultations",
  "/doctor/dashboard": "Your day at a glance",
  "/doctor/inpatients": "Admitted patients and charts",
  "/doctor/ai-assist": "Preview of AI features, sample data",
  "/emergency": "Casualty board and triage",
  "/follow-ups": "Reviews due and overdue",
  "/insurance": "Pre-authorisations",
  "/insurance/claims": "Claims and settlements",
  "/inventory-overview": "Pharmacy and ward stock",
  "/lab": "Samples and results",
  "/lab/reports": "Released lab reports",
  "/lab/results": "Enter and release results",
  "/maintenance": "Breakdowns and service plans",
  "/leave": "Apply for and track leave",
  "/masters": "Users, wards, services, rates",
  "/medicine-requests": "Requests to the pharmacy",
  "/module-access": "Who holds which module",
  "/mrd": "Coding and case records",
  "/mrd/records": "Finished case records",
  "/nurse": "Vitals for today's visits",
  "/nurse/inpatients": "Ward patients and charts",
  "/opd": "Today's out-patient queue",
  "/patients": "Search and open records",
  "/patients/new": "Register a new patient",
  "/payroll": "Salaries and payslips",
  "/pharmacy": "Dispensing and stock",
  "/pharmacy/indents": "Ward indents to issue",
  "/pharmacy/requests": "Medicine requests to fill",
  "/pharmacy/stock": "Batches and stock on hand",
  "/radiology": "Imaging worklist",
  "/radiology/reports": "Reported imaging studies",
  "/refraction": "Today's refraction queue",
  "/report-fault": "Report broken equipment",
  "/reports": "Activity, revenue, census",
  "/requests": "Raise and track requests",
  "/roles-permissions": "Who may open and do what",
  "/staff": "Staff records and reporting",
  "/staff-leave": "Leave for every staff member",
  "/staff-requests": "Every request and approval",
  "/summaries": "Discharge summaries",
  "/surgeries": "Theatre list and cases",
  "/ward-stock": "Each ward's stock",
};

export type QuickAccessItem = { href: string; label: string; icon: string; note: string };

/**
 * The tiles for a login: its menu in menu order, without `exclude` (the
 * dashboard the tiles sit on), and only what canAccess opens.
 */
export function quickAccessItems(
  role: string,
  modules: readonly string[] = [],
  exclude: readonly string[] = []
): QuickAccessItem[] {
  return navFor(role, modules)
    .filter((i) => !exclude.includes(i.href) && canAccess(role, i.href, modules))
    .map((i) => ({ ...i, note: QUICK_ACCESS_NOTE[i.href] ?? "" }));
}
