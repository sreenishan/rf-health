"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, ne, sql } from "drizzle-orm";
import { auditLog, db, first, one, payrollAdjustment, payrollLine, payrollMonth, salaryStructure, staff, type AppUser } from "@/lib/db";
import { authorize, landingFor } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { diffFields, type Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { AlreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { recordActionRefused } from "@/lib/security-log";
import { hasModule } from "@/lib/modules";
import { withParams, isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { inr } from "@/lib/money";
import { registerLinesFor } from "@/lib/payroll-register";
import {
  ADJUSTMENT_KIND_LABEL,
  DEDUCTIONS,
  EARNINGS,
  PAYROLL_TEXT_MAX,
  daysIn,
  earningsOf,
  effectiveRefusal,
  firstPaidMonth,
  isAdjustmentKind,
  monthFirstDay,
  monthKey,
  netOf,
  readAmount,
  readMonth,
  registerMonthLabel,
  registerTotals,
  type DeductionKey,
  type EarningKey,
  type LineValues,
  type StructureAmounts,
} from "@/lib/payroll";

/**
 * Staff and payroll (hospital feedback step 5f, owner approval 18 Nov 2026,
 * step 5 design note section 3).
 *
 * Who: the administrator, and a login granted Payroll, which a clinical role
 * never holds. The role check names the roles that may hold it (no clinical
 * role, so a doctor or a nurse is refused before anything is read), and the
 * next statement asks hasModule (requirePayroll): a login without the module
 * is refused, with a security event, exactly as a role check refuses.
 *
 * Deductions are amounts Accounts enters: nothing here calculates PF, ESI,
 * professional tax or TDS (owner's decision). The register's rules (the
 * structure in force, days payable, pro rata, net never below nought) are
 * @/lib/payroll's; its lines are built by registerLinesFor, which the seed
 * shares.
 *
 * Every write locks what it changes (the structure; the month, then the
 * line), claims the form's one-time token, writes, and writes its audit_log
 * row (entities "salary_structure", "payroll_month", "payroll_line"; no
 * patient; shown on the Audit Log only to a viewer who may open Payroll) in
 * the same transaction. A finalised month never changes: generating it again,
 * adjusting a line and finalising it again are each refused under its lock,
 * and finalising is guarded on status = 'draft'.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

const REGISTER = "/payroll";
const STRUCTURES = "/payroll/structures";
const monthPath = (id: number) => `/payroll/${id}`;
const linePath = (id: number) => `/payroll/line/${id}`;
const staffPath = (id: number) => `/payroll/structures/${id}`;

/**
 * The second check, after the role check: the administrator, or a login
 * holding Payroll now (never a clinical role: hasModule refuses it whatever
 * the grants say). Refused like a role check: a security event naming the
 * action, an error toast, and back to the login's landing.
 */
async function requirePayroll(me: AppUser, action: string): Promise<void> {
  if (await hasModule(me, "payroll")) return;
  await recordActionRefused(me, ["admin"], action);
  await flash("Payroll is not among your modules. Ask the administrator to grant it on Module Access.", "error");
  redirect(landingFor(me.role));
}

/** Run `work`; a Refused becomes the message on `back`. */
async function refusing<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }
}

async function audit(
  tx: Tx,
  userId: number,
  e: {
    entity: "salary_structure" | "payroll_month" | "payroll_line";
    entityId: number;
    action: "created" | "updated" | "generated" | "regenerated" | "finalised" | "adjustment_added" | "printed";
    summary: string;
    changes?: Change[];
    reason?: string | null;
  }
) {
  await tx.insert(auditLog).values({
    at: new Date(),
    userId,
    entity: e.entity,
    entityId: e.entityId,
    patientId: null,
    action: e.action,
    summary: e.summary,
    changes: e.changes ?? [],
    reason: e.reason ?? null,
  });
}

/** The totals a month's audit rows record, as changes from `before` (none: a new month) to `after`. */
function totalsChanges(before: LineValues[] | null, after: LineValues[]): Change[] {
  const shown = (lines: LineValues[]) => {
    const t = registerTotals(lines);
    return {
      staff: String(t.staff),
      paid: String(t.paid),
      notSet: String(t.notSet),
      gross: inr(t.gross),
      deductions: inr(t.deductions),
      net: inr(t.net),
    };
  };
  return diffFields(before ? shown(before) : {}, shown(after), {
    staff: "Staff",
    paid: "Paid",
    notSet: "Structure not set",
    gross: "Gross earnings",
    deductions: "Deductions",
    net: "Net pay",
  });
}

/** The month, locked for update; refused when it is not on record. */
async function lockMonth(tx: Tx, id: number) {
  const m = await tx.select().from(payrollMonth).where(eq(payrollMonth.id, id)).for("update").then(first);
  if (!m) throw new Refused("That month of the register is not on record.");
  return m;
}

const finalisedRefusal = (month: string) =>
  `${registerMonthLabel(month)} is finalised: nothing on it changes. Put a correction into a later month as an adjustment.`;

/* ════════════════════════════════════════════════════════════════════════════
 * SALARY STRUCTURES
 * ════════════════════════════════════════════════════════════════════════════ */

const AMOUNT_KEYS = [...EARNINGS.map((e) => e.key), ...DEDUCTIONS.map((d) => d.key)] as (EarningKey | DeductionKey)[];

const STRUCTURE_LABELS: Record<string, string> = {
  effectiveFrom: "Effective from",
  ...Object.fromEntries([...EARNINGS, ...DEDUCTIONS].map((f) => [f.key, f.label])),
  note: "Note",
};

/**
 * Add a salary structure for a staff member from an effective date, or
 * correct one (`id`). A raise is a new structure from its date, so the old
 * one stays as history. Under the structure's row lock:
 *
 *  - the staff record exists; the date is not before they joined nor after
 *    they left;
 *  - a correction is refused once a finalised month paid from the structure
 *    (a change is then a new structure from a later date);
 *  - one structure per staff member per date (UNIQUE).
 *
 * Every amount is recorded in the audit row. A draft month keeps the figures
 * it was generated with; generating it again picks the new ones up.
 */
export async function saveSalaryStructure(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "saveSalaryStructure");
  const staffId = idOf(fd, "staffId");
  if (!staffId) redirect(STRUCTURES);
  const id = idOf(fd, "id");
  const back = withParams(staffPath(staffId), { edit: id ?? undefined, effectiveFrom: str(fd, "effectiveFrom") || undefined });

  const effectiveFrom = str(fd, "effectiveFrom");
  const amounts = {} as StructureAmounts;
  for (const f of [...EARNINGS, ...DEDUCTIONS]) {
    const v = readAmount(str(fd, f.key));
    if (v === null) {
      await flash(`Enter ${f.label} in whole rupees, from 0 to ₹1,00,00,000, without paise.`, "error");
      redirect(back);
    }
    amounts[f.key] = v;
  }
  if (earningsOf(amounts) < 1) {
    await flash("Enter the earnings: at least the basic pay.", "error");
    redirect(back);
  }
  const note = oneLine(str(fd, "note")) || null;
  if (note && note.length > PAYROLL_TEXT_MAX) {
    await flash(`Keep the note to ${PAYROLL_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "saveSalaryStructure", me.id);

  type Outcome = { kind: "saved" | "unchanged"; name: string; draftUses: number };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const person = await tx
          .select({ id: staff.id, name: staff.name, employeeNo: staff.employeeNo, joiningDate: staff.joiningDate, leftOn: staff.leftOn })
          .from(staff)
          .where(eq(staff.id, staffId))
          .for("share")
          .then(first);
        if (!person) throw new Refused("That staff record is not on file.");
        const dateRefusal = effectiveRefusal(effectiveFrom, person);
        if (dateRefusal) throw new Refused(dateRefusal);

        const before = id ? await tx.select().from(salaryStructure).where(eq(salaryStructure.id, id)).for("update").then(first) : undefined;
        if (id && (!before || before.staffId !== staffId)) throw new Refused("That salary structure is not on record for this staff member.");

        let draftUses = 0;
        if (before) {
          const uses = await tx
            .select({ status: payrollMonth.status, n: sql<number>`count(*)::int` })
            .from(payrollLine)
            .innerJoin(payrollMonth, eq(payrollMonth.id, payrollLine.payrollMonthId))
            .where(eq(payrollLine.structureId, before.id))
            .groupBy(payrollMonth.status);
          if (uses.some((u) => u.status === "finalised" && u.n > 0)) {
            throw new Refused(
              "A finalised month paid from this structure, so it is kept as it was. Add a new structure from the date the change takes effect."
            );
          }
          draftUses = uses.find((u) => u.status === "draft")?.n ?? 0;
        }

        const clash = await tx
          .select({ id: salaryStructure.id })
          .from(salaryStructure)
          .where(and(eq(salaryStructure.staffId, staffId), eq(salaryStructure.effectiveFrom, effectiveFrom), id ? ne(salaryStructure.id, id) : undefined))
          .then(first);
        if (clash) {
          throw new Refused(`${person.name} already has a structure from ${fmtIsoDate(effectiveFrom)}. Correct that one, or choose another date.`);
        }

        const values = { effectiveFrom, ...amounts, note };
        const shown = (r: { effectiveFrom: string; note: string | null } & StructureAmounts) => ({
          effectiveFrom: fmtIsoDate(r.effectiveFrom),
          ...Object.fromEntries(AMOUNT_KEYS.map((k) => [k, inr(r[k])])),
          note: r.note,
        });
        const who = `${person.name} (${person.employeeNo})`;

        if (before) {
          const changes = diffFields(shown(before), shown(values), STRUCTURE_LABELS);
          if (changes.length === 0) return { kind: "unchanged", name: person.name, draftUses };
          await claimSubmission(tx, sent);
          const now = new Date();
          await tx.update(salaryStructure).set({ ...values, updatedBy: me.id, updatedAt: now }).where(eq(salaryStructure.id, before.id));
          await audit(tx, me.id, {
            entity: "salary_structure",
            entityId: before.id,
            action: "updated",
            summary: `Corrected the salary structure of ${who} from ${fmtIsoDate(effectiveFrom)}`,
            changes,
          });
          return { kind: "saved", name: person.name, draftUses };
        }
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(salaryStructure)
          .values({ staffId, ...values, createdBy: me.id, createdAt: new Date() })
          .returning({ id: salaryStructure.id })
          .then(one);
        await audit(tx, me.id, {
          entity: "salary_structure",
          entityId: row.id,
          action: "created",
          summary: `Salary structure for ${who} from ${fmtIsoDate(effectiveFrom)}`,
          changes: diffFields({}, shown(values), STRUCTURE_LABELS),
        });
        return { kind: "saved", name: person.name, draftUses: 0 };
      })
    );
  } catch (e) {
    // Written by someone else between the check and the write.
    if (isUniqueViolation(e)) {
      await flash(`There is already a structure from ${fmtIsoDate(effectiveFrom)} for this staff member.`, "error");
      redirect(back);
    }
    throw e;
  }

  revalidatePath(STRUCTURES);
  revalidatePath(staffPath(staffId));
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the structure already reads like that.", "info");
    redirect(staffPath(staffId));
  }
  const paid = registerMonthLabel(firstPaidMonth(effectiveFrom));
  const draft = outcome.draftUses > 0 ? " A draft register keeps the figures it was generated with: generate it again to use these." : "";
  await flash(`Salary structure saved for ${outcome.name}. It is first paid in ${paid}.${draft}`);
  redirect(staffPath(staffId));
}

/* ════════════════════════════════════════════════════════════════════════════
 * THE MONTHLY REGISTER
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Generate a month of the register, once (payroll_month_month_unique; a
 * second attempt at the same moment is refused by it): a line for every
 * staff member working in the month (registerLinesFor), the structure's
 * figures copied on, as a draft. Not a month that has not begun.
 */
export async function generatePayrollMonth(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "generatePayrollMonth");
  const month = readMonth(str(fd, "month"));
  if (!month) {
    await flash("Choose the month to generate, e.g. 2026-11.", "error");
    redirect(REGISTER);
  }
  const label = registerMonthLabel(month);
  if (month > isoDate(new Date()).slice(0, 7)) {
    await flash(`${label} has not begun. Generate a month once it has started.`, "error");
    redirect(REGISTER);
  }
  const sent = submissionOf(fd, "generatePayrollMonth", me.id);

  let id: number;
  try {
    id = await refusing(REGISTER, () =>
      db.transaction(async (tx) => {
        const existing = await tx.select({ id: payrollMonth.id }).from(payrollMonth).where(eq(payrollMonth.month, monthFirstDay(month))).then(first);
        if (existing) throw new Refused(`${label} was generated already. Open it from the list below.`);
        const lines = await registerLinesFor(tx, month);
        if (lines.length === 0) throw new Refused(`No staff member worked in ${label}. Nothing was generated.`);
        await claimSubmission(tx, sent);
        const now = new Date();
        const row = await tx
          .insert(payrollMonth)
          .values({ month: monthFirstDay(month), daysInMonth: daysIn(month), status: "draft", generatedBy: me.id, generatedAt: now })
          .returning({ id: payrollMonth.id })
          .then(one);
        await tx.insert(payrollLine).values(lines.map((l) => ({ ...l, payrollMonthId: row.id })));
        const t = registerTotals(lines);
        await audit(tx, me.id, {
          entity: "payroll_month",
          entityId: row.id,
          action: "generated",
          summary: `Salary register for ${label} generated: ${t.staff} staff, ${t.paid} paid, ${t.notSet} with no structure`,
          changes: totalsChanges(null, lines),
        });
        return row.id;
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash(`${label} was generated already. Open it from the list below.`, "error");
      redirect(REGISTER);
    }
    throw e;
  }

  revalidatePath(REGISTER);
  await flash(`${label} generated as a draft. Check the lines, add any adjustments, then finalise it.`);
  redirect(monthPath(id));
}

/**
 * Generate a draft month again from the structures and leave as they are
 * now: its lines are replaced. Refused once finalised, and refused while any
 * line has an adjustment (they would be lost): a month with adjustments is
 * corrected by more adjustments.
 */
export async function regeneratePayrollMonth(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "regeneratePayrollMonth");
  const monthId = idOf(fd, "monthId");
  if (!monthId) redirect(REGISTER);
  const back = monthPath(monthId);
  const sent = submissionOf(fd, "regeneratePayrollMonth", me.id);

  const label = await refusing(back, () =>
    db.transaction(async (tx) => {
      const m = await lockMonth(tx, monthId);
      const label = registerMonthLabel(m.month);
      if (m.status !== "draft") throw new Refused(finalisedRefusal(m.month));
      const adjusted = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(payrollAdjustment)
        .innerJoin(payrollLine, eq(payrollLine.id, payrollAdjustment.payrollLineId))
        .where(eq(payrollLine.payrollMonthId, monthId))
        .then(first);
      if ((adjusted?.n ?? 0) > 0) {
        throw new Refused(
          `${label} has adjustments, which generating it again would lose. Nothing was changed: correct the lines with further adjustments.`
        );
      }
      const before = await tx.select().from(payrollLine).where(eq(payrollLine.payrollMonthId, monthId));
      const lines = await registerLinesFor(tx, monthKey(m.month));
      if (lines.length === 0) throw new Refused(`No staff member worked in ${label}. Nothing was changed.`);
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.delete(payrollLine).where(eq(payrollLine.payrollMonthId, monthId));
      await tx.insert(payrollLine).values(lines.map((l) => ({ ...l, payrollMonthId: monthId })));
      await tx.update(payrollMonth).set({ generatedBy: me.id, generatedAt: now, updatedAt: now }).where(eq(payrollMonth.id, monthId));
      const t = registerTotals(lines);
      await audit(tx, me.id, {
        entity: "payroll_month",
        entityId: monthId,
        action: "regenerated",
        summary: `Salary register for ${label} generated again: ${t.staff} staff, ${t.paid} paid, ${t.notSet} with no structure`,
        changes: totalsChanges(before, lines),
      });
      return label;
    })
  );

  revalidatePath(REGISTER);
  revalidatePath(back);
  await flash(`${label} generated again from the structures and leave on record now.`);
  redirect(back);
}

/**
 * Add an adjustment to a line of a draft month: arrears or a bonus (added to
 * the pay) or an extra deduction (taken from it), at least ₹1, with a
 * reason. Under the month's share lock (so it cannot be finalised or
 * generated again meanwhile) and the line's lock; the line's totals and net
 * pay are recomputed. An extra deduction is refused beyond the net pay (net
 * pay is never below nought), and nothing is added to a line with no
 * structure (nothing is paid on it).
 */
export async function addPayrollAdjustment(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "addPayrollAdjustment");
  const lineId = idOf(fd, "lineId");
  if (!lineId) redirect(REGISTER);
  const back = withParams(linePath(lineId), { kind: str(fd, "kind") || undefined });
  const kind = str(fd, "kind");
  const amount = readAmount(str(fd, "amount"));
  const reason = oneLine(str(fd, "reason"));
  if (!isAdjustmentKind(kind)) {
    await flash("Choose arrears, bonus or extra deduction.", "error");
    redirect(back);
  }
  if (amount === null || amount < 1) {
    await flash("Enter the amount in whole rupees, at least ₹1 and at most ₹1,00,00,000.", "error");
    redirect(back);
  }
  if (!reason) {
    await flash("Give the reason for the adjustment.", "error");
    redirect(back);
  }
  if (reason.length > PAYROLL_TEXT_MAX) {
    await flash(`Keep the reason to ${PAYROLL_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "addPayrollAdjustment", me.id);

  const done = await refusing(back, () =>
    db.transaction(async (tx) => {
      const ref = await tx.select({ monthId: payrollLine.payrollMonthId }).from(payrollLine).where(eq(payrollLine.id, lineId)).then(first);
      if (!ref) throw new Refused("That line of the register is not on record.");
      const m = await tx.select().from(payrollMonth).where(eq(payrollMonth.id, ref.monthId)).for("share").then(first);
      if (!m) throw new Refused("That month of the register is not on record.");
      if (m.status !== "draft") throw new Refused(finalisedRefusal(m.month));
      const line = await tx.select().from(payrollLine).where(eq(payrollLine.id, lineId)).for("update").then(first);
      // Generated again since the page was opened: this line is gone.
      if (!line) throw new Refused("That line was replaced when the month was generated again. Open the month and choose the line again.");
      if (line.structureId === null) {
        throw new Refused(`${line.staffName} had no salary structure in force, so nothing is paid on this line. Set the structure, then generate the month again.`);
      }
      if (kind === "extra_deduction" && amount > line.netPay) {
        throw new Refused(
          `An extra deduction of ${inr(amount)} is more than the net pay of ${inr(line.netPay)}. Net pay never goes below nought: deduct at most ${inr(line.netPay)} now and the rest in a later month.`
        );
      }
      const additions = line.additions + (kind === "extra_deduction" ? 0 : amount);
      const extraDeductions = line.extraDeductions + (kind === "extra_deduction" ? amount : 0);
      if (additions > 2 * 10_000_000 || extraDeductions > 2 * 10_000_000) throw new Refused("That would take the line's adjustments past ₹2,00,00,000.");
      const net = netOf({ grossEarned: line.grossEarned, additions, deductionsTotal: line.deductionsTotal, extraDeductions });
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.insert(payrollAdjustment).values({ payrollLineId: line.id, kind, amount, reason, createdBy: me.id, createdAt: now });
      await tx.update(payrollLine).set({ additions, extraDeductions, ...net, updatedAt: now }).where(eq(payrollLine.id, line.id));
      const changes: Change[] = [{ field: "Net pay", from: inr(line.netPay), to: inr(net.netPay) }];
      if (line.unrecovered !== net.unrecovered) changes.push({ field: "Not recovered", from: inr(line.unrecovered), to: inr(net.unrecovered) });
      await audit(tx, me.id, {
        entity: "payroll_line",
        entityId: line.id,
        action: "adjustment_added",
        summary: `${ADJUSTMENT_KIND_LABEL[kind]} of ${inr(amount)} for ${line.staffName} (${line.employeeNo}), ${registerMonthLabel(m.month)}`,
        changes,
        reason,
      });
      return { name: line.staffName, net: net.netPay };
    })
  );

  revalidatePath(linePath(lineId));
  revalidatePath(REGISTER);
  await flash(`${ADJUSTMENT_KIND_LABEL[kind]} of ${inr(amount)} added for ${done.name}. Net pay is now ${inr(done.net)}.`);
  redirect(linePath(lineId));
}

/**
 * Finalise a draft month: it is locked for good (no adjustment, no
 * generating again). Guarded on status = 'draft' under the month's lock, so
 * it happens once.
 */
export async function finalisePayrollMonth(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "finalisePayrollMonth");
  const monthId = idOf(fd, "monthId");
  if (!monthId) redirect(REGISTER);
  const back = monthPath(monthId);
  const sent = submissionOf(fd, "finalisePayrollMonth", me.id);

  const label = await refusing(back, () =>
    db.transaction(async (tx) => {
      const m = await lockMonth(tx, monthId);
      const label = registerMonthLabel(m.month);
      if (m.status !== "draft") throw new Refused(`${label} was finalised already. Nothing was changed.`);
      const lines = await tx.select().from(payrollLine).where(eq(payrollLine.payrollMonthId, monthId));
      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(payrollMonth)
        .set({ status: "finalised", finalisedBy: me.id, finalisedAt: now, updatedAt: now })
        .where(and(eq(payrollMonth.id, monthId), eq(payrollMonth.status, "draft")))
        .returning({ id: payrollMonth.id });
      if (done.length !== 1) throw new Refused(`${label} was finalised already. Nothing was changed.`);
      const t = registerTotals(lines);
      await audit(tx, me.id, {
        entity: "payroll_month",
        entityId: monthId,
        action: "finalised",
        summary: `Salary register for ${label} finalised: ${t.paid} paid, net pay ${inr(t.net)}`,
        changes: [{ field: "Status", from: "Draft", to: "Finalised" }, ...totalsChanges(null, lines)],
      });
      return label;
    })
  );

  revalidatePath(REGISTER);
  revalidatePath(back);
  await flash(`${label} finalised. It is locked: a correction goes into a later month as an adjustment.`);
  redirect(back);
}

/**
 * A payslip was printed: called by the Print button on the payslip, just
 * before the browser's print dialog, never by opening the page (a GET
 * writes nothing). One audit row, with no amounts. Each click carries its
 * own token, so a request sent again by the network is logged once.
 */
export async function recordPayslipPrinted(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "billing", "insurance", "mrd"]);
  await requirePayroll(me, "recordPayslipPrinted");
  const lineId = idOf(fd, "lineId");
  if (!lineId) return;
  const sent = submissionOf(fd, "recordPayslipPrinted", me.id);
  try {
    await db.transaction(async (tx) => {
      const row = await tx
        .select({ id: payrollLine.id, staffName: payrollLine.staffName, employeeNo: payrollLine.employeeNo, month: payrollMonth.month, status: payrollMonth.status })
        .from(payrollLine)
        .innerJoin(payrollMonth, eq(payrollMonth.id, payrollLine.payrollMonthId))
        .where(eq(payrollLine.id, lineId))
        .then(first);
      if (!row) return;
      await claimSubmission(tx, sent);
      await audit(tx, me.id, {
        entity: "payroll_line",
        entityId: row.id,
        action: "printed",
        summary: `Payslip printed: ${row.staffName} (${row.employeeNo}), ${registerMonthLabel(row.month)}${row.status === "draft" ? " (draft)" : ""}`,
      });
    });
  } catch (e) {
    // The same click sent twice: logged once already.
    if (!(e instanceof AlreadySubmitted)) throw e;
  }
}
