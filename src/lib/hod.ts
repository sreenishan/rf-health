import "server-only";
import { eq, or } from "drizzle-orm";
import { db, department, first, staff } from "@/lib/db";
import { hodRolesOf, type HodRole } from "@/lib/hod-rules";

/**
 * Head of Department reads (owner, 29 Nov 2026; 0033). The rules are pure in
 * @/lib/hod-rules (re-exported here); the administrator names heads and
 * deputies with saveDepartmentHeads (@/app/actions/administration).
 */

export * from "@/lib/hod-rules";

/**
 * The departments this login acts for, as Head of Department or deputy,
 * through its staff record: none without a staff record, or when the record
 * has left; only the departments it still works in, and only active ones
 * (hodRolesOf). The department requests ask this to decide who may raise.
 */
/** One department a login heads or deputises for. */
export type HodAssignment = { departmentId: number; departmentName: string; role: HodRole };

export async function hodRoleOf(userId: number): Promise<HodAssignment[]> {
  const person = await db
    .select({ id: staff.id, departmentId: staff.departmentId, status: staff.status })
    .from(staff)
    .where(eq(staff.userId, userId))
    .then(first);
  if (!person || person.status !== "active") return [];
  const named = await db
    .select({
      id: department.id,
      name: department.name,
      active: department.active,
      headStaffId: department.headStaffId,
      deputyStaffId: department.deputyStaffId,
    })
    .from(department)
    .where(or(eq(department.headStaffId, person.id), eq(department.deputyStaffId, person.id)));
  return hodRolesOf(person, named);
}
