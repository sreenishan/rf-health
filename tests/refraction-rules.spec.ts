import { expect, test } from "@playwright/test";
import { IOP_METHODS, VA_OPTIONS, notePrefill, powerText, readRefraction } from "../src/lib/refraction";
import { checkTemplateValues, getTemplate } from "../src/lib/templates";
import { ACTION_ROLES, ADMIN_REFUSED, canAct } from "../src/lib/action-roles";
import { LANDING, NAV_BY_ROLE, canAccess, canSearchPatients, landingFor } from "../src/lib/access";
import { ROLE_LABEL } from "../src/lib/role-labels";

/**
 * Refraction and the refractionist (Specialty EMR Phase 3, migration 0021),
 * checked without a browser: what recordRefraction accepts, what it copies into
 * the ophthalmology note, and what the new role may open and do. Pure.
 */

const form = (v: Record<string, string>) => (name: string) => v[name] ?? "";

test("a refraction is read as recorded: VA from its list, signed powers in 0.25 steps, whole axis and pressure", () => {
  const r = readRefraction(
    form({ od_unaided_va: "6/18", os_unaided_va: "CF", od_sphere: "-1.25", od_cylinder: "-0.5", od_axis: "90", od_add: "2", iop_od: "16", iop_method: "Goldmann applanation", notes: " Dilated. " })
  );
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.values).toMatchObject({
    odUnaidedVa: "6/18",
    osUnaidedVa: "CF",
    odSphere: "-1.25",
    odCylinder: "-0.50",
    odAxis: 90,
    odAdd: "+2.00",
    iopOd: 16,
    iopOs: null,
    iopMethod: "Goldmann applanation",
    notes: "Dilated.",
  });
});

test("out-of-range and off-list values are refused with every reason, and nothing is recorded", () => {
  const r = readRefraction(form({ od_unaided_va: "6/7", od_axis: "181", iop_os: "81", os_sphere: "+1.30", os_add: "-0.25" }));
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error).toMatch(/^Not recorded\. /);
  expect(r.error).toContain("Choose Unaided VA, Right Eye (OD) from its list.");
  expect(r.error).toContain("Axis, Right Eye (OD) must be a whole number from 0 to 180 degrees.");
  expect(r.error).toContain("IOP, Left Eye (OS) must be a whole number from 0 to 80 mmHg.");
  expect(r.error).toContain("Sphere, Left Eye (OS) must be a lens power from −20.00 to +20.00 in steps of 0.25.");
  expect(r.error).toContain("Near Add, Left Eye (OS) must be a lens power from 0.00 to +4.00 in steps of 0.25.");
});

test("a cylinder needs its axis, a method needs a pressure, and an empty form records nothing", () => {
  const cyl = readRefraction(form({ od_cylinder: "-1.00" }));
  expect(cyl.ok).toBe(false);
  if (!cyl.ok) expect(cyl.error).toContain("Enter the axis with the cylinder, Right Eye (OD).");
  // Plano cylinder needs none.
  expect(readRefraction(form({ od_cylinder: "0" })).ok).toBe(true);
  const method = readRefraction(form({ od_unaided_va: "6/6", iop_method: "Rebound tonometry" }));
  expect(method.ok).toBe(false);
  const empty = readRefraction(form({ notes: "Patient did not cooperate." }));
  expect(empty).toEqual({ ok: false, error: "Nothing was recorded. Enter at least one reading: a visual acuity, a power or an eye pressure." });
});

test("the refraction copies into the ophthalmology note's fields, and the note accepts exactly those values", () => {
  const r = readRefraction(
    form({ od_unaided_va: "6/12", os_unaided_va: "6/9", od_bcva: "6/6", os_bcva: "6/6", od_sphere: "-0.75", os_sphere: "0", od_cylinder: "-0.25", od_axis: "180", iop_od: "15", iop_os: "14", iop_method: "Non-contact tonometry" })
  );
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const prefill = notePrefill(r.values);
  expect(prefill).toEqual({
    od_unaided_va: "6/12",
    os_unaided_va: "6/9",
    od_bcva: "6/6",
    os_bcva: "6/6",
    od_sphere: "-0.75",
    os_sphere: "0.00",
    od_cylinder: "-0.25",
    od_axis: "180",
    od_iop: "15",
    os_iop: "14",
    iop_method: "Non-contact tonometry",
  });
  // Every copied value is a field of the ophthalmology note that the server accepts as is.
  const eye = getTemplate("ophthalmology");
  const checked = checkTemplateValues(eye, "consult", { ...prefill, chief_complaint: "Blurred distance vision.", provisional_diagnosis: "Myopia." });
  expect(checked.ok).toBe(true);
  if (checked.ok) for (const [k, v] of Object.entries(prefill)) expect(checked.values[k], k).toBe(k.endsWith("_sphere") || k.endsWith("_cylinder") ? powerText(v) : v);
  // The note offers the same lists the queue does.
  const field = (k: string) => eye.sections.flatMap((s) => s.fields).find((f) => f.key === k)!;
  expect(field("od_unaided_va").options).toEqual([...VA_OPTIONS]);
  expect(field("iop_method").options).toEqual([...IOP_METHODS]);
});

test("the refractionist: the Refraction Queue only, a record as a nurse reads it, and recordRefraction; the administrator is refused it", () => {
  expect(ROLE_LABEL.refractionist).toBe("Refractionist");
  expect(NAV_BY_ROLE.refractionist.map((i) => [i.href, i.label])).toEqual([["/refraction", "Refraction Queue"]]);
  expect(landingFor("refractionist")).toBe("/refraction");
  expect(canAccess("refractionist", "/refraction")).toBe(true);
  expect(canAccess("refractionist", "/refraction/42")).toBe(true);
  expect(canAccess("refractionist", "/patients/42")).toBe(true);
  for (const p of ["/patients", "/patients/new", "/nurse", "/doctor", "/opd", "/calendar", "/billing", "/masters", "/consents", "/doctor/consult/42"]) {
    expect(canAccess("refractionist", p), p).toBe(false);
  }
  expect(canSearchPatients("refractionist")).toBe(false);
  expect(ACTION_ROLES.recordRefraction).toEqual(["refractionist", "doctor"]);
  expect(canAct("refractionist", "recordRefraction")).toBe(true);
  expect(canAct("doctor", "recordRefraction")).toBe(true);
  expect(canAct("nurse", "recordRefraction")).toBe(false);
  expect(canAct("admin", "recordRefraction")).toBe(false);
  expect(ADMIN_REFUSED.has("recordRefraction")).toBe(true);
  // The refractionist runs no other action.
  // Except the administration modules' self-service and module actions (feedback Step 5), which every login passes at the
  // role check and which then ask the login's staff record or hasModule (a module is not a role).
  const others = (Object.keys(ACTION_ROLES) as (keyof typeof ACTION_ROLES)[]).filter((a) => a !== "recordRefraction" && canAct("refractionist", a));
  expect(others.sort()).toEqual(
    [
      "saveAsset",
      "changeAssetCondition",
      "disposeAsset",
      "requestAssetTransfer",
      "decideAssetTransfer",
      "receiveAssetTransfer",
      "applyLeave",
      "decideLeave",
      "cancelLeave",
      "setLeaveBalance",
      "raiseRequest",
      "resubmitRequest",
      "withdrawRequest",
      "decideRequest",
      // 0033 (owner, 29 Nov 2026): fault reports, maintenance and department requests, each then asking its own rule.
      "reportFault",
      "saveMaintenancePlan",
      "raisePlannedJob",
      "updateMaintenanceTicket",
      "resolveMaintenanceTicket",
      "raiseDepartmentRequest",
      "resubmitDepartmentRequest",
      "withdrawDepartmentRequest",
      "checkDepartmentRequest",
      "decideDepartmentRequest",
    ].sort()
  );
  // Never payroll: it is not granted to a clinical role.
  for (const a of ["saveSalaryStructure", "generatePayrollMonth", "finalisePayrollMonth"] as const) expect(canAct("refractionist", a), a).toBe(false);
  // Every other role's menu is unchanged by the new role: no one else is given the queue.
  for (const [role, items] of Object.entries(NAV_BY_ROLE)) {
    if (role !== "refractionist") expect(items.some((i) => i.href === "/refraction"), role).toBe(false);
  }
});

/**
 * Every role's menu and landing page as they were before the Specialty EMR
 * (origin/main at 708e6ff, src/lib/access.ts: NAV_BY_ROLE as [href, label,
 * icon], and LANDING). The refractionist is the only change. Updated for the
 * deliberate menu changes since: the Calendar in place of Appointments (feedback
 * Step 2), Summaries (Step 3), Medicine Requests and Ward Stock (Step 4) and the
 * administrator's Step 5 screens (Staff, Module Access, Assets, Inventory
 * Overview, Staff Leave, All Requests, Payroll) and billing payments (Payments,
 * Collections, Discount Approvals). Still no /refraction entry.
 */
const MAIN_NAV: Record<string, [string, string, string][]> = {
  "front_desk": [
    ["/opd","OPD Queue","ClipboardList"],
    ["/patients","Patients","Users"],
    ["/patients/new","Register Patient","UserPlus"],
    ["/calendar","Calendar","CalendarDays"],
    ["/follow-ups","Follow-ups","CalendarCheck"],
    ["/emergency","Casualty","Siren"],
    ["/admissions","Admission Requests","BedDouble"],
    ["/surgeries","Surgeries","Scissors"],
    ["/beds","Bed Board","LayoutGrid"],
    ["/consents","Consents","FileSignature"],
    ["/billing/payments","Payments","IndianRupee"],
    ["/billing/collections","Collections","Banknote"],
  ],
  "doctor": [
    ["/doctor/dashboard","Dashboard","LayoutDashboard"],
    ["/doctor","OPD Queue","ClipboardList"],
    ["/doctor/inpatients","Inpatients","BedDouble"],
    ["/doctor/ai-assist","AI Assist","Bot"],
    ["/summaries","Summaries","ClipboardCheck"],
    ["/medicine-requests","Medicine Requests","Pill"],
    ["/ward-stock","Ward Stock","Layers"],
    ["/emergency","Casualty","Siren"],
    ["/surgeries","Surgeries","Scissors"],
    ["/calendar","Calendar","CalendarDays"],
    ["/follow-ups","Follow-ups","CalendarCheck"],
    ["/patients","Patients","Users"],
    ["/beds","Bed Board","LayoutGrid"],
  ],
  "nurse": [
    ["/nurse","OPD Queue","ClipboardList"],
    ["/nurse/inpatients","Ward Patients","BedDouble"],
    ["/surgeries","Surgeries","Scissors"],
    ["/emergency","Casualty","Siren"],
    ["/medicine-requests","Medicine Requests","Pill"],
    ["/ward-stock","Ward Stock","Layers"],
    ["/pharmacy/indents","Ward Indents","PackageCheck"],
    ["/beds","Bed Board","LayoutGrid"],
    ["/consents","Consents","FileSignature"],
  ],
  "lab": [
    ["/lab","Pending Samples","TestTube"],
    ["/lab/results","Result Entry","FlaskConical"],
    ["/lab/reports","Released Reports","FileCheck"],
  ],
  "radiology": [
    ["/radiology","Worklist","ScanLine"],
    ["/radiology/reports","Reported Studies","FileCheck"],
  ],
  "pharmacy": [
    ["/pharmacy","Dispensing","Pill"],
    ["/pharmacy/requests","Medicine Requests","ClipboardList"],
    ["/pharmacy/stock","Stock","Boxes"],
    ["/pharmacy/indents","Ward Indents","PackageCheck"],
    ["/ward-stock","Ward Stock","Layers"],
  ],
  "insurance": [
    ["/insurance","Pre-Authorisation","ShieldCheck"],
    ["/insurance/claims","Claims","FileSpreadsheet"],
  ],
  "mrd": [
    ["/mrd","Coding Worklist","FileSearch"],
    ["/mrd/records","Case Records","Files"],
    ["/summaries","Summaries","ClipboardCheck"],
    ["/consents","Consents","FileSignature"],
  ],
  "billing": [
    ["/billing","Billable Encounters","Receipt"],
    ["/billing/history","Bill History","Files"],
    ["/billing/payments","Payments","IndianRupee"],
    ["/billing/discounts","Discount Approvals","BadgePercent"],
    ["/billing/collections","Collections","Banknote"],
    ["/insurance/claims","Claims","FileSpreadsheet"],
    ["/patients","Patients","Users"],
  ],
  "admin": [
    ["/dashboard","Dashboard","LayoutDashboard"],
    ["/reports","Reports & MIS","ChartColumn"],
    ["/patients","Patients","Users"],
    ["/calendar","Calendar","CalendarDays"],
    ["/follow-ups","Follow-ups","CalendarCheck"],
    ["/opd","OPD Queue","ClipboardList"],
    ["/emergency","Casualty","Siren"],
    ["/beds","Bed Board","LayoutGrid"],
    ["/surgeries","Surgeries","Scissors"],
    ["/lab","Laboratory","TestTube"],
    ["/radiology","Radiology","ScanLine"],
    ["/pharmacy","Pharmacy","Pill"],
    ["/pharmacy/indents","Ward Indents","PackageCheck"],
    ["/ward-stock","Ward Stock","Layers"],
    ["/insurance","Insurance","ShieldCheck"],
    ["/mrd","Medical Records","FileSearch"],
    ["/summaries","Summaries","ClipboardCheck"],
    ["/billing","Billing","Receipt"],
    ["/billing/discounts","Discount Approvals","BadgePercent"],
    ["/masters","Masters","Settings"],
    ["/staff","Staff","IdCard"],
    ["/module-access","Module Access","KeyRound"],
    ["/assets","Assets","Warehouse"],
    ["/inventory-overview","Inventory Overview","Boxes"],
    ["/staff-leave","Staff Leave","CalendarRange"],
    ["/staff-requests","All Requests","ListChecks"],
    ["/payroll","Payroll","Wallet"],
    // 0033 (owner, 29 Nov 2026): Maintenance, every department request, and Roles & Permissions.
    ["/maintenance","Maintenance","Wrench"],
    ["/all-department-requests","All Dept Requests","PackageSearch"],
    ["/roles-permissions","Roles & Permissions","ShieldCheck"],
    ["/audit","Audit Log","History"],
    // Background Jobs (jobs lane, 30 Nov 2026): the administrator's read-only list of scheduled jobs.
    ["/background-jobs","Background Jobs","Timer"],
    ["/consents","Consents","FileSignature"],
  ],
};
const MAIN_LANDING: Record<string, string> = {
  "front_desk": "/opd",
  "doctor": "/doctor/dashboard",
  "nurse": "/nurse",
  "billing": "/billing",
  "lab": "/lab",
  "radiology": "/radiology",
  "pharmacy": "/pharmacy",
  "insurance": "/insurance",
  "mrd": "/mrd",
  "admin": "/dashboard",
};

// Staff (owner decision, 30 Nov 2026) is a later role with no menu of its own: left out as the refractionist is.
const LATER_ROLES = ["refractionist", "staff"];

test("every role but the refractionist keeps exactly the menu and landing page it had before the Specialty EMR", () => {
  const nav = Object.fromEntries(
    Object.entries(NAV_BY_ROLE)
      .filter(([role]) => !LATER_ROLES.includes(role))
      .map(([role, items]) => [role, items.map((i) => [i.href, i.label, i.icon])])
  );
  expect(nav).toEqual(MAIN_NAV);
  const landing = Object.fromEntries(Object.entries(LANDING).filter(([role]) => !LATER_ROLES.includes(role)));
  expect(landing).toEqual(MAIN_LANDING);
  for (const role of Object.keys(MAIN_LANDING)) expect(landingFor(role), role).toBe(MAIN_LANDING[role]);
});
