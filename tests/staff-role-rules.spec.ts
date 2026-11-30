import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { appUser } from "../src/lib/db/schema";
import {
  ACTION_SCREENS,
  LANDING,
  MODULE_NAV,
  NAV_BY_ROLE,
  NO_PATIENT_ROLES,
  SELF_SERVICE_NAV,
  canAccess,
  canSearchPatients,
  canSeeClinicalFlags,
  canSeeConsentTab,
  canSeeRecordClinical,
  canSeeRecordHistory,
  consentsDashboardKinds,
  landingFor,
  navFor,
  seesPatients,
} from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, CLINICAL_ACTIONS, canAct, type ActionName } from "../src/lib/action-roles";
import { ROLE_LABEL } from "../src/lib/role-labels";
import { MATRIX_ROLES, actionRow, screenMatrix } from "../src/lib/roles-permissions";
import { ROLE_ORDER, ROLE_SCOPE, ROLE_TONE } from "../src/app/login/_picker/roles";
import { BIOMEDICAL_HEAD, DEPARTMENTS, HEADS, LINKED_LOGINS, NEW_ASSETS, NEW_STAFF } from "../src/lib/seed/departments";

/**
 * The staff role and the hospital's departments (owner decisions, 30 Nov
 * 2026), as pure rules: no page, no server, no database.
 *
 *  - "staff" is a role for a non-clinical employee: self-service only (My
 *    Leave, My Requests, Report a Fault, Department Requests), a module's
 *    screens only while granted one, and never a patient: no record, no
 *    search, no patient document, no action that writes patient data.
 *  - The sign-in page has one more chip, Staff, before the administrator.
 *  - The demo seed has the full department set (the earlier seven keep
 *    their places, so their ids), a Head for every department, and a
 *    signed-in login for every Head; the non-clinical departments' Heads are
 *    staff logins; Maintenance goes to the Biomedical & Maintenance head.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");
const ACTIONS = Object.keys(ACTION_ROLES) as ActionName[];
const OTHER_ROLES = Object.keys(NAV_BY_ROLE).filter((r) => r !== "staff");

/* ── The role ────────────────────────────────────────────────────────────── */

test("staff is a role everywhere a role is listed: the column's values, the label, the Users master, the matrix", () => {
  expect(appUser.role.enumValues).toContain("staff");
  expect(ROLE_LABEL.staff).toBe("Staff");
  expect(Object.keys(NAV_BY_ROLE)).toContain("staff");
  expect(Object.keys(LANDING)).toContain("staff");
  expect(MATRIX_ROLES).toContain("staff");
  // saveUser accepts it (its own list), and the Users form offers every ROLE_LABEL key.
  expect(read("src/app/actions/masters.ts")).toMatch(/const ROLES = \[[^\]]*"staff",\s*\] as const;/);
  expect(read("src/app/(app)/masters/users/page.tsx")).toContain("const ROLES = Object.keys(ROLE_LABEL);");
  // No database change: app_user.role has no CHECK in any migration, so nothing to widen.
  const migrations = fs.readdirSync(path.join(REPO, "drizzle")).filter((f) => f.endsWith(".sql"));
  for (const f of migrations) {
    const sql = read(`drizzle/${f}`);
    expect(sql, f).not.toMatch(/ALTER TABLE "app_user"[^;]*CHECK/);
    const table = /CREATE TABLE (?:IF NOT EXISTS )?"app_user" \(([\s\S]*?)\r?\n\);/.exec(sql)?.[1] ?? "";
    expect(table, f).not.toContain("CHECK");
  }
  expect(migrations.some((f) => /CREATE TABLE (?:IF NOT EXISTS )?"app_user"/.test(read(`drizzle/${f}`))), "app_user is created in a migration").toBe(true);
});

test("the staff menu is the self-service screens, plus a granted module's; it lands on My Leave", () => {
  expect(NAV_BY_ROLE.staff).toEqual([]);
  expect(navFor("staff").map((i) => i.href)).toEqual(SELF_SERVICE_NAV.map((i) => i.href));
  expect(SELF_SERVICE_NAV.map((i) => i.label)).toEqual(["My Leave", "My Requests", "Report a Fault", "Department Requests"]);
  expect(navFor("staff", ["maintenance"]).map((i) => i.href)).toEqual([...MODULE_NAV.maintenance.map((i) => i.href), ...SELF_SERVICE_NAV.map((i) => i.href)]);
  expect(landingFor("staff")).toBe("/leave");
  expect(navFor("staff")[0].href, "the landing heads the menu").toBe(landingFor("staff"));
  for (const item of navFor("staff")) expect(canAccess("staff", item.href), item.href).toBe(true);
  for (const p of ["/leave/approvals", "/leave/calendar", "/requests/3", "/dept-requests/4", "/account", "/no-access"]) expect(canAccess("staff", p), p).toBe(true);
  // A module's screens only while granted it.
  for (const [module, items] of Object.entries(MODULE_NAV)) {
    for (const i of items) {
      expect(canAccess("staff", i.href), `${i.href} without ${module}`).toBe(false);
      expect(canAccess("staff", i.href, [module]), `${i.href} with ${module}`).toBe(true);
    }
  }
  expect(canAccess("staff", "/print/payslip/9")).toBe(false);
  expect(canAccess("staff", "/print/payslip/9", ["payroll"])).toBe(true);
});

test("staff never sees a patient: no record, no search, no patient document, no other role's screen", () => {
  expect([...NO_PATIENT_ROLES]).toEqual(["staff"]);
  expect(seesPatients("staff")).toBe(false);
  for (const role of OTHER_ROLES) expect(seesPatients(role), role).toBe(true);
  for (const p of ["/patients/12", "/patients", "/patients/new", "/patients/12/edit", "/patients/12/consents/general/new", "/", "/opd", "/doctor", "/nurse", "/billing", "/lab", "/emergency", "/beds"]) {
    expect(canAccess("staff", p), p).toBe(p === "/");
  }
  // Every patient document (and any later one: the catch-all), whatever the role lists say.
  for (const p of [
    "/print/bill/1",
    "/print/receipt/1",
    "/print/refund/1",
    "/print/collections",
    "/print/prescription/1",
    "/print/discharge-summary/1",
    "/print/lab-report/1",
    "/print/radiology-report/1",
    "/print/ipd-summary/1",
    "/print/consent-general/1",
    "/print/consent-procedure/1",
    "/print/valuables-receipt/1",
    "/print/report-delivery/1",
    "/print/some-later-document/1",
  ]) {
    expect(canAccess("staff", p), p).toBe(false);
    expect(canAccess("staff", p, ["payroll", "assets", "leave", "requests", "maintenance", "department_requests", "inventory_overview"]), `${p} with every module`).toBe(false);
  }
  // Every other role's own screens stay closed to it.
  for (const role of OTHER_ROLES) for (const item of NAV_BY_ROLE[role]) {
    const self = SELF_SERVICE_NAV.some((s) => s.href === item.href);
    expect(canAccess("staff", item.href), `${role} ${item.href}`).toBe(self);
  }
  // Every screen that only runs one action: none of those actions is staff's.
  for (const p of [
    "/surgeries/new",
    "/calendar/new",
    "/emergency/new",
    "/patients/1/consents/general/new",
    "/patients/1/consents/procedure/new",
    "/patients/1/valuables/new",
    "/patients/1/allergies/new",
    "/patients/1/medications/new",
    "/patients/1/report-delivery/new",
  ]) {
    const screen = ACTION_SCREENS.find((s) => s.pattern.test(p));
    expect(screen, `${p} is an action screen`).toBeTruthy();
    expect(canAct("staff", screen!.action), p).toBe(false);
    expect(canAccess("staff", p), p).toBe(false);
  }
  expect(ACTION_SCREENS).toHaveLength(9);
  expect(canSearchPatients("staff")).toBe(false);
  expect(canSeeRecordClinical("staff")).toBe(false);
  expect(canSeeClinicalFlags("staff")).toBe(false);
  expect(canSeeRecordHistory("staff")).toBe(false);
  expect(canSeeConsentTab("staff")).toBe(false);
  expect(consentsDashboardKinds("staff")).toEqual([]);
  // The header's alerts name no audience for it, and the quick view's API asks canAccess for the record.
  expect(read("src/app/api/alerts/route.ts")).not.toMatch(/\bstaff:/);
  expect(read("src/app/api/patients/[id]/summary/route.ts")).toContain("canAccess(user.role, `/patients/${id}`)");
});

test("staff runs exactly the actions every login runs (their own rules decide) and Payroll's while granted it; never a clinical, billing or patient action", () => {
  const mine = ACTIONS.filter((a) => canAct("staff", a)).sort();
  expect(mine).toEqual(
    [
      // Assets (step 5b): the module or the department's head decides.
      "saveAsset",
      "changeAssetCondition",
      "disposeAsset",
      "requestAssetTransfer",
      "decideAssetTransfer",
      "receiveAssetTransfer",
      // Leave and staff requests (5d, 5e): the login's own staff record and reporting line.
      "applyLeave",
      "decideLeave",
      "cancelLeave",
      "setLeaveBalance",
      "raiseRequest",
      "resubmitRequest",
      "withdrawRequest",
      "decideRequest",
      // Maintenance and department requests (0033): the department, the module, the line.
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
      // Payroll (5f): staff is not clinical, so it may be granted Payroll; hasModule decides.
      "saveSalaryStructure",
      "generatePayrollMonth",
      "regeneratePayrollMonth",
      "addPayrollAdjustment",
      "finalisePayrollMonth",
      "recordPayslipPrinted",
    ].sort()
  );
  for (const a of CLINICAL_ACTIONS) expect(canAct("staff", a), a).toBe(false);
  for (const a of ADMIN_REFUSED) expect(canAct("staff", a), a).toBe(false);
  // Each of its actions is one every non-administrator role passes, or Payroll's (never a patient's).
  for (const a of mine) {
    const roles = ACTION_ROLES[a] as readonly string[];
    expect(roles.includes("front_desk") && roles.includes("billing"), a).toBe(true);
  }
  // The Roles & Permissions matrix shows it so: the action's own rule decides.
  for (const a of ACTIONS) expect(actionRow(a).cells.staff === "rule", a).toBe(mine.includes(a));
  const screens = screenMatrix((role, module) => (module === "payroll" && ["doctor", "nurse", "lab", "radiology", "pharmacy", "refractionist"].includes(role) ? "never" : null));
  for (const row of screens) expect(row.cells.staff, row.href).toBe(row.kind === "self" ? "yes" : row.kind === "module" ? "grant" : "no");
});

test("every role check that lists every role lists staff too, in the source and in ACTION_ROLES", () => {
  const dir = path.join(REPO, "src", "app", "actions");
  const everyOther = ["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist"];
  let lists = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of text.matchAll(/\[((?:\s*"[a-z_]+",?)+)\s*\]/g)) {
      const roles = [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
      if (everyOther.every((r) => roles.includes(r))) {
        lists += 1;
        expect(roles, `${f}: ${m[0].slice(0, 60)}`).toContain("staff");
      }
    }
  }
  expect(lists, "the every-role lists in the actions").toBeGreaterThanOrEqual(18);
  for (const a of ACTIONS) {
    const roles = ACTION_ROLES[a] as readonly string[];
    if (everyOther.every((r) => roles.includes(r))) expect(roles, a).toContain("staff");
  }
});

/* ── The sign-in page ────────────────────────────────────────────────────── */

test("the sign-in page has one more chip, Staff, after the desks and before the administrator, in its own colours", () => {
  expect([...ROLE_ORDER]).toEqual(["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff", "admin"]);
  expect(ROLE_SCOPE.staff).toMatch(/no patient records/);
  const css = read("src/app/globals.css");
  for (const token of ["--color-role-staff:", "--color-role-staff-soft:", "--color-role-staff-border:"]) expect(css, token).toContain(token);
  expect(ROLE_TONE.staff.rest).toBe("border-accent-border bg-accent-soft text-accent");
  expect(ROLE_TONE.staff.open).toBe("border-accent bg-accent text-white");
  // One light colour for every role (owner, 30 Nov 2026).
  expect(new Set(Object.values(ROLE_TONE).map((t) => t.rest)).size).toBe(1);
  // A staff login's department is its second line, as a doctor's specialty is.
  const page = read("src/app/login/page.tsx");
  expect(page).toContain(".leftJoin(staff, eq(staff.userId, appUser.id))");
  expect(page).toContain('role === "staff" && u.staffDepartment ? u.staffDepartment');
});

/* ── The seed's departments, Heads and logins ───────────────────────────── */

/** The seeded logins: the ten first (runSeed) and MORE_LOGINS, as name, role and username. */
function seededLogins(): { name: string; role: string; username: string | null }[] {
  const text = read("src/lib/seed/index.ts");
  const consultants = [...text.matchAll(/\{ name: "([^"]+)", qualification:/g)].map((m) => m[1]);
  const name = (raw: string) => raw.replace(/^CONSULTANTS\[(\d+)\]\.name$/, (_, i) => consultants[Number(i)]).replace(/^"|"$/g, "");
  const ten = text.slice(text.indexOf("await db.insert(s.appUser)"), text.indexOf("MORE_LOGINS.map"));
  const first = [...ten.matchAll(/\{ name: ((?:"[^"]+")|CONSULTANTS\[\d+\]\.name), role: "([a-z_]+)"/g)].map((m) => ({ name: name(m[1]), role: m[2], username: null }));
  const block = text.slice(text.indexOf("export const MORE_LOGINS"), text.indexOf("/** Bed counts per ward"));
  const more = [...block.matchAll(/\{ name: ((?:"[^"]+")|CONSULTANTS\[\d+\]\.name), role: "([a-z_]+)", username: "([a-z]+)"/g)].map((m) => ({ name: name(m[1]), role: m[2], username: m[3] }));
  return [...first, ...more];
}

/** The administration foundation's staff records, as name, department and login name. */
function foundationStaff(): { name: string; dept: string; login: string | null }[] {
  const text = read("src/lib/seed/admin-foundation.ts");
  return [...text.matchAll(/\{ key: "[a-z0-9]+", name: "([^"]+)", dept: "([^"]+)",([^\n]*)/g)].map((m) => ({ name: m[1], dept: m[2], login: /login: "([^"]+)"/.exec(m[3])?.[1] ?? null }));
}

/** The doctors' staff records (the leave seed): every consultant's, in Ophthalmology or Medical. */
function doctorStaff(): { name: string; dept: string }[] {
  const text = read("src/lib/seed/index.ts");
  return [...text.matchAll(/\{ name: "([^"]+)", qualification: "[^"]+", regNo: "[^"]+", department: "([^"]+)"/g)].map((m) => ({
    name: m[1],
    dept: m[2] === "Ophthalmology" ? "Ophthalmology" : "Medical",
  }));
}

test("the full department set: the earlier seven first (so their ids stay), then the rest, each once", () => {
  expect(DEPARTMENTS.slice(0, 7)).toEqual(["Administration", "Nursing", "Pharmacy", "OT", "Housekeeping", "Accounts", "Medical"]);
  for (const d of [
    "Front Office",
    "Laboratory",
    "Radiology",
    "Billing",
    "Insurance & TPA",
    "Medical Records",
    "Emergency",
    "ICU",
    "Biomedical & Maintenance",
    "Stores & Purchase",
    "HR",
    "IT",
    "Dietary & Kitchen",
    "Laundry",
    "CSSD",
    "Security",
    "Ophthalmology",
  ])
    expect(DEPARTMENTS, d).toContain(d);
  expect(DEPARTMENTS).toHaveLength(24);
  expect(new Set(DEPARTMENTS.map((d) => d.toLowerCase())).size, "unique, ignoring case (department_name_lower_uniq)").toBe(24);
  // The 5a seed inserts them all in this order; the leave seed's own Medical then finds it there.
  const foundation = read("src/lib/seed/admin-foundation.ts");
  expect(foundation).toContain('import { DEPARTMENTS, type DepartmentName } from "./departments";');
  expect(foundation).toContain(".values(DEPARTMENTS.map((name) => ({ name })))");
  expect(read("src/lib/seed/leave.ts")).toContain('await db.insert(s.department).values({ name: "Medical" }).onConflictDoNothing();');
  // The departments seed runs after the department requests (the first six Heads) and before payroll.
  const index = read("src/lib/seed/index.ts");
  const at = (s: string) => index.indexOf(s);
  expect(at("await seedLeave(")).toBeLessThan(at("await seedHospitalDepartments("));
  expect(at("await seedDepartmentRequests(")).toBeLessThan(at("await seedHospitalDepartments("));
  expect(at("await seedHospitalDepartments(")).toBeLessThan(at("await seedPayroll("));
});

test("new logins are appended, so every earlier login keeps its id; usernames stay unique", () => {
  const logins = seededLogins();
  const names = logins.map((l) => l.name);
  expect(new Set(names).size, "each login's name is unique (the seeds find logins by name)").toBe(names.length);
  const firstNew = names.indexOf("Sr. Beena Mathew");
  expect(firstNew, "the first Head login added on 30 Nov 2026").toBeGreaterThan(names.indexOf("Joseph Mathew"));
  // The Heads' eleven, then the four doctors of the new specialty templates (0036) and the twenty-eight of 0037, appended after them.
  expect(logins.slice(firstNew, firstNew + 11).map((l) => l.name)).toEqual([
    "Sr. Beena Mathew",
    "Sr. Nirmala Fernandes",
    "Savitri Devi",
    "Venkatesh Iyengar",
    "Karthik Subramanian",
    "Mahesh Gupta",
    "Siddharth Rane",
    "Usha Raghavan",
    "Chandrakant More",
    "Jayanthi Krishnamurthy",
    "Mohammed Rafiq",
  ]);
  expect(logins.slice(firstNew + 11).map((l) => `${l.name} (${l.role})`)).toEqual([
    "Dr. Rajesh Krishnamurthy (doctor)",
    "Dr. Prashanth Shetty (doctor)",
    "Dr. Suresh Babu Naidu (doctor)",
    "Dr. Ayesha Fathima (doctor)",
    // Every clinical department its own template (0037): two per new specialty, then a second for each of the four above.
    "Dr. Vivek Menon (doctor)",
    "Dr. Nandita Banerjee (doctor)",
    "Dr. Sanjay Deshmukh (doctor)",
    "Dr. Rukhsana Ansari (doctor)",
    "Dr. Gaurav Malhotra (doctor)",
    "Dr. Kalpana Iyer (doctor)",
    "Dr. Manpreet Singh Gill (doctor)",
    "Dr. Shruti Patwardhan (doctor)",
    "Dr. Ritu Saxena (doctor)",
    "Dr. Arun Pillai (doctor)",
    "Dr. Smita Bhattacharya (doctor)",
    "Dr. Nikhil Joshi (doctor)",
    "Dr. Ashok Varghese (doctor)",
    "Dr. Pallavi Sinha (doctor)",
    "Dr. Ananya Rathore (doctor)",
    "Dr. Tushar Kale (doctor)",
    "Dr. Vinod Chauhan (doctor)",
    "Dr. Vandana Hiremath (doctor)",
    "Dr. Amit Thakkar (doctor)",
    "Dr. Snehal Gokhale (doctor)",
    "Dr. Girish Bhat (doctor)",
    "Dr. Preeti Choudhary (doctor)",
    "Nilesh Kadam (doctor)",
    "Shweta Kapoor (doctor)",
    "Dr. Swapna Kurian (doctor)",
    "Dr. Madhuri Sharma (doctor)",
    "Dr. Tanvi Mohanty (doctor)",
    "Dr. Sameer Kazi (doctor)",
  ]);
  const usernames = logins.flatMap((l) => (l.username ? [l.username] : []));
  expect(new Set(usernames).size).toBe(usernames.length);
  // The ten first logins take the first name as username (usernameFor): none of the new ones collides.
  const tenUsernames = logins.filter((l) => !l.username).map((l) => (l.role === "admin" ? "admin" : l.name.replace(/^(Dr|Sr)\.\s+/, "").split(/\s+/)[0].toLowerCase()));
  for (const u of usernames) expect(tenUsernames, u).not.toContain(u);
});

/** Each department's Head's login role (owner decision 3, 30 Nov 2026). */
const HEAD_ROLE: Record<string, string> = {
  Administration: "admin",
  Nursing: "nurse",
  Pharmacy: "pharmacy",
  OT: "nurse",
  Housekeeping: "staff",
  Accounts: "staff",
  Medical: "doctor",
  "Front Office": "front_desk",
  Laboratory: "lab",
  Radiology: "radiology",
  Billing: "billing",
  "Insurance & TPA": "insurance",
  "Medical Records": "mrd",
  Emergency: "nurse",
  ICU: "nurse",
  "Biomedical & Maintenance": "staff",
  "Stores & Purchase": "staff",
  // The HR Manager already signs in (an administrator login): no second HR head is invented.
  HR: "admin",
  IT: "staff",
  "Dietary & Kitchen": "staff",
  Laundry: "staff",
  CSSD: "staff",
  Security: "staff",
  Ophthalmology: "doctor",
};

test("every department has one Head: a staff record of that department, signed in with a login of the expected role", () => {
  expect(HEADS.map((h) => h.dept).sort()).toEqual([...DEPARTMENTS].sort());
  expect(Object.keys(HEAD_ROLE).sort()).toEqual([...DEPARTMENTS].sort());
  const logins = new Map(seededLogins().map((l) => [l.name, l]));
  const foundation = foundationStaff();
  expect(foundation.length, "the 5a staff list").toBe(31);
  const records = [
    ...foundation.map((p) => ({ name: p.name, dept: p.dept, login: p.login ?? LINKED_LOGINS.find((l) => l.staff === p.name)?.login ?? null })),
    ...doctorStaff().map((d) => ({ name: d.name, dept: d.dept, login: d.name })),
    ...NEW_STAFF.map((p) => ({ name: p.name, dept: p.dept as string, login: p.login })),
  ];
  expect(new Set(records.map((r) => r.name)).size, "one staff record per person").toBe(records.length);
  const linked = records.flatMap((r) => (r.login ? [r.login] : []));
  expect(new Set(linked).size, "a login is linked to one staff record (staff_user_id_unique)").toBe(linked.length);
  for (const h of HEADS) {
    const rec = records.find((r) => r.name === h.head);
    expect(rec, `${h.dept}: ${h.head} has a staff record`).toBeTruthy();
    expect(rec!.dept, `${h.head} works in ${h.dept}`).toBe(h.dept);
    expect(rec!.login, `${h.head} signs in`).toBeTruthy();
    const login = logins.get(rec!.login!);
    expect(login, `${h.head}'s login is seeded`).toBeTruthy();
    expect(login!.role, `${h.dept}'s Head's role`).toBe(HEAD_ROLE[h.dept]);
  }
  // Every staff login is a department's Head, so each one-click staff profile is that department's demo login.
  for (const l of seededLogins().filter((x) => x.role === "staff")) expect(HEADS.some((h) => h.head === l.name), l.name).toBe(true);
  // The Maintenance grant: the Biomedical & Maintenance head, a staff login; Harish Kamath keeps his.
  expect(HEADS.find((h) => h.dept === "Biomedical & Maintenance")?.head).toBe(BIOMEDICAL_HEAD);
  expect(logins.get(BIOMEDICAL_HEAD)?.role).toBe("staff");
  expect(read("src/lib/seed/maintenance.ts")).toContain('const MAINTENANCE_LOGIN = "Harish Kamath";');
});

test("the new staff records: managers first, each reporting line to someone on record, numbered apart from the earlier ones", () => {
  const known = new Set([...foundationStaff().map((p) => p.name), ...doctorStaff().map((d) => d.name)]);
  for (const p of NEW_STAFF) {
    if (p.reportsTo) expect(known.has(p.reportsTo), `${p.name} reports to ${p.reportsTo}, an earlier record`).toBe(true);
    known.add(p.name);
    expect(DEPARTMENTS, p.name).toContain(p.dept);
  }
  // RFH-0201 on (5a uses RFH-0001 to 0031, the doctors RFH-0101 on).
  expect(read("src/lib/seed/departments.ts")).toContain("employeeNo: `RFH-${String(201 + i).padStart(4, \"0\")}`");
  expect(NEW_STAFF.length).toBeLessThan(99);
  // Payroll pays every new designation (the register lists nobody new as "structure not set").
  const payroll = read("src/lib/seed/payroll.ts");
  for (const d of new Set(NEW_STAFF.map((p) => p.designation))) expect(payroll, d).toMatch(new RegExp(`(?:"${d}"|\\b${d}): pay\\(`));
  // The ophthalmologists' records are in Ophthalmology (the leave seed), so its Head is one of them.
  expect(read("src/lib/seed/leave.ts")).toContain('departmentId: d.specialty === "Ophthalmology" && ophthalmology ? ophthalmology.id : medical.id,');
});

test("the new departments' assets: tags of their own, never an earlier asset's, in several new departments", () => {
  const earlier = [...new Set([...read("src/lib/seed/assets.ts").matchAll(/tag: "(RFH-[A-Z]{2}-\d{4})"/g)].map((m) => m[1]))];
  expect(earlier.length, "the 5b seed's 26 assets").toBe(26);
  const tags = NEW_ASSETS.map((a) => a.tag);
  expect(new Set(tags).size).toBe(tags.length);
  for (const t of tags) expect(earlier, t).not.toContain(t);
  const depts = new Set(NEW_ASSETS.map((a) => a.dept));
  for (const d of depts) expect(DEPARTMENTS.indexOf(d), d).toBeGreaterThanOrEqual(7);
  expect(depts.size).toBeGreaterThanOrEqual(8);
});
