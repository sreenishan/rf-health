import Link from "next/link";
import { notFound } from "next/navigation";
import { History, Pencil, Printer, Save, WalletCards } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Input, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveSalaryStructure } from "@/app/actions/payroll";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { isoDate } from "@/lib/scheduling";
import { STAFF_STATUS_LABEL, fmtIsoDate, isIsoDate } from "@/lib/staff";
import { inr } from "@/lib/money";
import { linesOfStaff, payrollAudit, payrollStaff, structuresOf } from "@/lib/payroll-data";
import {
  DEDUCTIONS,
  EARNINGS,
  PAYROLL_STATUS_LABEL,
  PAYROLL_STATUS_TONE,
  PAYROLL_TEXT_MAX,
  deductionsOf,
  earningsOf,
  registerMonthLabel,
  structureOn,
} from "@/lib/payroll";

export const dynamic = "force-dynamic";

const S = STACK_652;
const NOTE = "mt-[12px] text-caption text-ink-3";
const FORM_FOOT = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * One staff member's salary structures (hospital feedback step 5f): every
 * structure, newest first (the one in force today marked), with what it
 * earns and deducts and whether a month paid from it; Add Structure (a
 * raise is a new structure from its date, filled in from the one in force);
 * Correct a structure no finalised month has paid from (?edit=<id>); their
 * payslips; and the structures' history with every amount.
 */
export default async function StaffStructuresPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string; effectiveFrom?: string }>;
}) {
  await requirePageAccess();
  const id = parseId((await params).id);
  if (!id) notFound();
  const person = await payrollStaff(id);
  if (!person) notFound();
  const sp = await searchParams;
  const today = isoDate(new Date());
  const [rows, lines] = await Promise.all([structuresOf(id), linesOfStaff(id)]);
  const history = await payrollAudit(
    "salary_structure",
    rows.map((r) => r.structure.id)
  );
  const current = structureOn(
    rows.map((r) => r.structure),
    today
  );
  const editId = parseId(sp.edit);
  const editing = rows.find((r) => r.structure.id === editId && r.finalisedUses === 0)?.structure;
  // A new structure starts from the one in force (a raise changes a figure or two).
  const base = editing ?? current ?? null;
  const carriedDate = sp.effectiveFrom && isIsoDate(sp.effectiveFrom) ? sp.effectiveFrom : undefined;

  return (
    <>
      <PageHeader
        title={person.name}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              {person.employeeNo} · {person.designation} · {person.department} · joined {fmtIsoDate(person.joiningDate)}
              {person.leftOn ? ` · left ${fmtIsoDate(person.leftOn)}` : ""}
            </span>
            <Badge tone={person.status === "active" ? "ok" : "neutral"} dot>
              {STAFF_STATUS_LABEL[person.status]}
            </Badge>
          </span>
        }
        actions={<BackLink href="/payroll/structures">Back to Salary Structures</BackLink>}
      />

      {!current && (
        <Notice tone="warn" icon={WalletCards} title="No structure in force today" className="mb-[20px]">
          {rows.length === 0
            ? `${person.name} has no salary structure, so the register lists them as "structure not set" and pays nothing.`
            : "The structures on file start later than today."}{" "}
          Add one below.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title={`Structures (${rows.length})`} bodyClassName={rows.length ? "p-0" : undefined}>
            {rows.length === 0 ? (
              <p className="text-body-sm text-ink-3">None yet.</p>
            ) : (
              <div className="@container">
                <Table role="table" className={S.table} aria-label="Salary structures">
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Effective From</TH>
                      <TH role="columnheader">Earnings</TH>
                      <TH role="columnheader">Fixed Deductions</TH>
                      <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map(({ structure: s, finalisedUses, draftUses }) => (
                      <TR key={s.id} role="row" className={S.row}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="flex flex-wrap items-center gap-[8px] font-medium text-ink">
                            {fmtIsoDate(s.effectiveFrom)}
                            {current?.id === s.id && (
                              <Badge tone="ok" dot>
                                In force
                              </Badge>
                            )}
                            {s.effectiveFrom > today && <Badge tone="info">Starts later</Badge>}
                          </span>
                          <span className="block text-caption text-ink-3">
                            {finalisedUses > 0
                              ? `Paid in ${finalisedUses} finalised ${finalisedUses === 1 ? "month" : "months"}`
                              : draftUses > 0
                                ? `In ${draftUses} draft ${draftUses === 1 ? "month" : "months"}`
                                : "Not paid from yet"}
                          </span>
                          {s.note && <span className="mt-[2px] block break-words text-caption text-ink-2">{s.note}</span>}
                        </td>
                        <td role="cell" data-label="Earnings" className={stackCell(S, { label: true }, "text-ink-2")}>
                          <span className="font-semibold tnum text-ink">{inr(earningsOf(s))}</span>
                          <span className="block text-caption text-ink-3">
                            {EARNINGS.filter((e) => s[e.key] > 0)
                              .map((e) => `${e.label} ${inr(s[e.key])}`)
                              .join(" · ")}
                          </span>
                        </td>
                        <td role="cell" data-label="Fixed Deductions" className={stackCell(S, { label: true }, "text-ink-2")}>
                          <span className="font-semibold tnum text-ink">{inr(deductionsOf(s))}</span>
                          <span className="block text-caption text-ink-3">
                            {DEDUCTIONS.filter((d) => s[d.key] > 0)
                              .map((d) => `${d.label} ${inr(s[d.key])}`)
                              .join(" · ") || "None"}
                          </span>
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                          {finalisedUses === 0 ? (
                            <Link href={`/payroll/structures/${person.id}?edit=${s.id}`} aria-label={`Correct the structure from ${fmtIsoDate(s.effectiveFrom)}`} className={ROW_ACTION}>
                              <Pencil size={13} strokeWidth={2} aria-hidden className="mr-[4px]" />
                              Correct
                            </Link>
                          ) : (
                            <span className="text-caption text-ink-3">Kept as paid</span>
                          )}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel title={`Payslips (${lines.length})`} className="mt-stack" bodyClassName={lines.length ? "p-0" : undefined}>
            {lines.length === 0 ? (
              <p className="text-body-sm text-ink-3">No month of the register includes {person.name} yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {lines.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-[8px] px-gutter py-[10px]">
                    <span className="flex flex-wrap items-center gap-[8px]">
                      <Link href={`/payroll/line/${l.id}`} className="font-medium text-ink hover:text-accent">
                        {registerMonthLabel(l.month)}
                      </Link>
                      <Badge tone={PAYROLL_STATUS_TONE[l.status]} dot>
                        {PAYROLL_STATUS_LABEL[l.status]}
                      </Badge>
                    </span>
                    <span className="flex items-center gap-[12px]">
                      <span className="tnum text-body-sm text-ink">{l.structureId === null ? "Not paid" : inr(l.netPay)}</span>
                      <Link href={`/print/payslip/${l.id}`} aria-label={`Payslip, ${registerMonthLabel(l.month)}`} className={ROW_ACTION}>
                        <Printer size={13} strokeWidth={2} aria-hidden className="mr-[4px]" />
                        Payslip
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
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
            <AuditTrail entries={history} showEntity={false} empty="No structure has been recorded yet." />
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel
            title={editing ? `Correct Structure from ${fmtIsoDate(editing.effectiveFrom)}` : "Add Structure"}
            actions={
              editing ? (
                <Link href={`/payroll/structures/${person.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Add instead
                </Link>
              ) : undefined
            }
          >
            <form action={saveSalaryStructure} key={editing ? `edit-${editing.id}` : "new"}>
              {/* Enter never saves a structure: only a click does. */}
              <NoImplicitSubmit />
              <SubmissionToken />
              <input type="hidden" name="staffId" value={person.id} />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field
                  label="Effective From"
                  required
                  span={12}
                  hint="Paid from the month it starts on the 1st; a date later in a month first applies to the next month."
                >
                  <Input
                    name="effectiveFrom"
                    type="date"
                    required
                    min={person.joiningDate}
                    max={person.leftOn ?? undefined}
                    defaultValue={carriedDate ?? editing?.effectiveFrom ?? ""}
                  />
                </Field>
              </FieldGrid>
              <h3 className="microlabel mb-[8px] mt-[18px]">Earnings (₹ a month)</h3>
              <FieldGrid>
                {EARNINGS.map((e) => (
                  <Field key={e.key} label={e.label} required={e.key === "basic"} span={6}>
                    <Input
                      name={e.key}
                      inputMode="numeric"
                      pattern="[0-9,]*"
                      required={e.key === "basic"}
                      maxLength={12}
                      autoComplete="off"
                      defaultValue={base ? String(base[e.key]) : ""}
                    />
                  </Field>
                ))}
              </FieldGrid>
              <h3 className="microlabel mb-[8px] mt-[18px]">Fixed Deductions (₹ a month)</h3>
              <FieldGrid>
                {DEDUCTIONS.map((d) => (
                  <Field key={d.key} label={d.label} span={6}>
                    <Input
                      name={d.key}
                      inputMode="numeric"
                      pattern="[0-9,]*"
                      maxLength={12}
                      autoComplete="off"
                      defaultValue={base ? String(base[d.key]) : ""}
                    />
                  </Field>
                ))}
              </FieldGrid>
              <FieldGrid>
                <Field label="Note" span={12} hint="Optional, e.g. Annual increment 2026.">
                  <Textarea name="note" maxLength={PAYROLL_TEXT_MAX} rows={2} defaultValue={editing?.note ?? ""} />
                </Field>
              </FieldGrid>
              <p className={NOTE}>
                Whole rupees; a blank is nought. Deductions are the amounts Accounts works out: the system does not calculate PF, ESI,
                professional tax or TDS. {editing ? "A correction changes this structure in place (it is recorded with every amount); a month already generated as a draft keeps its figures until it is generated again." : "A raise is a new structure from its date: the earlier one stays as history."}
              </p>
              <div className={FORM_FOOT}>
                {editing && (
                  <Link href={`/payroll/structures/${person.id}`} className={buttonVariants({ variant: "secondary" })}>
                    Cancel
                  </Link>
                )}
                <SubmitButton>
                  <Save size={15} strokeWidth={2} aria-hidden />
                  {editing ? "Save Correction" : "Add Structure"}
                </SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
