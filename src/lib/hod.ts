import "server-only";
import { and, asc, eq, or } from "drizzle-orm";
import { db, department, staff } from "@/lib/db";

/**
 * Heads of Department (owner, 29 Nov 2026; migration 0033). The administrator
 * names each department's Head (`department.head_staff_id`) and an optional
 * Deputy (`department.deputy_staff_id`); both raise the department's replace
 * and add requests (src/app/actions/department-requests.ts).
 *
 * A login is the Head or Deputy of a department when its own staff record
 * (`staff.user_id`) is active and is named on that department. A login with no
 * staff record, or whose record has left, is Head of nothing.
 */

export type HodRole = { departmentId: number; departmentName: string; role: "head" | "deputy" };

/** The departments this login heads or deputises for, by department name. */
export async function hodRoleOf(userId: number): Promise<HodRole[]> {
  const me = await db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.userId, userId), eq(staff.status, "active")))
    .then((rows) => rows[0]);
  if (!me) return [];
  const rows = await db
    .select({ id: department.id, name: department.name, headStaffId: department.headStaffId, deputyStaffId: department.deputyStaffId })
    .from(department)
    .where(or(eq(department.headStaffId, me.id), eq(department.deputyStaffId, me.id)))
    .orderBy(asc(department.name));
  return rows.map((d) => ({ departmentId: d.id, departmentName: d.name, role: d.headStaffId === me.id ? "head" : "deputy" }));
}
