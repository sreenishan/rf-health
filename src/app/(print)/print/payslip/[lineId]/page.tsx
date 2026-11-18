import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { inr } from "@/lib/money";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import { PrintWatermark } from "@/components/consent-print";
import { RecordPrint } from "@/components/print-recorder";
import { recordPayslipPrinted } from "@/app/actions/payroll";
import { adjustmentsOf, payrollLineById } from "@/lib/payroll-data";
import { ADJUSTMENT_KIND_LABEL, DEDUCTIONS, fmtPayDays, registerMonthLabel, rupeesInWords } from "@/lib/payroll";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the payslip's number, never the person's name or pay. */
export async function generateMetadata({ params }: { params: Promise<{ lineId: string }> }): Promise<Metadata> {
  const id = parseId((await params).lineId);
  return { title: id ? `Payslip PS-${String(id).padStart(5, "0")}` : "Payslip" };
}

const SECTION_TITLE =
  "doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2";
const ROW = "flex items-baseline justify-between gap-3 py-[3px] text-[11px]";
const TOTAL = "mt-1 flex items-baseline justify-between gap-3 border-t border-ink pt-1 text-[11px] font-bold";

/**
 * A payslip (hospital feedback step 5f): one line of the salary register as
 * generated (the person and the structure as copied onto the line, so a
 * later change to either never changes it). Earnings as paid for the days
 * payable, the fixed deductions, the adjustments with their reasons, net pay
 * in figures and words. A draft month's payslip prints with "DRAFT" across
 * it, and a line with no structure with "NOT PAID".
 *
 * Printed by the administrator and logins holding Payroll only (canAccess
 * through MODULE_PRINTS; the page starts with requirePageAccess, so anyone
 * else gets the No access screen and a refusal event). Opening this page
 * writes nothing; the Print button logs the print (RecordPrint,
 * recordPayslipPrinted).
 */
export default async function PayslipDocument({ params }: { params: Promise<{ lineId: string }> }) {
  await requirePageAccess();
  const id = parseId((await params).lineId);
  if (!id) notFound();
  const found = await payrollLineById(id);
  if (!found) notFound();
  const { line: l, month: m } = found;
  const adjustments = await adjustmentsOf(id);
  const label = registerMonthLabel(m.month);
  const notSet = l.structureId === null;
  const watermark = notSet ? "Not paid: no structure" : m.status === "draft" ? "Draft: not final" : null;
  const earnings: [string, number][] = [
    ["Basic", l.earnedBasic],
    ["HRA", l.earnedHra],
    ["Conveyance", l.earnedConveyance],
    ["Other allowance", l.earnedOtherAllowance],
  ];
  const additions = adjustments.filter((a) => a.kind !== "extra_deduction");
  const extras = adjustments.filter((a) => a.kind === "extra_deduction");

  return (
    <PrintLayout
      docTitle="Payslip"
      meta={[
        { label: "Month", value: label },
        { label: "Payslip No", value: `PS-${String(l.id).padStart(5, "0")}` },
      ]}
      footerNote="A computer-generated payslip. Confidential."
    >
      <RecordPrint action={recordPayslipPrinted} fields={{ lineId: String(l.id) }} />
      <div className="relative">
        {watermark && <PrintWatermark text={watermark} />}

        <DocFieldRow
          cols={4}
          fields={[
            { label: "Employee", value: l.staffName },
            { label: "Employee No", value: l.employeeNo },
            { label: "Designation", value: l.designation },
            { label: "Department", value: l.departmentName },
            { label: "Days in month", value: l.daysInMonth },
            { label: "Days payable", value: fmtPayDays(l.daysPayable) },
            { label: "Leave without pay", value: l.lwpDays > 0 ? `${fmtPayDays(l.lwpDays)} days` : "None" },
            { label: "Days not employed", value: l.daysNotEmployed > 0 ? `${l.daysNotEmployed} days` : "None" },
          ]}
        />

        {notSet ? (
          <p className="mt-4 text-[11px] text-ink-2">
            No salary structure was in force for this month, so nothing is paid on this line.
          </p>
        ) : (
          <>
            <div className="avoid-break mt-4 grid grid-cols-2 gap-6">
              <section>
                <h3 className={SECTION_TITLE}>Earnings</h3>
                {earnings.map(([name, amount]) => (
                  <div key={name} className={ROW}>
                    <span>{name}</span>
                    <span className="tnum">{inr(amount)}</span>
                  </div>
                ))}
                {additions.map((a) => (
                  <div key={a.id} className={ROW}>
                    <span>
                      {ADJUSTMENT_KIND_LABEL[a.kind]}
                      <span className="block text-[9px] text-ink-3">{a.reason}</span>
                    </span>
                    <span className="tnum">{inr(a.amount)}</span>
                  </div>
                ))}
                <div className={TOTAL}>
                  <span>Total earnings</span>
                  <span className="tnum">{inr(l.grossEarned + l.additions)}</span>
                </div>
              </section>
              <section>
                <h3 className={SECTION_TITLE}>Deductions</h3>
                {DEDUCTIONS.map((d) => (
                  <div key={d.key} className={ROW}>
                    <span>{d.label}</span>
                    <span className="tnum">{inr(l[d.key])}</span>
                  </div>
                ))}
                {extras.map((a) => (
                  <div key={a.id} className={ROW}>
                    <span>
                      {ADJUSTMENT_KIND_LABEL[a.kind]}
                      <span className="block text-[9px] text-ink-3">{a.reason}</span>
                    </span>
                    <span className="tnum">{inr(a.amount)}</span>
                  </div>
                ))}
                <div className={TOTAL}>
                  <span>Total deductions</span>
                  <span className="tnum">{inr(l.deductionsTotal + l.extraDeductions)}</span>
                </div>
              </section>
            </div>

            <div className="avoid-break mt-4 border-y-2 border-ink py-2">
              <div className="flex items-baseline justify-between gap-3 text-[13px] font-bold">
                <span>Net pay</span>
                <span className="tnum">{inr(l.netPay)}</span>
              </div>
              <p className="mt-0.5 text-[10px] text-ink-2">{rupeesInWords(l.netPay)}</p>
              {l.unrecovered > 0 && (
                <p className="mt-1 text-[10px] text-ink-2">
                  {inr(l.unrecovered)} of the deductions could not be recovered from this month&apos;s pay and is carried forward.
                </p>
              )}
            </div>

            <p className="mt-3 text-[9.5px] leading-snug text-ink-3">
              Earnings are paid for {fmtPayDays(l.daysPayable)} of {l.daysInMonth} days. Deductions are as entered by Accounts.
            </p>
          </>
        )}
      </div>
    </PrintLayout>
  );
}
