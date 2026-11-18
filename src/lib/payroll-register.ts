import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { db, department, leaveRequest, leaveType, salaryStructure, staff } from "@/lib/db";
import { monthRange } from "@/lib/leave";
import { lineFor, structureFor, type LineValues } from "@/lib/payroll";

/**
 * The register's lines for one month, as generating it writes them (hospital
 * feedback step 5f). Shared by generatePayrollMonth and
 * regeneratePayrollMonth (src/app/actions/payroll.ts, inside their
 * transaction) and the demo seed, so the seed writes exactly what the
 * actions write. The rules are @/lib/payroll's (pure).
 *
 * Who: every staff record working in the month (joined on or before its
 * last day, and not left before its first), in department then employee
 * number order. Each with the structure in force (structureFor) and the
 * approved leave without pay (a leave type that keeps no balance, 5d) that
 * overlaps the month.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database or a transaction: only reads are made. */
export type Reader = Pick<Tx, "select">;

export async function registerLinesFor(r: Reader, month: string): Promise<LineValues[]> {
  const { first, last } = monthRange(month.slice(0, 7));
  const people = await r
    .select({
      id: staff.id,
      name: staff.name,
      employeeNo: staff.employeeNo,
      designation: staff.designation,
      joiningDate: staff.joiningDate,
      leftOn: staff.leftOn,
      departmentName: department.name,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(and(lte(staff.joiningDate, last), or(isNull(staff.leftOn), gte(staff.leftOn, first))))
    .orderBy(asc(department.name), asc(staff.employeeNo));
  if (people.length === 0) return [];
  const ids = people.map((p) => p.id);

  const structures = await r
    .select()
    .from(salaryStructure)
    .where(and(inArray(salaryStructure.staffId, ids), lte(salaryStructure.effectiveFrom, last)));
  const lwp = await r
    .select({ staffId: leaveRequest.staffId, fromDate: leaveRequest.fromDate, toDate: leaveRequest.toDate, halfDay: leaveRequest.halfDay })
    .from(leaveRequest)
    .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
    .where(
      and(
        inArray(leaveRequest.staffId, ids),
        eq(leaveRequest.status, "approved"),
        eq(leaveType.tracksBalance, false),
        lte(leaveRequest.fromDate, last),
        gte(leaveRequest.toDate, first)
      )
    );

  const lines: LineValues[] = [];
  for (const p of people) {
    const own = structures.filter((s) => s.staffId === p.id);
    const line = lineFor(
      month,
      p,
      structureFor(own, first, last),
      lwp.filter((l) => l.staffId === p.id)
    );
    if (line) lines.push(line);
  }
  return lines;
}
