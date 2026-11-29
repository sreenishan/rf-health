import { inArray } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { isClinicalRole } from "@/lib/modules";
import { DEPARTMENTS, type DepartmentName } from "./departments";
import type { Db } from "./index";

/**
 * Demo departments, staff and module grants (hospital feedback step 5a,
 * migration 0025). Runs after the logins exist. Every name is fictional.
 *
 *  - Six departments: Administration, Nursing, Pharmacy, OT, Housekeeping,
 *    Accounts; then Medical (which the leave seed fills with the doctors)
 *    and the rest of the hospital's departments (owner decision, 30 Nov
 *    2026; DEPARTMENTS in ./departments), appended in that order so each
 *    earlier department keeps its id.
 *  - 31 staff with reporting lines up to the Hospital Administrator. The
 *    desks' demo logins are linked to their staff records (front desk,
 *    nurses, pharmacists, billing, medical records, the administrators);
 *    doctors are consultants and have no staff record here. Where a later
 *    department is the person's own (30 Nov 2026) the record is in it: the
 *    front office in Front Office, the medical records officer in Medical
 *    Records, the HR manager in HR, the ICU sister and her staff nurse in
 *    ICU, the billing executives in Billing (same records, ids, managers and
 *    designations as before). OT technicians,
 *    ward boys and housekeeping staff have no login, and one ward boy has
 *    left (he keeps his record and drops off the pickers). The OT nurse in
 *    charge reports to the Nursing Superintendent, across departments.
 *  - Three module grants to non-clinical logins: Inventory Overview to a
 *    billing login, Payroll to the accountant's billing login, Leave approvals
 *    to the front office supervisor. Granted by the Hospital Administrator.
 *
 * Written as the actions write them (one active grant per login and module,
 * grantee_role from the login). A login missing from this database is left
 * unlinked, never invented.
 */

type Dept = DepartmentName;

type SeedStaff = {
  key: string;
  name: string;
  dept: Dept;
  designation: string;
  joined: string;
  phone?: string;
  /** The `key` of the manager. */
  reportsTo?: string;
  /** The demo login's name, when the person signs in. */
  login?: string;
  leftOn?: string;
};

const STAFF: SeedStaff[] = [
  // Administration
  { key: "admin", name: "Raghavendra Shetty", dept: "Administration", designation: "Hospital Administrator", joined: "2015-04-01", phone: "98450 10001", login: "Hospital Administrator" },
  { key: "ao", name: "Vikram Patil", dept: "Administration", designation: "Administrative Officer", joined: "2017-06-12", phone: "98450 10002", reportsTo: "admin", login: "Vikram Patil" },
  { key: "hr", name: "Sudha Ramesh", dept: "HR", designation: "HR Manager", joined: "2018-01-08", phone: "98450 10003", reportsTo: "admin", login: "Sudha Ramesh" },
  { key: "fo", name: "Sujatha Kumari", dept: "Front Office", designation: "Front Office Supervisor", joined: "2016-09-19", reportsTo: "ao", login: "Sujatha Kumari" },
  { key: "fo2", name: "Anjali Deshpande", dept: "Front Office", designation: "Front Office Executive", joined: "2021-02-15", reportsTo: "fo", login: "Anjali Deshpande" },
  { key: "fo3", name: "Harish Kamath", dept: "Front Office", designation: "Front Office Executive", joined: "2023-07-03", reportsTo: "fo", login: "Harish Kamath" },
  { key: "mrd", name: "Lakshmi Narayanan", dept: "Medical Records", designation: "Medical Records Officer", joined: "2019-11-25", reportsTo: "ao", login: "Lakshmi Narayanan" },
  // Nursing
  { key: "ns", name: "Sr. Mary Thomas", dept: "Nursing", designation: "Nursing Superintendent", joined: "2014-08-01", phone: "98450 10011", reportsTo: "admin", login: "Sr. Mary Thomas" },
  { key: "ward", name: "Sr. Revathi Pillai", dept: "Nursing", designation: "Ward Sister", joined: "2017-03-20", reportsTo: "ns", login: "Sr. Revathi Pillai" },
  { key: "icu", name: "Sr. Grace D'Souza", dept: "ICU", designation: "ICU Sister In-charge", joined: "2018-05-14", reportsTo: "ns", login: "Sr. Grace D'Souza" },
  { key: "sn1", name: "Shalini Gaikwad", dept: "Nursing", designation: "Staff Nurse", joined: "2022-01-10", reportsTo: "ward", login: "Shalini Gaikwad" },
  { key: "sn2", name: "Anitha Joseph", dept: "ICU", designation: "Staff Nurse", joined: "2023-04-17", reportsTo: "icu" },
  { key: "sn3", name: "Bindu Varghese", dept: "Nursing", designation: "Staff Nurse", joined: "2024-06-03", reportsTo: "ward" },
  // Pharmacy
  { key: "cp", name: "Deepak Hegde", dept: "Pharmacy", designation: "Chief Pharmacist", joined: "2016-02-01", reportsTo: "admin", login: "Deepak Hegde" },
  { key: "ph1", name: "Pooja Bhosale", dept: "Pharmacy", designation: "Pharmacist", joined: "2020-08-24", reportsTo: "cp", login: "Pooja Bhosale" },
  { key: "ph2", name: "Imran Qureshi", dept: "Pharmacy", designation: "Pharmacist", joined: "2022-10-05", reportsTo: "cp", login: "Imran Qureshi" },
  { key: "st", name: "Suresh Gowda", dept: "Pharmacy", designation: "Store Assistant", joined: "2021-12-13", reportsTo: "cp" },
  // OT (the nurse in charge reports to the Nursing Superintendent)
  { key: "ot", name: "Sr. Beena Mathew", dept: "OT", designation: "OT Nurse In-charge", joined: "2017-10-09", reportsTo: "ns" },
  { key: "ot1", name: "Prakash Yadav", dept: "OT", designation: "OT Technician", joined: "2019-07-22", reportsTo: "ot" },
  { key: "ot2", name: "Ramesh Naik", dept: "OT", designation: "OT Technician", joined: "2022-03-14", reportsTo: "ot" },
  { key: "ot3", name: "Mohan Lal", dept: "OT", designation: "OT Attendant", joined: "2023-09-04", reportsTo: "ot" },
  // Housekeeping (no logins; one ward boy has left)
  { key: "hk", name: "Savitri Devi", dept: "Housekeeping", designation: "Housekeeping Supervisor", joined: "2016-05-16", reportsTo: "ao" },
  { key: "wb1", name: "Raju Kumar", dept: "Housekeeping", designation: "Ward Boy", joined: "2020-02-03", reportsTo: "hk" },
  { key: "wb2", name: "Basavaraj Patil", dept: "Housekeeping", designation: "Ward Boy", joined: "2021-08-16", reportsTo: "hk" },
  { key: "hk1", name: "Kamala Bai", dept: "Housekeeping", designation: "Housekeeping Staff", joined: "2019-01-21", reportsTo: "hk" },
  { key: "hk2", name: "Selvi Murugan", dept: "Housekeeping", designation: "Housekeeping Staff", joined: "2024-03-11", reportsTo: "hk" },
  { key: "wb3", name: "Ganesh Pawar", dept: "Housekeeping", designation: "Ward Boy", joined: "2022-05-02", reportsTo: "hk", leftOn: "2026-09-30" },
  // Accounts
  { key: "acm", name: "Venkatesh Iyengar", dept: "Accounts", designation: "Accounts Manager", joined: "2015-11-02", phone: "98450 10041", reportsTo: "admin" },
  { key: "be1", name: "Ravi Teja", dept: "Billing", designation: "Billing Executive", joined: "2019-04-08", reportsTo: "acm", login: "Ravi Teja" },
  { key: "be2", name: "Farhan Shaikh", dept: "Billing", designation: "Billing Executive", joined: "2021-06-21", reportsTo: "acm", login: "Farhan Shaikh" },
  { key: "acc", name: "Manoj Iyer", dept: "Accounts", designation: "Accountant", joined: "2018-12-03", reportsTo: "acm", login: "Manoj Iyer" },
];

/** Module grants: the login's name, the module, and how many days ago it was granted. */
const GRANTS: { login: string; module: (typeof s.ADMIN_MODULES)[number]; daysAgo: number }[] = [
  { login: "Ravi Teja", module: "inventory_overview", daysAgo: 6 },
  { login: "Manoj Iyer", module: "payroll", daysAgo: 6 },
  { login: "Sujatha Kumari", module: "leave", daysAgo: 3 },
];

export async function seedAdminFoundation(db: Db, now: Date): Promise<void> {
  // ── Departments (in DEPARTMENTS' order, so the six first keep ids 1 to 6 and Medical 7) ──
  await db
    .insert(s.department)
    .values(DEPARTMENTS.map((name) => ({ name })))
    .onConflictDoNothing();
  const deptId = new Map((await db.select().from(s.department)).map((d) => [d.name, d.id]));

  // ── Logins by name (each demo login's name is unique) ────────────────────
  const names = [...new Set([...STAFF.flatMap((p) => (p.login ? [p.login] : [])), ...GRANTS.map((g) => g.login), "Hospital Administrator"])];
  const logins = await db
    .select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role })
    .from(s.appUser)
    .where(inArray(s.appUser.name, names));
  const loginNamed = new Map(logins.map((l) => [l.name, l]));
  const admin = loginNamed.get("Hospital Administrator");

  // ── Staff, managers first (the list is in that order), so each reports_to exists ──
  const staffId = new Map<string, number>();
  for (const [i, p] of STAFF.entries()) {
    const dept = deptId.get(p.dept);
    if (!dept) continue;
    const [row] = await db
      .insert(s.staff)
      .values({
        name: p.name,
        employeeNo: `RFH-${String(i + 1).padStart(4, "0")}`,
        departmentId: dept,
        designation: p.designation,
        joiningDate: p.joined,
        phone: p.phone ?? null,
        status: p.leftOn ? "left" : "active",
        leftOn: p.leftOn ?? null,
        reportsTo: p.reportsTo ? (staffId.get(p.reportsTo) ?? null) : null,
        userId: p.login ? (loginNamed.get(p.login)?.id ?? null) : null,
        createdBy: admin?.id ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: s.staff.id });
    if (row) staffId.set(p.key, row.id);
  }

  // ── Module grants ───────────────────────────────────────────────────────
  if (!admin) return;
  for (const g of GRANTS) {
    const user = loginNamed.get(g.login);
    // Never the administrator, never payroll for a clinical role (as grantModuleAccess refuses).
    if (!user || user.role === "admin") continue;
    if (g.module === "payroll" && isClinicalRole(user.role)) continue;
    await db.insert(s.moduleAccessGrant).values({
      userId: user.id,
      module: g.module,
      granteeRole: user.role,
      grantedBy: admin.id,
      grantedAt: new Date(now.getTime() - g.daysAgo * 24 * 60 * 60 * 1000),
    });
  }
}
