import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, History, Lock, Printer, RefreshCw, UserX } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_860, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { finalisePayrollMonth, regeneratePayrollMonth } from "@/app/actions/payroll";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import { inr } from "@/lib/money";
import { payrollAudit, payrollLinesOf, payrollMonthById } from "@/lib/payroll-data";
import { PAYROLL_STATUS_LABEL, PAYROLL_STATUS_TONE, daysNote, fmtPayDays, registerMonthLabel, registerTotals } from "@/lib/payroll";

export const dynamic = "force-dynamic";

const S = STACK_860;
const CELL = "min-w-0 flex-1 basis-[150px] justify-between";
const NUM = "tnum @min-[860px]:text-right";
const ROW_ACTION =
  "inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * One month of the salary register (hospital feedback step 5f): its totals,
 * a line per staff member (days payable and why fewer, gross earned,
 * deductions, adjustments, net pay; "structure not set" lines are not paid),
 * Export CSV, each line's page (adjust while a draft) and payslip, and the
 * month's own history. While a draft: Finalise, and Generate Again when no
 * line has an adjustment. Finalised: read only.
 */
export default async function PayrollMonthPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const m = await payrollMonthById(id);
  if (!m) notFound();
  const [rows, history] = await Promise.all([payrollLinesOf(id), payrollAudit("payroll_month", [id])]);
  const lines = rows.map((r) => r.line);
  const t = registerTotals(lines);
  const label = registerMonthLabel(m.month);
  const draft = m.status === "draft";
  const adjusted = rows.some((r) => r.adjustments > 0);
  const unrecovered = lines.filter((l) => l.unrecovered > 0);

  return (
    <>
      <PageHeader
        title={`Salary Register: ${label}`}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <Badge tone={PAYROLL_STATUS_TONE[m.status]} dot>
              {PAYROLL_STATUS_LABEL[m.status]}
            </Badge>
            <span>
              {m.daysInMonth} days · generated {fmtDateTime(m.generatedAt)} by {m.generatedBy ?? "unknown"}
            </span>
          </span>
        }
        actions={
          <>
            <BackLink href="/payroll">Back to Payroll</BackLink>
            {/* A plain link: the CSV route checks Payroll again and is never cached or prefetched. */}
            <a href={`/payroll/${m.id}/csv`} className={buttonVariants({ variant: "secondary" })} download>
              <Download size={14} strokeWidth={2} aria-hidden />
              Export CSV
            </a>
          </>
        }
      />

      {draft ? (
        <Notice
          tone="info"
          icon={AlertTriangle}
          title="Draft"
          className="mb-[20px]"
          actions={
            <div className="flex flex-wrap items-center gap-[8px]">
              {!adjusted && (
                <form action={regeneratePayrollMonth}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="monthId" value={m.id} />
                  <ConfirmSubmit
                    variant="secondary"
                    prompt={`Generate ${label} again from the structures and leave on record now? Every line is replaced.`}
                    confirmLabel="Generate Again"
                  >
                    <RefreshCw size={15} strokeWidth={2} aria-hidden />
                    Generate Again
                  </ConfirmSubmit>
                </form>
              )}
              <form action={finalisePayrollMonth}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="monthId" value={m.id} />
                <ConfirmSubmit
                  prompt={`Finalise ${label}? It is locked for good: no adjustment, no generating again.`}
                  confirmLabel="Finalise"
                >
                  <Lock size={15} strokeWidth={2} aria-hidden />
                  Finalise
                </ConfirmSubmit>
              </form>
            </div>
          }
        >
          Check the lines and add any arrears, bonus or extra deduction on a line&apos;s page, then finalise.{" "}
          {adjusted
            ? "Lines have adjustments, so the month is not generated again: correct it with further adjustments."
            : "A structure or leave changed since it was generated? Generate it again (while no line has an adjustment)."}
        </Notice>
      ) : (
        <Notice tone="ok" icon={CheckCircle2} title="Finalised" className="mb-[20px]">
          {m.finalisedAt ? fmtDateTime(m.finalisedAt) : ""}
          {m.finalisedBy ? ` by ${m.finalisedBy}` : ""}. Locked: nothing on this month changes. A correction goes into a later month as an
          adjustment.
        </Notice>
      )}

      {unrecovered.length > 0 && (
        <Notice tone="warn" title="Deductions not fully recovered" className="mb-[20px]">
          {unrecovered.length === 1 ? "One line's" : `${unrecovered.length} lines'`} fixed deductions are more than the pay earned this month
          ({inr(t.unrecovered)} in all). Net pay stays at nought; recover the rest in a later month with an extra deduction.
        </Notice>
      )}

      <section aria-label="Register totals" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Staff Paid" icon={<CheckCircle2 strokeWidth={2} />} className={CELL}>
              <FigureValue value={t.paid} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Structure Not Set" icon={<UserX strokeWidth={2} />} iconClassName={t.notSet ? "text-warn" : undefined} className={CELL}>
              <FigureValue value={t.notSet} tone={t.notSet ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Gross Earnings" className={CELL}>
              <FigureValue value={inr(t.gross)} size="md" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Deductions" className={CELL}>
              <FigureValue value={inr(t.deductions)} size="md" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Net Pay" className={CELL}>
              <FigureValue value={inr(t.net)} size="md" className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <Panel title="Lines" note={`${lines.length} staff`} bodyClassName="p-0">
        <div className="@container">
          <Table role="table" className={S.table} aria-label={`Salary register, ${label}`}>
            <THead role="rowgroup" className={S.head}>
              <TR role="row">
                <TH role="columnheader">Staff</TH>
                <TH role="columnheader">Days Payable</TH>
                <TH role="columnheader" className="text-right">
                  Gross Earned
                </TH>
                <TH role="columnheader" className="text-right">
                  Deductions
                </TH>
                <TH role="columnheader" className="text-right">
                  Arrears and Bonus
                </TH>
                <TH role="columnheader" className="text-right">
                  Net Pay
                </TH>
                <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
              </TR>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map(({ line: l, adjustments }) => {
                const note = daysNote(l);
                const notSet = l.structureId === null;
                return (
                  <TR key={l.id} role="row" className={S.row}>
                    <td role="cell" className={stackCell(S, { full: true })}>
                      <Link href={`/payroll/line/${l.id}`} className="font-medium text-ink hover:text-accent">
                        {l.staffName}
                      </Link>
                      <span className="block text-caption text-ink-3">
                        {l.employeeNo} · {l.designation} · {l.departmentName}
                      </span>
                      {notSet && (
                        <span className="mt-[4px] block">
                          <Badge tone="warn" icon={<UserX />}>
                            Structure not set: not paid
                          </Badge>
                        </span>
                      )}
                      {adjustments > 0 && (
                        <span className="mt-[4px] block text-caption text-ink-3">
                          {adjustments} {adjustments === 1 ? "adjustment" : "adjustments"}
                        </span>
                      )}
                    </td>
                    <td role="cell" data-label="Days Payable" className={stackCell(S, { label: true }, "tnum text-ink-2")}>
                      {fmtPayDays(l.daysPayable)} of {l.daysInMonth}
                      {note && <span className="block text-caption text-ink-3">{note}</span>}
                    </td>
                    <td role="cell" data-label="Gross Earned" className={stackCell(S, { label: true }, NUM)}>
                      {notSet ? "–" : inr(l.grossEarned)}
                    </td>
                    <td role="cell" data-label="Deductions" className={stackCell(S, { label: true }, NUM)}>
                      {notSet ? "–" : inr(l.deductionsTotal + l.extraDeductions)}
                      {l.extraDeductions > 0 && <span className="block text-caption text-ink-3">incl. {inr(l.extraDeductions)} extra</span>}
                    </td>
                    <td role="cell" data-label="Arrears and Bonus" className={stackCell(S, { label: true }, NUM)}>
                      {l.additions > 0 ? inr(l.additions) : "–"}
                    </td>
                    <td role="cell" data-label="Net Pay" className={stackCell(S, { label: true }, `${NUM} font-semibold`)}>
                      {notSet ? "–" : inr(l.netPay)}
                      {l.unrecovered > 0 && <span className="block text-caption font-normal text-warn">{inr(l.unrecovered)} not recovered</span>}
                    </td>
                    <td role="cell" className={stackCell(S, { end: true }, "@min-[860px]:w-[1%] @min-[860px]:whitespace-nowrap")}>
                      <span className="flex flex-wrap gap-[4px] @min-[860px]:justify-end">
                        <Link href={`/payroll/line/${l.id}`} aria-label={`Open ${l.staffName}'s line`} className={ROW_ACTION}>
                          {draft && !notSet ? "Adjust" : "Open"}
                        </Link>
                        <Link href={`/print/payslip/${l.id}`} aria-label={`Payslip for ${l.staffName}`} className={ROW_ACTION}>
                          <Printer size={13} strokeWidth={2} aria-hidden className="mr-[4px]" />
                          Payslip
                        </Link>
                      </span>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
        <p className="border-t border-line px-gutter-sm py-[12px] text-caption text-ink-3 sm:px-gutter">
          Earnings are paid for the days payable (rounded to the rupee); fixed deductions are taken in full, as Accounts entered them. Net pay
          never goes below nought.
        </p>
      </Panel>

      <Panel
        title={
          <h2 className="flex items-center gap-[8px] text-card-title font-semibold text-ink">
            <History size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
            History
          </h2>
        }
        className="mt-stack"
        bodyClassName="p-0"
      >
        <AuditTrail entries={history} showEntity={false} empty="Nothing has been recorded for this month yet." />
      </Panel>
    </>
  );
}
