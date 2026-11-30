import "server-only";
import { aliasedTable, and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  appUser,
  db,
  department,
  first,
  payrollAdjustment,
  payrollLine,
  payrollMonth,
  salaryStructure,
  staff,
  auditLog,
} from "@/lib/db";
import type { AuditEntry, Change } from "@/lib/audit";
import { structureOn } from "@/lib/payroll";

/**
 * Reads for the payroll screens, the register's CSV and the payslip
 * (hospital feedback step 5f). Every caller has checked Payroll first
 * (requirePageAccess through MODULE_NAV and MODULE_PRINTS, or hasModule in
 * the CSV route). The rules are @/lib/payroll (pure); the writes are
 * src/app/actions/payroll.ts.
 */

const generator = aliasedTable(appUser, "payroll_generator");
const finaliser = aliasedTable(appUser, "payroll_finaliser");

/** Every generated month, newest first, with its totals. */
export async function payrollMonths() {
  return await db
    .select({
      id: payrollMonth.id,
      month: payrollMonth.month,
      status: payrollMonth.status,
      generatedAt: payrollMonth.generatedAt,
      finalisedAt: payrollMonth.finalisedAt,
      staff: sql<number>`count(${payrollLine.id})::int`,
      notSet: sql<number>`count(${payrollLine.id}) filter (where ${payrollLine.structureId} is null)::int`,
      gross: sql<number>`coalesce(sum(${payrollLine.grossEarned}), 0)::int`,
      deductions: sql<number>`coalesce(sum(${payrollLine.deductionsTotal} + ${payrollLine.extraDeductions}), 0)::int`,
      net: sql<number>`coalesce(sum(${payrollLine.netPay}), 0)::int`,
    })
    .from(payrollMonth)
    .leftJoin(payrollLine, eq(payrollLine.payrollMonthId, payrollMonth.id))
    .groupBy(payrollMonth.id)
    .orderBy(desc(payrollMonth.month), desc(payrollMonth.id));
}

/** One month with who generated and finalised it, or undefined. */
export async function payrollMonthById(id: number) {
  return await db
    .select({
      id: payrollMonth.id,
      month: payrollMonth.month,
      daysInMonth: payrollMonth.daysInMonth,
      status: payrollMonth.status,
      generatedAt: payrollMonth.generatedAt,
      generatedBy: generator.name,
      finalisedAt: payrollMonth.finalisedAt,
      finalisedBy: finaliser.name,
    })
    .from(payrollMonth)
    .leftJoin(generator, eq(generator.id, payrollMonth.generatedBy))
    .leftJoin(finaliser, eq(finaliser.id, payrollMonth.finalisedBy))
    .where(eq(payrollMonth.id, id))
    .then(first);
}

/** A month's lines in register order (department, then employee number), each with its count of adjustments. */
export async function payrollLinesOf(monthId: number) {
  return await db
    .select({
      line: payrollLine,
      adjustments: sql<number>`(select count(*)::int from ${payrollAdjustment} where ${payrollAdjustment.payrollLineId} = ${payrollLine.id})`,
    })
    .from(payrollLine)
    .where(eq(payrollLine.payrollMonthId, monthId))
    .orderBy(asc(payrollLine.departmentName), asc(payrollLine.employeeNo));
}

/** One line with its month, or undefined. */
export async function payrollLineById(id: number) {
  return await db
    .select({ line: payrollLine, month: payrollMonth })
    .from(payrollLine)
    .innerJoin(payrollMonth, eq(payrollMonth.id, payrollLine.payrollMonthId))
    .where(eq(payrollLine.id, id))
    .then(first);
}

/** A line's adjustments, oldest first, with who made each. */
export async function adjustmentsOf(lineId: number) {
  return await db
    .select({
      id: payrollAdjustment.id,
      kind: payrollAdjustment.kind,
      amount: payrollAdjustment.amount,
      reason: payrollAdjustment.reason,
      createdAt: payrollAdjustment.createdAt,
      by: appUser.name,
    })
    .from(payrollAdjustment)
    .innerJoin(appUser, eq(appUser.id, payrollAdjustment.createdBy))
    .where(eq(payrollAdjustment.payrollLineId, lineId))
    .orderBy(asc(payrollAdjustment.createdAt), asc(payrollAdjustment.id));
}

/** The departments, by name (the Salary Structures filter). */
export async function payrollDepartments() {
  return await db.select({ id: department.id, name: department.name }).from(department).orderBy(asc(department.name));
}

/**
 * Staff and their structures for the Salary Structures list: working here
 * (or every record with `all`), in one department or all, in department
 * then name order. Each with the structure in force on `today` (or the
 * next to start, when none is yet) and how many structures they have.
 */
export async function structureList(today: string, opts: { departmentId?: number; all?: boolean } = {}) {
  const people = await db
    .select({
      id: staff.id,
      name: staff.name,
      employeeNo: staff.employeeNo,
      designation: staff.designation,
      status: staff.status,
      department: department.name,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(and(opts.all ? undefined : eq(staff.status, "active"), opts.departmentId ? eq(staff.departmentId, opts.departmentId) : undefined))
    .orderBy(asc(department.name), asc(staff.name));
  const ids = people.map((p) => p.id);
  const all = ids.length ? await db.select().from(salaryStructure).where(inArray(salaryStructure.staffId, ids)) : [];
  return people.map((p) => {
    const own = all.filter((s) => s.staffId === p.id);
    const now = structureOn(own, today);
    const next = own.filter((s) => s.effectiveFrom > today).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0];
    return { ...p, current: now, upcoming: next ?? null, count: own.length };
  });
}

/** One staff record with its department, or undefined. */
export async function payrollStaff(id: number) {
  return await db
    .select({
      id: staff.id,
      name: staff.name,
      employeeNo: staff.employeeNo,
      designation: staff.designation,
      status: staff.status,
      joiningDate: staff.joiningDate,
      leftOn: staff.leftOn,
      department: department.name,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(eq(staff.id, id))
    .then(first);
}

/**
 * A staff member's structures, newest first, each saying whether a
 * finalised month paid from it (then it is never corrected in place) and in
 * how many generated months it was used.
 */
export async function structuresOf(staffId: number) {
  return await db
    .select({
      structure: salaryStructure,
      // Correlated subqueries name every column with its table: drizzle renders a
      // column inside sql`` unqualified here, and "id"/"status" would then be
      // ambiguous between payroll_line, payroll_month and salary_structure.
      finalisedUses: sql<number>`(select count(*)::int from "payroll_line" pl join "payroll_month" pm on pm."id" = pl."payroll_month_id" where pl."structure_id" = "salary_structure"."id" and pm."status" = 'finalised')`,
      draftUses: sql<number>`(select count(*)::int from "payroll_line" pl join "payroll_month" pm on pm."id" = pl."payroll_month_id" where pl."structure_id" = "salary_structure"."id" and pm."status" = 'draft')`,
    })
    .from(salaryStructure)
    .where(eq(salaryStructure.staffId, staffId))
    .orderBy(desc(salaryStructure.effectiveFrom), desc(salaryStructure.id));
}

/** A staff member's payroll lines, newest month first (their payslips). */
export async function linesOfStaff(staffId: number) {
  return await db
    .select({ id: payrollLine.id, month: payrollMonth.month, status: payrollMonth.status, monthId: payrollMonth.id, netPay: payrollLine.netPay, structureId: payrollLine.structureId })
    .from(payrollLine)
    .innerJoin(payrollMonth, eq(payrollMonth.id, payrollLine.payrollMonthId))
    .where(eq(payrollLine.staffId, staffId))
    .orderBy(desc(payrollMonth.month), desc(payrollLine.id));
}

/** The audit rows of these records of one payroll entity, newest first (shown on payroll screens only). */
export async function payrollAudit(entity: "salary_structure" | "payroll_month" | "payroll_line", ids: number[]): Promise<AuditEntry[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: auditLog.id,
      at: auditLog.at,
      entity: auditLog.entity,
      entityId: auditLog.entityId,
      patientId: auditLog.patientId,
      action: auditLog.action,
      summary: auditLog.summary,
      changes: auditLog.changes,
      reason: auditLog.reason,
      userName: appUser.name,
    })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.userId))
    .where(and(eq(auditLog.entity, entity), inArray(auditLog.entityId, ids)))
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  return rows.map((r) => ({ ...r, changes: r.changes as Change[] }));
}
