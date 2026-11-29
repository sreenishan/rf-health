import { and, eq, isNull } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { isoDate, addDays } from "@/lib/scheduling";
import { ASSET_CATEGORY_LABEL, ASSET_CONDITION_LABEL, ASSET_STATUS_LABEL, fmtRupees } from "@/lib/assets";
import type { Change } from "@/lib/audit";
import type { Db } from "./index";

/**
 * The hospital's departments and a Head for each (owner decisions, 30 Nov
 * 2026). Demo data only: every name, serial number and amount is fictional.
 *
 *  - DEPARTMENTS: the six of the administration foundation (5a), Medical
 *    (the doctors' department, 5d), then the rest of the hospital. The 5a
 *    seed inserts them in this order, so every earlier department keeps its
 *    id; the leave seed's own insert of Medical then finds it there.
 *  - seedHospitalDepartments (after the department requests seed, which
 *    names the first six departments' heads, and before payroll):
 *     - links the new Head logins (./index MORE_LOGINS) to the staff
 *       records they belong to: the OT nurse in charge, the housekeeping
 *       supervisor and the accounts manager had no login;
 *     - adds staff records for the desks' logins that had none (laboratory,
 *       radiology, insurance, two of medical records, the refractionists),
 *       each reporting to their department's Head, and for the Heads of the
 *       departments that had nobody (Emergency and the non-clinical ones);
 *     - gives each new record this year's leave balances, at the leave
 *       types' entitlements (the leave seed ran before them);
 *     - names the Head of every department that has none yet (HEADS), with
 *       its audit row as saveDepartmentHeads writes it;
 *     - grants Maintenance to the Biomedical & Maintenance head (a staff
 *       login), with its audit row; Harish Kamath keeps his grant;
 *     - adds an asset or two to several new departments, so Report a Fault
 *       has equipment to show their staff.
 *
 * The Heads' logins: an earlier login where one fits (the department's
 * senior person already signs in), otherwise a new one: a nurse for OT and
 * Emergency, the staff role for the non-clinical departments. A login, staff
 * record or department missing from this database leaves its rows out,
 * never invented; a department whose Head is named already keeps it.
 */

export const DEPARTMENTS = [
  // The administration foundation's six (5a).
  "Administration",
  "Nursing",
  "Pharmacy",
  "OT",
  "Housekeeping",
  "Accounts",
  // The doctors' department (5d, leave).
  "Medical",
  // The rest of the hospital (owner decision, 30 Nov 2026).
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
] as const;

export type DepartmentName = (typeof DEPARTMENTS)[number];

/** A staff record this seed adds: by name, with its manager's and login's names. */
export type NewStaff = {
  name: string;
  dept: DepartmentName;
  designation: string;
  joined: string;
  /** The manager's staff record, by name (an earlier record, or one above in this list). */
  reportsTo: string | null;
  /** The demo login's name (the person signs in). */
  login: string;
};

/**
 * New staff records, managers before the people who report to them. The
 * desks' logins that had no staff record report to their department's Head;
 * each new department's Head reports to the Hospital Administrator, but CSSD
 * and Emergency, which report to the Nursing Superintendent.
 */
export const NEW_STAFF: readonly NewStaff[] = [
  // Laboratory: the laboratory's three logins.
  { name: "Kavitha Suresh", dept: "Laboratory", designation: "Laboratory Manager", joined: "2016-07-04", reportsTo: "Raghavendra Shetty", login: "Kavitha Suresh" },
  { name: "Neha Kulkarni", dept: "Laboratory", designation: "Laboratory Technician", joined: "2020-03-16", reportsTo: "Kavitha Suresh", login: "Neha Kulkarni" },
  { name: "Divya Hegde", dept: "Laboratory", designation: "Laboratory Technician", joined: "2022-09-12", reportsTo: "Kavitha Suresh", login: "Divya Hegde" },
  // Radiology.
  { name: "Arjun Nair", dept: "Radiology", designation: "Chief Radiographer", joined: "2017-01-09", reportsTo: "Raghavendra Shetty", login: "Arjun Nair" },
  { name: "Sandeep Joshi", dept: "Radiology", designation: "Radiographer", joined: "2021-05-24", reportsTo: "Arjun Nair", login: "Sandeep Joshi" },
  { name: "Naveen Chandra", dept: "Radiology", designation: "Radiographer", joined: "2023-02-06", reportsTo: "Arjun Nair", login: "Naveen Chandra" },
  // Insurance & TPA.
  { name: "Meera Krishnan", dept: "Insurance & TPA", designation: "Insurance Manager", joined: "2018-04-02", reportsTo: "Raghavendra Shetty", login: "Meera Krishnan" },
  { name: "Rohit Agarwal", dept: "Insurance & TPA", designation: "Insurance Executive", joined: "2021-10-11", reportsTo: "Meera Krishnan", login: "Rohit Agarwal" },
  { name: "Swati Mehta", dept: "Insurance & TPA", designation: "Insurance Executive", joined: "2023-08-21", reportsTo: "Meera Krishnan", login: "Swati Mehta" },
  // Medical Records: the two medical records logins without a record, under the medical records officer.
  { name: "Priya Menon", dept: "Medical Records", designation: "Medical Records Technician", joined: "2020-06-15", reportsTo: "Lakshmi Narayanan", login: "Priya Menon" },
  { name: "Gopal Rao", dept: "Medical Records", designation: "Medical Records Technician", joined: "2022-12-05", reportsTo: "Lakshmi Narayanan", login: "Gopal Rao" },
  // Ophthalmology: the refractionists, under the Head (an ophthalmologist).
  { name: "Farida Sheikh", dept: "Ophthalmology", designation: "Refractionist", joined: "2021-01-18", reportsTo: "Dr. Meenakshi Sundaram", login: "Farida Sheikh" },
  { name: "Joseph Mathew", dept: "Ophthalmology", designation: "Refractionist", joined: "2023-06-26", reportsTo: "Dr. Meenakshi Sundaram", login: "Joseph Mathew" },
  // Emergency: a nurse in charge of casualty.
  { name: "Sr. Nirmala Fernandes", dept: "Emergency", designation: "Casualty Nurse In-charge", joined: "2016-11-14", reportsTo: "Sr. Mary Thomas", login: "Sr. Nirmala Fernandes" },
  // The non-clinical departments' Heads (staff logins).
  { name: "Karthik Subramanian", dept: "Biomedical & Maintenance", designation: "Biomedical Engineer", joined: "2018-08-06", reportsTo: "Raghavendra Shetty", login: "Karthik Subramanian" },
  { name: "Mahesh Gupta", dept: "Stores & Purchase", designation: "Purchase Manager", joined: "2017-05-22", reportsTo: "Raghavendra Shetty", login: "Mahesh Gupta" },
  { name: "Siddharth Rane", dept: "IT", designation: "IT Manager", joined: "2019-02-11", reportsTo: "Raghavendra Shetty", login: "Siddharth Rane" },
  { name: "Usha Raghavan", dept: "Dietary & Kitchen", designation: "Chief Dietitian", joined: "2016-10-03", reportsTo: "Raghavendra Shetty", login: "Usha Raghavan" },
  { name: "Chandrakant More", dept: "Laundry", designation: "Laundry Supervisor", joined: "2018-03-19", reportsTo: "Raghavendra Shetty", login: "Chandrakant More" },
  { name: "Jayanthi Krishnamurthy", dept: "CSSD", designation: "CSSD Supervisor", joined: "2017-09-25", reportsTo: "Sr. Mary Thomas", login: "Jayanthi Krishnamurthy" },
  { name: "Mohammed Rafiq", dept: "Security", designation: "Security Officer", joined: "2019-12-02", reportsTo: "Raghavendra Shetty", login: "Mohammed Rafiq" },
];

/** Earlier staff records (5a) that had no login: linked here to their new Head logins. */
export const LINKED_LOGINS: readonly { staff: string; login: string }[] = [
  { staff: "Sr. Beena Mathew", login: "Sr. Beena Mathew" },
  { staff: "Savitri Devi", login: "Savitri Devi" },
  { staff: "Venkatesh Iyengar", login: "Venkatesh Iyengar" },
];

/**
 * Every department's Head, by staff record name. The first six are the
 * department requests seed's (named there first; repeated here so the list
 * is whole). Each Head's record is in that department and signs in.
 */
export const HEADS: readonly { dept: DepartmentName; head: string }[] = [
  { dept: "Administration", head: "Vikram Patil" },
  { dept: "Nursing", head: "Sr. Mary Thomas" },
  { dept: "Pharmacy", head: "Deepak Hegde" },
  { dept: "OT", head: "Sr. Beena Mathew" },
  { dept: "Housekeeping", head: "Savitri Devi" },
  { dept: "Accounts", head: "Venkatesh Iyengar" },
  { dept: "Medical", head: "Dr. Ramesh Varma" },
  { dept: "Front Office", head: "Sujatha Kumari" },
  { dept: "Laboratory", head: "Kavitha Suresh" },
  { dept: "Radiology", head: "Arjun Nair" },
  { dept: "Billing", head: "Ravi Teja" },
  { dept: "Insurance & TPA", head: "Meera Krishnan" },
  { dept: "Medical Records", head: "Lakshmi Narayanan" },
  { dept: "Emergency", head: "Sr. Nirmala Fernandes" },
  { dept: "ICU", head: "Sr. Grace D'Souza" },
  { dept: "Biomedical & Maintenance", head: "Karthik Subramanian" },
  { dept: "Stores & Purchase", head: "Mahesh Gupta" },
  { dept: "HR", head: "Sudha Ramesh" },
  { dept: "IT", head: "Siddharth Rane" },
  { dept: "Dietary & Kitchen", head: "Usha Raghavan" },
  { dept: "Laundry", head: "Chandrakant More" },
  { dept: "CSSD", head: "Jayanthi Krishnamurthy" },
  { dept: "Security", head: "Mohammed Rafiq" },
  { dept: "Ophthalmology", head: "Dr. Meenakshi Sundaram" },
];

/** The login granted Maintenance here: the Biomedical & Maintenance head. */
export const BIOMEDICAL_HEAD = "Karthik Subramanian";

type NewAsset = {
  tag: string;
  name: string;
  category: (typeof s.ASSET_CATEGORIES)[number];
  dept: DepartmentName;
  location: string;
  serial?: string;
  purchased: string;
  cost: number;
  vendor: string;
  warrantyIn?: number;
  amcIn?: number;
};

/** Assets of the new departments (tags after the 5b seed's). */
export const NEW_ASSETS: readonly NewAsset[] = [
  { tag: "RFH-EQ-0015", name: "Semi-automated biochemistry analyser", category: "medical_equipment", dept: "Laboratory", location: "Main laboratory", serial: "BCA-40217", purchased: "2022-02-14", cost: 185000, vendor: "Diagnostica Instruments, Bengaluru", warrantyIn: -280, amcIn: 150 },
  { tag: "RFH-EQ-0016", name: "Laboratory centrifuge", category: "medical_equipment", dept: "Laboratory", location: "Sample collection room", serial: "CF-8812", purchased: "2023-09-05", cost: 42000, vendor: "Diagnostica Instruments, Bengaluru", warrantyIn: 95 },
  { tag: "RFH-EQ-0017", name: "Digital X-ray system", category: "medical_equipment", dept: "Radiology", location: "X-ray room 1", serial: "DR-55031", purchased: "2021-06-28", cost: 2450000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: -520, amcIn: 210 },
  { tag: "RFH-EQ-0018", name: "Multipara patient monitor", category: "medical_equipment", dept: "Emergency", location: "Casualty bay 1", serial: "MPM-7Q31210", purchased: "2024-01-22", cost: 290000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: 60 },
  { tag: "RFH-EQ-0019", name: "ICU ventilator", category: "medical_equipment", dept: "ICU", location: "ICU bed 4", serial: "VNT-30944", purchased: "2023-03-13", cost: 1150000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: 105, amcIn: 470 },
  { tag: "RFH-EQ-0020", name: "Vertical autoclave", category: "medical_equipment", dept: "CSSD", location: "CSSD", serial: "VAC-7720", purchased: "2020-11-30", cost: 145000, vendor: "Sterilux Engineering, Coimbatore", amcIn: 85 },
  { tag: "RFH-EQ-0021", name: "Electrical safety analyser", category: "medical_equipment", dept: "Biomedical & Maintenance", location: "Biomedical workshop", serial: "ESA-6605", purchased: "2022-10-17", cost: 96000, vendor: "Cardiac Care Systems, Pune", warrantyIn: -45 },
  { tag: "RFH-OT-0003", name: "Commercial steam cooker", category: "other", dept: "Dietary & Kitchen", location: "Main kitchen", serial: "SC-2208", purchased: "2019-08-12", cost: 168000, vendor: "Annapoorna Kitchen Equipments, Mysuru", amcIn: 40 },
  { tag: "RFH-OT-0004", name: "Tumble dryer", category: "other", dept: "Laundry", location: "Laundry", serial: "TD-9081", purchased: "2021-04-19", cost: 210000, vendor: "CleanTech Equipments, Bengaluru", amcIn: 175 },
  { tag: "RFH-IT-0009", name: "CCTV network video recorder", category: "it", dept: "Security", location: "Security control room", serial: "NVR-16C-3390", purchased: "2022-06-06", cost: 68000, vendor: "Deccan Computers, Mysuru", warrantyIn: 20 },
  { tag: "RFH-IT-0010", name: "Network switch, 48 ports", category: "it", dept: "IT", location: "Server room", serial: "SW-48-7781", purchased: "2023-01-30", cost: 74000, vendor: "Deccan Computers, Mysuru", warrantyIn: 430 },
  { tag: "RFH-FN-0003", name: "Heavy-duty storage rack", category: "furniture", dept: "Stores & Purchase", location: "General store", purchased: "2018-07-09", cost: 22000, vendor: "Hospital Furniture Works, Hubballi" },
];

const DAY = 24 * 60 * 60 * 1000;

export async function seedHospitalDepartments(db: Db, now: Date): Promise<void> {
  const audit = (row: Omit<typeof s.auditLog.$inferInsert, "patientId">) => db.insert(s.auditLog).values({ ...row, patientId: null });
  const logins = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role }).from(s.appUser);
  const loginNamed = new Map(logins.map((l) => [l.name, l]));
  const admin = loginNamed.get("Hospital Administrator");
  if (!admin) return;
  const deptNamed = new Map((await db.select().from(s.department)).map((d) => [d.name, d]));
  let staffRows = await db.select().from(s.staff);
  const linked = new Set(staffRows.flatMap((p) => (p.userId !== null ? [p.userId] : [])));
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d.getTime() > now.getTime() ? new Date(now.getTime() - 60_000) : d;
  };

  // ── The new Head logins of earlier staff records ─────────────────────────
  for (const l of LINKED_LOGINS) {
    const login = loginNamed.get(l.login);
    const person = staffRows.find((p) => p.name === l.staff);
    if (!login || !person || person.userId !== null || linked.has(login.id)) continue;
    await db.update(s.staff).set({ userId: login.id }).where(and(eq(s.staff.id, person.id), isNull(s.staff.userId)));
    linked.add(login.id);
  }

  // ── New staff records, managers first ────────────────────────────────────
  const added: number[] = [];
  for (const [i, p] of NEW_STAFF.entries()) {
    const dept = deptNamed.get(p.dept);
    const login = loginNamed.get(p.login);
    if (!dept || !login || linked.has(login.id) || staffRows.some((r) => r.name === p.name)) continue;
    const manager = p.reportsTo ? staffRows.find((r) => r.name === p.reportsTo && r.status === "active") : undefined;
    const [row] = await db
      .insert(s.staff)
      .values({
        name: p.name,
        employeeNo: `RFH-${String(201 + i).padStart(4, "0")}`,
        departmentId: dept.id,
        designation: p.designation,
        joiningDate: p.joined,
        reportsTo: manager?.id ?? null,
        userId: login.id,
        createdBy: admin.id,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) continue;
    staffRows = [...staffRows, row];
    linked.add(login.id);
    added.push(row.id);
  }

  // ── This year's leave balances for the new records (as the leave seed gives every active record) ──
  const year = Number(isoDate(now).slice(0, 4));
  const types = (await db.select().from(s.leaveType)).filter((t) => t.tracksBalance);
  const balanceAt = new Date(now.getTime() - 60 * DAY);
  for (const staffId of added) {
    for (const t of types) {
      await db
        .insert(s.leaveBalance)
        .values({ staffId, leaveTypeId: t.id, year, allotted: t.annualEntitlement ?? 0, used: 0, updatedBy: admin.id, updatedAt: balanceAt })
        .onConflictDoNothing();
    }
  }

  // ── Every department's Head (a department whose Head is named already keeps it) ──
  const named = at(20, 9);
  for (const h of HEADS) {
    const dept = deptNamed.get(h.dept);
    const head = staffRows.find((p) => p.name === h.head);
    if (!dept || !head || head.status !== "active" || head.departmentId !== dept.id || dept.headStaffId !== null) continue;
    const [row] = await db
      .update(s.department)
      .set({ headStaffId: head.id })
      .where(and(eq(s.department.id, dept.id), isNull(s.department.headStaffId)))
      .returning({ id: s.department.id });
    if (!row) continue;
    dept.headStaffId = head.id;
    const changes: Change[] = [{ field: "Head of Department", from: null, to: head.name }];
    await audit({ at: named, userId: admin.id, entity: "department", entityId: dept.id, action: "updated", summary: `Head of Department named for ${dept.name}: ${head.name}`, changes, reason: null });
  }

  // ── Maintenance to the Biomedical & Maintenance head (unless held already) ──
  const engineer = loginNamed.get(BIOMEDICAL_HEAD);
  if (engineer && engineer.role !== "admin") {
    const held = await db
      .select({ id: s.moduleAccessGrant.id })
      .from(s.moduleAccessGrant)
      .where(and(eq(s.moduleAccessGrant.userId, engineer.id), eq(s.moduleAccessGrant.module, "maintenance"), isNull(s.moduleAccessGrant.revokedAt)));
    if (held.length === 0) {
      const grantedAt = at(20, 10);
      const [g] = await db
        .insert(s.moduleAccessGrant)
        .values({ userId: engineer.id, module: "maintenance", granteeRole: engineer.role, grantedBy: admin.id, grantedAt })
        .returning({ id: s.moduleAccessGrant.id });
      if (g) {
        await audit({
          at: grantedAt,
          userId: admin.id,
          entity: "module_access",
          entityId: g.id,
          action: "granted",
          summary: `Maintenance granted to ${engineer.name}`,
          changes: [{ field: "Maintenance", from: null, to: "Granted" }],
          reason: null,
        });
      }
    }
  }

  // ── Assets of the new departments, each with its "created" audit row ─────
  const registered = at(45, 11);
  const dateIn = (days: number | undefined) => (days === undefined ? null : isoDate(addDays(now, days)));
  for (const a of NEW_ASSETS) {
    const dept = deptNamed.get(a.dept);
    if (!dept) continue;
    const [row] = await db
      .insert(s.asset)
      .values({
        assetTag: a.tag,
        name: a.name,
        category: a.category,
        serialNo: a.serial ?? null,
        departmentId: dept.id,
        location: a.location,
        purchaseDate: a.purchased,
        cost: a.cost,
        vendor: a.vendor,
        warrantyEnd: dateIn(a.warrantyIn),
        amcEnd: dateIn(a.amcIn),
        condition: "good",
        status: "in_use",
        createdBy: admin.id,
        createdAt: registered,
        updatedAt: registered,
      })
      .onConflictDoNothing()
      .returning({ id: s.asset.id });
    if (!row) continue;
    await audit({
      at: registered,
      userId: admin.id,
      entity: "asset",
      entityId: row.id,
      action: "created",
      summary: `Added asset ${a.tag} ${a.name}, ${a.dept}`,
      changes: [
        { field: "Asset tag", from: null, to: a.tag },
        { field: "Name", from: null, to: a.name },
        { field: "Category", from: null, to: ASSET_CATEGORY_LABEL[a.category] },
        { field: "Department", from: null, to: a.dept },
        { field: "Cost", from: null, to: fmtRupees(a.cost) },
        { field: "Condition", from: null, to: ASSET_CONDITION_LABEL.good },
        { field: "Status", from: null, to: ASSET_STATUS_LABEL.in_use },
      ],
      reason: null,
    });
  }
}
