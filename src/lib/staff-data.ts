import "server-only";
import { aliasedTable, and, asc, eq, isNull, or, type SQL } from "drizzle-orm";
import { appUser, db, department, staff } from "@/lib/db";

/**
 * Reads for the Staff screens (hospital feedback step 5a). Writes are
 * saveStaff's (@/app/actions/administration).
 */

const manager = aliasedTable(staff, "staff_manager");

export type StaffRow = {
  id: number;
  name: string;
  employeeNo: string;
  designation: string;
  joiningDate: string;
  phone: string | null;
  status: "active" | "left";
  leftOn: string | null;
  reportsTo: number | null;
  departmentId: number;
  department: string;
  managerName: string | null;
  managerDepartmentId: number | null;
  userId: number | null;
  loginName: string | null;
  loginRole: string | null;
};

/** Staff records, by name, filtered by department and status ("all" for both statuses). */
export async function staffList(filter: { departmentId?: number; status?: "active" | "left" | "all" } = {}): Promise<StaffRow[]> {
  const conds: SQL[] = [];
  if (filter.departmentId) conds.push(eq(staff.departmentId, filter.departmentId));
  if (filter.status && filter.status !== "all") conds.push(eq(staff.status, filter.status));
  return await db
    .select({
      id: staff.id,
      name: staff.name,
      employeeNo: staff.employeeNo,
      designation: staff.designation,
      joiningDate: staff.joiningDate,
      phone: staff.phone,
      status: staff.status,
      leftOn: staff.leftOn,
      reportsTo: staff.reportsTo,
      departmentId: staff.departmentId,
      department: department.name,
      managerName: manager.name,
      managerDepartmentId: manager.departmentId,
      userId: staff.userId,
      loginName: appUser.name,
      loginRole: appUser.role,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .leftJoin(manager, eq(manager.id, staff.reportsTo))
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(staff.name), asc(staff.id));
}

/** One staff record, or undefined. */
export async function staffRecord(id: number) {
  return (await db.select().from(staff).where(eq(staff.id, id)))[0];
}

/** Every department, by name (inactive ones too: a filter and a record may name one). */
export async function departments() {
  return await db.select().from(department).orderBy(asc(department.name));
}

/**
 * Who may be chosen as a manager: staff still working here, by name. A
 * record's current manager is kept even when they have left, so an edit does
 * not silently drop the line (`keepId`).
 */
export async function managerChoices(keepId?: number | null) {
  return await db
    .select({ id: staff.id, name: staff.name, designation: staff.designation, department: department.name })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(keepId ? or(eq(staff.status, "active"), eq(staff.id, keepId)) : eq(staff.status, "active"))
    .orderBy(asc(staff.name));
}

/**
 * Logins a staff record may be linked to: enabled logins linked to no staff
 * record, and the record's own login (`keepUserId`) whatever its state.
 */
export async function linkableLogins(keepUserId?: number | null) {
  const free = and(eq(appUser.active, true), isNull(staff.id));
  return await db
    .select({ id: appUser.id, name: appUser.name, role: appUser.role, username: appUser.username })
    .from(appUser)
    .leftJoin(staff, eq(staff.userId, appUser.id))
    .where(keepUserId ? or(free, eq(appUser.id, keepUserId)) : free)
    .orderBy(asc(appUser.name));
}
