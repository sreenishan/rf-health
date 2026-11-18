import Link from "next/link";
import { notFound } from "next/navigation";
import { CirclePlus, History, Lock, Printer, UserX } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { addPayrollAdjustment } from "@/app/actions/payroll";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import { inr } from "@/lib/money";
import { adjustmentsOf, payrollAudit, payrollLineById } from "@/lib/payroll-data";
import {
  ADJUSTMENT_KINDS,
  ADJUSTMENT_KIND_LABEL,
  DEDUCTIONS,
  PAYROLL_STATUS_LABEL,
  PAYROLL_STATUS_TONE,
  PAYROLL_TEXT_MAX,
  daysNote,
  fmtPayDays,
  isAdjustmentKind,
  registerMonthLabel,
} from "@/lib/payroll";

export const dynamic = "force-dynamic";

const NOTE = "mt-[12px] text-caption text-ink-3";
const FORM_FOOT = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";
const ROW = "flex items-baseline justify-between gap-[12px] py-[6px] text-body-sm";
const TOTAL_ROW = "flex items-baseline justify-between gap-[12px] border-t border-line pt-[8px] mt-[4px] text-body font-semibold text-ink";

/**
 * One line of the salary register (hospital feedback step 5f): the days
 * payable and why, the earnings at full rate and as paid, the fixed
 * deductions, the adjustments, net pay, and the line's history. While the
 * month is a draft, Add Adjustment (arrears, bonus or extra deduction, with
 * a reason); finalised, read only. The payslip prints from here.
 */
export default async function PayrollLinePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const found = await payrollLineById(id);
  if (!found) notFound();
  const { line: l, month: m } = found;
  const sp = await searchParams;
  const [adjustments, history] = await Promise.all([adjustmentsOf(id), payrollAudit("payroll_line", [id])]);
  const label = registerMonthLabel(m.month);
  const draft = m.status === "draft";
  const notSet = l.structureId === null;
  const note = daysNote(l);
  const kind = sp.kind && isAdjustmentKind(sp.kind) ? sp.kind : "";

  const earnings: [string, number, number][] = [
    ["Basic", l.basic, l.earnedBasic],
    ["HRA", l.hra, l.earnedHra],
    ["Conveyance", l.conveyance, l.earnedConveyance],
    ["Other allowance", l.otherAllowance, l.earnedOtherAllowance],
  ];
  const fullRate = l.basic + l.hra + l.conveyance + l.otherAllowance;

  return (
    <>
      <PageHeader
        title={l.staffName}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              {l.employeeNo} · {l.designation} · {l.departmentName} · {label}
            </span>
            <Badge tone={PAYROLL_STATUS_TONE[m.status]} dot>
              {PAYROLL_STATUS_LABEL[m.status]}
            </Badge>
          </span>
        }
        actions={
          <>
            <BackLink href={`/payroll/${m.id}`}>Back to {label}</BackLink>
            <Link href={`/print/payslip/${l.id}`} className={buttonVariants({ variant: "secondary" })}>
              <Printer size={14} strokeWidth={2} aria-hidden />
              Payslip
            </Link>
          </>
        }
      />

      {notSet && (
        <Notice tone="warn" icon={UserX} title="Structure not set: not paid" className="mb-[20px]">
          No salary structure was in force for {l.staffName} in {label}, so nothing is paid on this line.{" "}
          <Link href={`/payroll/structures/${l.staffId}`} className="font-medium text-accent hover:underline">
            Set the structure
          </Link>
          {draft ? ", then generate the month again." : "; pay this month as arrears in a later month."}
        </Notice>
      )}
      {!draft && (
        <Notice tone="info" icon={Lock} title="Finalised" className="mb-[20px]">
          {label} is locked. A correction goes into a later month as an adjustment.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title="Pay">
            <div className="grid gap-x-[32px] gap-y-[20px] md:grid-cols-2">
              <section aria-label="Earnings">
                <h3 className="microlabel mb-[6px]">Earnings</h3>
                <p className="mb-[6px] text-caption text-ink-3">
                  Paid for {fmtPayDays(l.daysPayable)} of {l.daysInMonth} days{note ? ` (${note})` : ""}.
                </p>
                {earnings.map(([name, full, earned]) => (
                  <div key={name} className={ROW}>
                    <span className="text-ink-2">
                      {name}
                      {full !== earned && <span className="ml-[6px] text-caption text-ink-3">of {inr(full)}</span>}
                    </span>
                    <span className="tnum text-ink">{inr(earned)}</span>
                  </div>
                ))}
                <div className={TOTAL_ROW}>
                  <span>Gross earned</span>
                  <span className="tnum">{inr(l.grossEarned)}</span>
                </div>
                {fullRate !== l.grossEarned && <p className="mt-[4px] text-caption text-ink-3">Full month: {inr(fullRate)}</p>}
              </section>
              <section aria-label="Deductions">
                <h3 className="microlabel mb-[6px]">Deductions</h3>
                <p className="mb-[6px] text-caption text-ink-3">As Accounts entered them, in full.</p>
                {DEDUCTIONS.map((d) => (
                  <div key={d.key} className={ROW}>
                    <span className="text-ink-2">{d.label}</span>
                    <span className="tnum text-ink">{inr(l[d.key])}</span>
                  </div>
                ))}
                {l.extraDeductions > 0 && (
                  <div className={ROW}>
                    <span className="text-ink-2">Extra deductions</span>
                    <span className="tnum text-ink">{inr(l.extraDeductions)}</span>
                  </div>
                )}
                <div className={TOTAL_ROW}>
                  <span>Total deductions</span>
                  <span className="tnum">{inr(l.deductionsTotal + l.extraDeductions)}</span>
                </div>
              </section>
            </div>
            <div className="mt-[20px] rounded-card border border-line bg-surface-2 px-[16px] py-[12px]">
              {l.additions > 0 && (
                <div className={ROW}>
                  <span className="text-ink-2">Arrears and bonus</span>
                  <span className="tnum text-ink">{inr(l.additions)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-[12px] text-body font-semibold text-ink">
                <span>Net pay</span>
                <span className="tnum text-[18px]">{inr(l.netPay)}</span>
              </div>
              {l.unrecovered > 0 && (
                <p className="mt-[6px] text-caption text-warn">
                  {inr(l.unrecovered)} of the deductions was not recovered: the pay earned this month is less. Net pay stays at nought;
                  recover it in a later month with an extra deduction.
                </p>
              )}
            </div>
          </Panel>

          <Panel title={`Adjustments (${adjustments.length})`} className="mt-stack" bodyClassName={adjustments.length ? "p-0" : undefined}>
            {adjustments.length === 0 ? (
              <p className="text-body-sm text-ink-3">No arrears, bonus or extra deduction on this line.</p>
            ) : (
              <ol className="divide-y divide-line">
                {adjustments.map((a) => (
                  <li key={a.id} className="px-gutter py-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-[8px]">
                      <span className="flex flex-wrap items-center gap-[8px]">
                        <Badge tone={a.kind === "extra_deduction" ? "warn" : "info"}>{ADJUSTMENT_KIND_LABEL[a.kind]}</Badge>
                        <span className="text-caption text-ink-3">
                          {fmtDateTime(a.createdAt)} · {a.by}
                        </span>
                      </span>
                      <span className="font-semibold tnum text-ink">
                        {a.kind === "extra_deduction" ? "−" : "+"}
                        {inr(a.amount)}
                      </span>
                    </div>
                    <p className="mt-[4px] break-words text-body-sm text-ink-2">{a.reason}</p>
                  </li>
                ))}
              </ol>
            )}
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
            <AuditTrail entries={history} showEntity={false} empty="Nothing has been recorded for this line yet." />
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Add Adjustment">
            {!draft ? (
              <p className="text-body-sm text-ink-3">{label} is finalised. Put a correction into a later month&apos;s line as an adjustment.</p>
            ) : notSet ? (
              <p className="text-body-sm text-ink-3">Nothing is paid on a line with no structure. Set the structure, then generate the month again.</p>
            ) : (
              <form action={addPayrollAdjustment}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="lineId" value={l.id} />
                <FieldGrid>
                  <Field label="Type" required span={12}>
                    <Select name="kind" required defaultValue={kind}>
                      <option value="" disabled>
                        Choose a type…
                      </option>
                      {ADJUSTMENT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {ADJUSTMENT_KIND_LABEL[k]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Amount (₹)" required span={12} hint="Whole rupees, at least ₹1">
                    <Input name="amount" inputMode="numeric" pattern="[0-9,]*" required maxLength={12} autoComplete="off" />
                  </Field>
                  <Field label="Reason" required span={12} hint="e.g. Arrears of the October increment; Diwali bonus; Salary advance recovery.">
                    <Textarea name="reason" required maxLength={PAYROLL_TEXT_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                <p className={NOTE}>
                  Arrears and a bonus add to the net pay; an extra deduction takes from it, at most the net pay now ({inr(l.netPay)}). An
                  adjustment is kept with who added it and why; it is not edited or removed.
                </p>
                <div className={FORM_FOOT}>
                  <SubmitButton>
                    <CirclePlus size={15} strokeWidth={2} aria-hidden />
                    Add Adjustment
                  </SubmitButton>
                </div>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
