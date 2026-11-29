import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { MODULE_NAV, NAV_BY_ROLE, SELF_SERVICE_NAV } from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, canAct, type ActionName } from "../src/lib/action-roles";
import {
  ACTION_GROUPS,
  MATRIX_ROLES,
  actionLabel,
  actionMatrix,
  actionRow,
  isAnyLogin,
  screenMatrix,
} from "../src/lib/roles-permissions";
import { ADMIN_MODULES } from "../src/lib/db/schema";
import { headsRefusal, hodRolesOf, hodWarning, type HodCandidate } from "../src/lib/hod-rules";

/**
 * Roles & Permissions and the Head of Department (0033, owner 29 Nov 2026),
 * as pure rules: no page, no server, no database.
 *
 *  - The read-only matrix is built from the configuration the server
 *    enforces: every menu screen, every role, every action with the roles
 *    its role check lets through, the administrator's refusals marked.
 *  - The administrator names one head and an optional deputy per department:
 *    staff of that department still working here, never the same record.
 *  - saveDepartmentHeads is the administrator's, locks the department, and
 *    claims the form's one-time token.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");
const ROLES = Object.keys(NAV_BY_ROLE);
const ACTIONS = Object.keys(ACTION_ROLES) as ActionName[];


/* ── Screens ─────────────────────────────────────────────────────────────── */

test("the screen matrix has every role as a column and every menu screen once, marked by where it comes from", () => {
  expect([...MATRIX_ROLES]).toEqual(ROLES);
  const rows = screenMatrix();
  const hrefs = rows.map((r) => r.href);
  expect(new Set(hrefs).size, "each screen once").toBe(hrefs.length);
  for (const r of rows) expect(Object.keys(r.cells).sort(), r.href).toEqual([...ROLES].sort());

  // Every NAV_BY_ROLE entry appears, ticked for each role whose menu has it.
  for (const role of ROLES) {
    for (const item of NAV_BY_ROLE[role]) {
      const row = rows.find((r) => r.href === item.href);
      expect(row, `${role} ${item.href}`).toBeTruthy();
      expect(row!.cells[role], `${role} ${item.href}`).toBe("yes");
    }
  }
  // A role screen is ticked exactly where a menu has it.
  for (const row of rows.filter((r) => r.kind === "role")) {
    for (const role of ROLES) {
      expect(row.cells[role], `${role} ${row.href}`).toBe(NAV_BY_ROLE[role].some((i) => i.href === row.href) ? "yes" : "no");
    }
  }
  // Module screens: the administrator always, anyone else by grant.
  const moduleHrefs = Object.values(MODULE_NAV).flat().map((i) => i.href);
  expect(rows.filter((r) => r.kind === "module").map((r) => r.href).sort()).toEqual([...moduleHrefs].sort());
  for (const row of rows.filter((r) => r.kind === "module")) {
    expect(row.module, row.href).toBeTruthy();
    expect(row.cells.admin, row.href).toBe("yes");
    for (const role of ROLES.filter((r) => r !== "admin")) expect(row.cells[role], `${role} ${row.href}`).toBe("grant");
  }
  // Self-service screens: every login, last.
  const self = rows.filter((r) => r.kind === "self");
  expect(self.map((r) => r.href)).toEqual(SELF_SERVICE_NAV.map((i) => i.href));
  for (const row of self) for (const role of ROLES) expect(row.cells[role]).toBe("yes");
  expect(rows.slice(-self.length).map((r) => r.kind)).toEqual(self.map(() => "self"));
  // The 0033 entries are there.
  for (const h of ["/maintenance", "/all-department-requests", "/roles-permissions", "/report-fault", "/dept-requests"]) expect(hrefs, h).toContain(h);
  expect(rows.find((r) => r.href === "/roles-permissions")?.cells).toEqual(Object.fromEntries(ROLES.map((r) => [r, r === "admin" ? "yes" : "no"])));
});

test("a module never grantable to a role (payroll for a clinical role) shows as closed to that role", () => {
  const clinical = ["doctor", "nurse", "lab", "radiology", "pharmacy", "refractionist"];
  const rows = screenMatrix((role, module) => (module === "payroll" && clinical.includes(role) ? "never" : null));
  const payroll = rows.find((r) => r.href === "/payroll")!;
  for (const role of clinical) expect(payroll.cells[role], role).toBe("no");
  for (const role of ["front_desk", "billing", "insurance", "mrd"]) expect(payroll.cells[role], role).toBe("grant");
  expect(payroll.cells.admin).toBe("yes");
  // The page passes grantRefusal from @/lib/modules.
  expect(read("src/app/(app)/roles-permissions/page.tsx")).toMatch(/screenMatrix\(\(role, module\) => \(isAdminModule\(module\) \? grantRefusal\(role, module\) : null\)\)/);
});

/* ── Actions ─────────────────────────────────────────────────────────────── */

test("every action is in exactly one group, and the matrix shows each once", () => {
  const listed = ACTION_GROUPS.flatMap((g) => g.actions);
  expect(new Set(listed).size, "no action in two groups").toBe(listed.length);
  expect([...listed].sort(), "every ACTION_ROLES action is grouped").toEqual([...ACTIONS].sort());
  const shown = actionMatrix().flatMap((g) => g.rows.map((r) => r.action));
  expect([...shown].sort()).toEqual([...ACTIONS].sort());
  expect(actionMatrix().map((g) => g.title), "no Other group while every action is placed").not.toContain("Other");
});

test("each action's cells follow ACTION_ROLES and canAct: refused to the administrator where ADMIN_REFUSED says", () => {
  for (const a of ACTIONS) {
    const row = actionRow(a);
    const roles = ACTION_ROLES[a] as readonly string[];
    expect(Object.keys(row.cells).sort(), a).toEqual([...ROLES].sort());
    expect(row.adminRefused, a).toBe(ADMIN_REFUSED.has(a));
    expect(row.anyLogin, a).toBe(ROLES.every((r) => roles.includes(r)));
    for (const role of ROLES) {
      const cell = row.cells[role];
      if (role === "admin" && ADMIN_REFUSED.has(a)) expect(cell, `${a} admin`).toBe("refused");
      else if (!canAct(role, a)) expect(cell, `${a} ${role}`).toBe("no");
      else expect(["yes", "rule"], `${a} ${role}`).toContain(cell);
      // Nothing is shown as allowed that the role check refuses, nor refused that it allows.
      expect(cell === "yes" || cell === "rule", `${a} ${role}`).toBe(canAct(role, a));
    }
  }
  // The administrator's refusals are the clinical and billing safety list, every one marked.
  const refused = ACTIONS.filter((a) => actionRow(a).cells.admin === "refused");
  expect(refused.sort()).toEqual([...ADMIN_REFUSED].sort());
  for (const a of ["addPrescription", "voidBill", "takeReceipt", "recordDose"] as ActionName[]) expect(actionRow(a).cells.admin, a).toBe("refused");
  // Open to every login: the action's own rule decides, for every role.
  for (const a of ["reportFault", "raiseDepartmentRequest", "saveAsset", "applyLeave"] as ActionName[]) {
    expect(isAnyLogin(a), a).toBe(true);
    for (const role of ROLES) expect(actionRow(a).cells[role], `${a} ${role}`).toBe("rule");
  }
  // Payroll: the roles it lists only by grant (never a clinical role); the administrator has every module.
  const pay = actionRow("generatePayrollMonth");
  expect(pay.moduleGated).toBe(true);
  expect(pay.cells.admin).toBe("yes");
  expect(pay.cells.billing).toBe("rule");
  expect(pay.cells.doctor).toBe("no");
  // The administrator's own actions.
  expect(actionRow("saveDepartmentHeads").cells).toEqual(Object.fromEntries(ROLES.map((r) => [r, r === "admin" ? "yes" : "no"])));
});

test("action names read as words, acronyms in capitals", () => {
  expect(actionLabel("saveDepartment")).toBe("Save department");
  expect(actionLabel("bookOpdVisit")).toBe("Book OPD visit");
  expect(actionLabel("saveIcdCode")).toBe("Save ICD code");
  expect(actionLabel("saveDepartmentHeads")).toBe("Name a department's head and deputy");
  for (const a of ACTIONS) {
    const label = actionLabel(a);
    expect(label, a).toMatch(/^[A-Z]/);
    expect(label, `${a}: no camelCase left`).not.toMatch(/[a-z][A-Z]/);
    expect(label, `${a}: no em dash`).not.toContain("—");
  }
});

/* ── Modules ─────────────────────────────────────────────────────────────── */

test("the seven modules, each with its label and hint, are listed on Roles & Permissions and offered on Module Access", () => {
  const modules = [...ADMIN_MODULES];
  expect(modules).toEqual(["assets", "inventory_overview", "payroll", "leave", "requests", "maintenance", "department_requests"]);
  const src = read("src/lib/modules.ts");
  for (const m of modules) {
    expect(src, `${m} has a label`).toMatch(new RegExp(`\\b${m}: "[^"]+"`));
    expect(src, `${m} has a hint`).toMatch(new RegExp(`\\b${m}:\\s*"[^"]{10,}`));
    expect(Object.keys(MODULE_NAV), `${m} has its screens`).toContain(m);
  }
  // Both screens list every module from ADMIN_MODULES, never a hard-coded few.
  const page = read("src/app/(app)/roles-permissions/page.tsx");
  expect(page).toMatch(/ADMIN_MODULES\.map\(\(m\) =>/);
  expect(page).toContain("ADMIN_MODULE_LABEL[m]");
  expect(page).toContain("ADMIN_MODULE_HINT[m]");
  expect(page, "who holds each: the active grants").toMatch(/\.where\(isNull\(moduleAccessGrant\.revokedAt\)\)/);
  expect(page, "a link to change grants").toContain('href="/module-access"');
  expect(page, "the administrator's screen opens only through the access check").toContain("await requirePageAccess();");
  const access = read("src/app/(app)/module-access/page.tsx");
  expect(access).toMatch(/\{ADMIN_MODULES\.map\(\(m\) => \(\s*<option key=\{m\} value=\{m\}>/);
  // Payroll's clinical refusal stays in the grant action.
  expect(read("src/app/actions/administration.ts")).toMatch(/const refusal = grantRefusal\(user\.role, module\);\s*if \(refusal\) throw new Refused\(refusal\);/);
  expect(src).toMatch(/if \(module === "payroll" && isClinicalRole\(role\)\)/);
});

/* ── Head of Department ──────────────────────────────────────────────────── */

const DEPT = { id: 3, name: "Nursing" };
const people = new Map<number, HodCandidate>([
  [1, { id: 1, name: "Asha", departmentId: 3, status: "active" }],
  [2, { id: 2, name: "Bala", departmentId: 3, status: "active" }],
  [3, { id: 3, name: "Chitra", departmentId: 4, status: "active" }],
  [4, { id: 4, name: "Deepa", departmentId: 3, status: "left" }],
]);

test("a head and a deputy: staff of the department still working here, never the same record; either may be cleared", () => {
  expect(headsRefusal(DEPT, 1, 2, people)).toBeNull();
  expect(headsRefusal(DEPT, 1, null, people)).toBeNull();
  expect(headsRefusal(DEPT, null, 2, people)).toBeNull();
  expect(headsRefusal(DEPT, null, null, people)).toBeNull();
  expect(headsRefusal(DEPT, 1, 1, people)).toBe("The head and the deputy must be two different staff members.");
  expect(headsRefusal(DEPT, 3, null, people)).toBe("Chitra works in another department. Choose a staff member of Nursing.");
  expect(headsRefusal(DEPT, 1, 3, people)).toBe("Chitra works in another department. Choose a staff member of Nursing.");
  expect(headsRefusal(DEPT, 4, null, people)).toBe("Deepa has left. Choose a staff member of Nursing who is still working here.");
  expect(headsRefusal(DEPT, 99, null, people)).toBe("Choose the head from the list.");
  expect(headsRefusal(DEPT, null, 99, people)).toBe("Choose the deputy from the list.");
});

test("who acts for a department: an active record, still in it, of an active department", () => {
  const depts = [
    { id: 3, name: "Nursing", active: true, headStaffId: 1, deputyStaffId: 2 },
    { id: 4, name: "Pharmacy", active: true, headStaffId: 1, deputyStaffId: null },
    { id: 5, name: "Old Ward", active: false, headStaffId: 2, deputyStaffId: null },
  ];
  expect(hodRolesOf({ id: 1, departmentId: 3, status: "active" }, depts)).toEqual([{ departmentId: 3, departmentName: "Nursing", role: "head" }]);
  expect(hodRolesOf({ id: 2, departmentId: 3, status: "active" }, depts)).toEqual([{ departmentId: 3, departmentName: "Nursing", role: "deputy" }]);
  expect(hodRolesOf({ id: 2, departmentId: 5, status: "active" }, depts), "an inactive department").toEqual([]);
  expect(hodRolesOf({ id: 1, departmentId: 3, status: "left" }, depts), "left").toEqual([]);
  expect(hodRolesOf({ id: 9, departmentId: 3, status: "active" }, depts), "named nowhere").toEqual([]);
});

test("the Departments screen warns where a named head or deputy cannot act, a head without a login first among them", () => {
  const ok = { name: "Asha", departmentId: 3, status: "active", userId: 7, loginActive: true };
  expect(hodWarning(3, ok)).toBeNull();
  expect(hodWarning(3, { ...ok, userId: null, loginActive: null })).toBe(
    "Asha has no login, so cannot raise department requests. Link a login on the staff record."
  );
  expect(hodWarning(3, { ...ok, loginActive: false })).toBe("Asha's login is disabled, so cannot raise department requests.");
  expect(hodWarning(3, { ...ok, status: "left" })).toBe("Asha has left. Name someone else.");
  expect(hodWarning(4, ok)).toBe("Asha now works in another department. Name someone of this department.");
  const page = read("src/app/(app)/masters/departments/page.tsx");
  expect(page).toContain("hodWarning(");
  expect(page).toContain('"No login"');
});

test("hodRoleOf is exported from @/lib/hod with the shape the department requests use", () => {
  const src = read("src/lib/hod.ts");
  expect(src).toContain('import "server-only";');
  // The shape is named HodAssignment (merged with the department requests, 29 Nov 2026).
  expect(src).toContain("export type HodAssignment = { departmentId: number; departmentName: string; role: HodRole };");
  expect(src).toContain("export async function hodRoleOf(userId: number): Promise<HodAssignment[]>");
  expect(src).toContain("return hodRolesOf(person, named);");
  expect(read("src/lib/hod-rules.ts")).toContain('export type HodRole = "head" | "deputy";');
});

test("saveDepartmentHeads: the administrator's, under the department's row lock, with the one-time token, audited", () => {
  const src = read("src/app/actions/administration.ts");
  const start = src.indexOf("export async function saveDepartmentHeads(fd: FormData): Promise<void> {");
  expect(start).toBeGreaterThan(-1);
  const body = src.slice(start, src.indexOf("\nexport async function", start + 10));
  expect(body.split("\n")[1].trim(), "the role check is its first statement").toBe('const me = await authorize(["admin"], "saveDepartmentHeads");');
  expect(ACTION_ROLES.saveDepartmentHeads).toEqual(["admin"]);
  expect(canAct("admin", "saveDepartmentHeads")).toBe(true);
  for (const role of ROLES.filter((r) => r !== "admin")) expect(canAct(role, "saveDepartmentHeads"), role).toBe(false);
  expect(body).toContain('const sent = submissionOf(fd, "saveDepartmentHeads", me.id);');
  expect(body).toContain("await sentOnce(back, () =>");
  const tx = body.slice(body.indexOf("db.transaction("));
  const lock = tx.indexOf('.where(eq(department.id, id)).for("update")');
  expect(lock, "the department row is locked").toBeGreaterThan(-1);
  expect(tx.indexOf('.for("share")'), "the chosen staff records are locked against a move").toBeGreaterThan(lock);
  const check = tx.indexOf("headsRefusal(before, headId, deputyId, people)");
  expect(check, "checked under the lock").toBeGreaterThan(lock);
  const claim = tx.indexOf("await claimSubmission(tx, sent);");
  expect(claim, "the token is claimed after the checks").toBeGreaterThan(check);
  const write = tx.indexOf("await tx.update(department).set({ headStaffId: headId, deputyStaffId: deputyId })");
  expect(write, "and just before the write").toBeGreaterThan(claim);
  expect(tx.indexOf('entity: "department"'), "its audit row in the same transaction").toBeGreaterThan(write);
  expect(body, "a replay of a saved form is told it was sent").toMatch(/if \(await alreadySubmitted\(sent\)\) await alreadySent\(back\);/);
  // The form: NoImplicitSubmit first, then the token.
  const page = read("src/app/(app)/masters/departments/page.tsx");
  expect(page).toMatch(/<form action=\{saveDepartmentHeads\}>\s*<NoImplicitSubmit \/>\s*<SubmissionToken \/>/);
});
