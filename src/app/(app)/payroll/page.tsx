import Link from "next/link";
import { CalendarPlus, FileSpreadsheet } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { generatePayrollMonth } from "@/app/actions/payroll";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtDateTime } from "@/lib/utils";
import { inr } from "@/lib/money";
import { payrollMonths } from "@/lib/payroll-data";
import { PAYROLL_STATUS_LABEL, PAYROLL_STATUS_TONE, registerMonthLabel } from "@/lib/payroll";
import { PayrollTabs } from "./_components/payroll-tabs";

export const dynamic = "force-dynamic";

const S = STACK_652;
const NOTE = "mt-[12px] text-caption text-ink-3";
const FORM_FOOT = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Payroll, the Salary Register (hospital feedback step 5f, owner approval 18
 * Nov 2026): every generated month, newest first, with its totals and
 * status, and Generate Month. The administrator and logins granted Payroll
 * only (requirePageAccess opens it through the module, MODULE_NAV; never a
 * clinical role).
 */
export default async function PayrollPage() {
  await requirePageAccess();
  const thisMonth = isoDate(new Date()).slice(0, 7);
  const months = await payrollMonths();
  const drafts = months.filter((m) => m.status === "draft").length;
  const hasThisMonth = months.some((m) => m.month.startsWith(thisMonth));

  return (
    <>
      <PageHeader title="Payroll" subtitle="The monthly salary register: generate a month, adjust it, finalise it, then print payslips" />
      <PayrollTabs current="register" drafts={drafts} />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title="Salary Register" note={`${months.length} ${months.length === 1 ? "month" : "months"}`} bodyClassName="p-0">
            {months.length === 0 ? (
              <EmptyState
                icon={<FileSpreadsheet strokeWidth={1.75} />}
                title="No month generated yet"
                message="Set the staff's salary structures, then generate the first month with Generate Month."
                action={
                  <Link href="/payroll/structures" className="text-body-sm font-medium text-accent hover:underline">
                    Salary Structures
                  </Link>
                }
              />
            ) : (
              <div className="@container">
                <Table role="table" className={S.table} aria-label="Generated months">
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Month</TH>
                      <TH role="columnheader">Staff</TH>
                      <TH role="columnheader" className="text-right">
                        Gross
                      </TH>
                      <TH role="columnheader" className="text-right">
                        Deductions
                      </TH>
                      <TH role="columnheader" className="text-right">
                        Net Pay
                      </TH>
                      <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {months.map((m) => (
                      <TR key={m.id} role="row" className={S.row}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="flex flex-wrap items-center gap-[8px]">
                            <Link href={`/payroll/${m.id}`} className="font-medium text-ink hover:text-accent">
                              {registerMonthLabel(m.month)}
                            </Link>
                            <Badge tone={PAYROLL_STATUS_TONE[m.status]} dot>
                              {PAYROLL_STATUS_LABEL[m.status]}
                            </Badge>
                          </span>
                          <span className="block text-caption text-ink-3">
                            {m.status === "finalised" && m.finalisedAt ? `Finalised ${fmtDateTime(m.finalisedAt)}` : `Generated ${fmtDateTime(m.generatedAt)}`}
                          </span>
                        </td>
                        <td role="cell" data-label="Staff" className={stackCell(S, { label: true }, "text-ink-2 tnum")}>
                          {m.staff}
                          {m.notSet > 0 && <span className="block text-caption text-warn">{m.notSet} with no structure</span>}
                        </td>
                        <td role="cell" data-label="Gross" className={stackCell(S, { label: true }, "tnum @min-[652px]:text-right")}>
                          {inr(m.gross)}
                        </td>
                        <td role="cell" data-label="Deductions" className={stackCell(S, { label: true }, "tnum @min-[652px]:text-right")}>
                          {inr(m.deductions)}
                        </td>
                        <td role="cell" data-label="Net Pay" className={stackCell(S, { label: true }, "font-semibold tnum @min-[652px]:text-right")}>
                          {inr(m.net)}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                          <Link href={`/payroll/${m.id}`} aria-label={`Open ${registerMonthLabel(m.month)}`} className={ROW_ACTION}>
                            Open
                          </Link>
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Generate Month">
            <form action={generatePayrollMonth}>
              {/* Enter never generates a month: only a click does. */}
              <NoImplicitSubmit />
              <SubmissionToken />
              <FieldGrid>
                <Field label="Month" required span={12} hint="e.g. 2026-11. The current month or an earlier one.">
                  <Input name="month" type="month" required max={thisMonth} defaultValue={hasThisMonth ? "" : thisMonth} pattern="\d{4}-\d{2}" />
                </Field>
              </FieldGrid>
              <p className={NOTE}>
                One line for every staff member working in the month, from the salary structure in force on its first day (a new joiner&apos;s
                first structure otherwise). Leave without pay and days before joining or after leaving reduce the earnings pro rata; the fixed
                deductions are taken in full. A month is generated once. While it is a draft and has no adjustments it can be generated
                again.
              </p>
              <div className={FORM_FOOT}>
                <SubmitButton>
                  <CalendarPlus size={15} strokeWidth={2} aria-hidden />
                  Generate Month
                </SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
