/**
 * Head of Department (owner, 29 Nov 2026; 0033): the administrator names one
 * Head of Department per department and, optionally, a deputy who acts for
 * the head. Pure rules with no server imports: saveDepartmentHeads asks them
 * under the department's row lock, the Departments screen asks them to warn,
 * and hodRoleOf (@/lib/hod, which re-exports these) asks them for a login.
 *
 *  - The head and the deputy are staff records of that department that are
 *    still working here (status active). Either may be left empty.
 *  - Never the same record twice (the SQL CHECK department_head_deputy_check
 *    refuses it again).
 *  - A head or deputy acts only while the record is still active, still in
 *    that department, and the department is active: a staff member moved to
 *    another department, or marked left, keeps the name on the department
 *    until the administrator changes it, but no longer acts for it.
 */

export type HodRole = "head" | "deputy";

/** What each role is called on screen. */
export const HOD_ROLE_LABEL: Record<HodRole, string> = { head: "Head of Department", deputy: "Deputy" };

/** A staff record as the rules need it. */
export type HodCandidate = { id: number; name: string; departmentId: number; status: string };

/** A department as the rules need it. */
export type HodDepartment = { id: number; name: string; active: boolean; headStaffId: number | null; deputyStaffId: number | null };

/**
 * Why this head and deputy may not be named for `dept`, or null when they
 * may. `people` holds the chosen staff records (by id); a chosen id missing
 * from it is not a staff record. Null for either choice clears it.
 */
export function headsRefusal(
  dept: { id: number; name: string },
  headId: number | null,
  deputyId: number | null,
  people: ReadonlyMap<number, HodCandidate>
): string | null {
  if (headId !== null && headId === deputyId) return "The head and the deputy must be two different staff members.";
  for (const [id, role] of [
    [headId, "head"],
    [deputyId, "deputy"],
  ] as const) {
    if (id === null) continue;
    const p = people.get(id);
    if (!p) return `Choose the ${role === "head" ? "head" : "deputy"} from the list.`;
    if (p.departmentId !== dept.id) return `${p.name} works in another department. Choose a staff member of ${dept.name}.`;
    if (p.status !== "active") return `${p.name} has left. Choose a staff member of ${dept.name} who is still working here.`;
  }
  return null;
}

/**
 * The departments this staff record acts for, as head or deputy: the active
 * departments naming it, while it is active and still in that department.
 */
export function hodRolesOf(
  person: { id: number; departmentId: number; status: string },
  departments: readonly HodDepartment[]
): { departmentId: number; departmentName: string; role: HodRole }[] {
  if (person.status !== "active") return [];
  const out: { departmentId: number; departmentName: string; role: HodRole }[] = [];
  for (const d of departments) {
    if (!d.active || d.id !== person.departmentId) continue;
    if (d.headStaffId === person.id) out.push({ departmentId: d.id, departmentName: d.name, role: "head" });
    else if (d.deputyStaffId === person.id) out.push({ departmentId: d.id, departmentName: d.name, role: "deputy" });
  }
  return out;
}

/**
 * Why a named head or deputy cannot act for the department, for the
 * Departments screen, or null when they can: left, moved to another
 * department, no login (they could not sign in to raise department
 * requests), or a disabled login.
 */
export function hodWarning(
  departmentId: number,
  person: { name: string; departmentId: number; status: string; userId: number | null; loginActive: boolean | null }
): string | null {
  if (person.status !== "active") return `${person.name} has left. Name someone else.`;
  if (person.departmentId !== departmentId) return `${person.name} now works in another department. Name someone of this department.`;
  if (person.userId === null) return `${person.name} has no login, so cannot raise department requests. Link a login on the staff record.`;
  if (person.loginActive === false) return `${person.name}'s login is disabled, so cannot raise department requests.`;
  return null;
}
