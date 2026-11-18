import Link from "next/link";
import { Save, Scale } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Label, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { setLeaveBalance } from "@/app/actions/leave";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { balanceSheet, leaveDepartments, pendingCount, staffChoices } from "@/lib/leave-data";
import { LEAVE_DAYS_MAX, LEAVE_TEXT_MAX, fmtBalance } from "@/lib/leave";
import { StaffLeaveTabs } from "../_components/staff-leave-tabs";

export const dynamic = "force-dynamic";

const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const ROW_ACTION =
  "inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Staff Leave, Balances (hospital feedback step 5d): every active staff
 * member's balance of each leave type that tracks one, for a year, one
 * department or all: the days left of the days allotted. A balance not yet
 * opened shows the type's entitlement, which it opens with. Beside it, the
 * form to set the days allotted, or adjust them by a number of days, with a
 * reason (setLeaveBalance; audited with old and new values). The
 * administrator and a login granted Leave.
 */
export default async function LeaveBalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; department?: string; staff?: string; type?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const thisYear = Number(isoDate(new Date()).slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const year = years.find((y) => String(y) === sp.year) ?? thisYear;
  const [depts, people, pending] = await Promise.all([leaveDepartments(), staffChoices(), pendingCount()]);
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const { types, sheet } = await balanceSheet(year, departmentId);
  const chosenStaff = people.find((p) => String(p.id) === sp.staff);
  const chosenType = types.find((t) => String(t.id) === sp.type);
  const chosenCell = chosenStaff && chosenType ? sheet.find((s) => s.staffId === chosenStaff.id)?.cells.get(chosenType.id) : undefined;
  const filtered = year !== thisYear || !!departmentId;
  const adjustHref = (staffId: number, typeId: number) => {
    const p = new URLSearchParams({ year: String(year), staff: String(staffId), type: String(typeId) });
    if (departmentId) p.set("department", String(departmentId));
    return `/staff-leave/balances?${p.toString()}#balance-form`;
  };

  return (
    <>
      <PageHeader title="Staff Leave" subtitle="Each staff member's leave balance by type: days left of the days allotted" />
      <StaffLeaveTabs current="balances" pending={pending} />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel bodyClassName="p-0">
            <form method="get" className={FILTER_BAR}>
              <div className="w-full sm:w-[140px]">
                <Label htmlFor="balances-year">Year</Label>
                <Select id="balances-year" name="year" defaultValue={String(year)}>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="w-full sm:w-[220px]">
                <Label htmlFor="balances-department">Department</Label>
                <Select id="balances-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
                  <option value="">All departments</option>
                  {depts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {d.active ? "" : " (inactive)"}
                    </option>
                  ))}
                </Select>
              </div>
              <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                Apply
              </button>
              {filtered && <ClearFiltersLink href="/staff-leave/balances" className="inline-flex h-[36px] items-center" />}
            </form>
            {types.length === 0 ? (
              <EmptyState
                icon={<Scale strokeWidth={1.75} />}
                title="No leave type tracks a balance"
                message="Add Casual, Sick or Earned leave in Masters, Leave Types, with the days each allows a year."
              />
            ) : sheet.length === 0 ? (
              <EmptyState icon={<Scale strokeWidth={1.75} />} title="No active staff here" message="Try another department." />
            ) : (
              <>
                <Table aria-label={`Leave balances, ${year}`} className="min-w-[560px]">
                  <THead>
                    <TR>
                      <TH>Staff</TH>
                      {types.map((t) => (
                        <TH key={t.id} numeric>
                          {t.name}
                        </TH>
                      ))}
                    </TR>
                  </THead>
                  <TBody>
                    {sheet.map((s) => (
                      <TR key={s.staffId}>
                        <TD>
                          <span className="block font-medium text-ink">{s.name}</span>
                          <span className="block text-caption text-ink-3">
                            {s.employeeNo} · {s.department}
                            {s.hasLogin ? "" : " · no login"}
                          </span>
                        </TD>
                        {types.map((t) => {
                          const c = s.cells.get(t.id)!;
                          const chosen = chosenStaff?.id === s.staffId && chosenType?.id === t.id;
                          return (
                            <TD key={t.id} numeric className={cn(chosen && "bg-accent-soft/60")}>
                              <Link
                                href={adjustHref(s.staffId, t.id)}
                                aria-label={`Adjust ${s.name}'s ${t.name}, ${year}`}
                                className={cn(ROW_ACTION, "-mr-[10px] tnum")}
                              >
                                <span className={cn("font-semibold", c.opening ? "text-ink-3" : "text-ink")}>{fmtBalance(c.allotted - c.used)}</span>
                                <span className="ml-[3px] font-normal text-ink-3">/ {fmtBalance(c.allotted)}</span>
                              </Link>
                            </TD>
                          );
                        })}
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <p className="px-gutter-sm py-[12px] text-caption text-ink-3 sm:px-gutter">
                  Each figure is the days left of the days allotted. A grey figure is a balance not opened yet: it opens at the type&apos;s days
                  a year with the first approval or adjustment. Leave without pay has no balance. Pick a figure to adjust it.
                </p>
              </>
            )}
          </Panel>
        </div>

        <div id="balance-form" className="col-span-12 min-w-0 max-w-[720px] scroll-mt-[84px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Set or Adjust a Balance">
            {types.length === 0 ? (
              <p className="text-body-sm text-ink-3">No leave type tracks a balance yet.</p>
            ) : (
              <form action={setLeaveBalance} key={`${chosenStaff?.id ?? "s"}-${chosenType?.id ?? "t"}-${year}`}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <FieldGrid>
                  <Field label="Staff Member" required span={12}>
                    <Select name="staffId" required defaultValue={chosenStaff ? String(chosenStaff.id) : ""}>
                      <option value="" disabled>
                        Choose a staff member…
                      </option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.employeeNo}, {p.department})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Leave Type" required span={8}>
                    <Select name="leaveTypeId" required defaultValue={chosenType ? String(chosenType.id) : ""}>
                      <option value="" disabled>
                        Choose a type…
                      </option>
                      {types.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Year" required span={4}>
                    <Select name="year" required defaultValue={String(year)}>
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Change" required span={6}>
                    <Select name="mode" required defaultValue="adjust">
                      <option value="adjust">Add or take off days</option>
                      <option value="set">Set the days allotted</option>
                    </Select>
                  </Field>
                  <Field label="Days" required span={6} hint={`Whole or half days. To take days off, put a minus sign: -2. At most ${LEAVE_DAYS_MAX} allotted.`}>
                    <Input name="days" required inputMode="decimal" maxLength={6} autoComplete="off" />
                  </Field>
                  <Field label="Reason" required span={12} hint="e.g. Carried forward from last year, or a correction. Kept on the audit log.">
                    <Textarea name="reason" required maxLength={LEAVE_TEXT_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                {chosenStaff && chosenType && chosenCell && (
                  <p className="mt-[12px] text-caption text-ink-3">
                    {chosenStaff.name}, {chosenType.name} {year}: {fmtBalance(chosenCell.allotted)} allotted, {fmtBalance(chosenCell.used)} used,{" "}
                    {fmtBalance(chosenCell.allotted - chosenCell.used)} left
                    {chosenCell.opening ? " (not opened yet: the type's days a year)" : ""}. The days allotted never go below the days used.
                  </p>
                )}
                <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                  <SubmitButton>
                    <Save size={15} strokeWidth={2} aria-hidden />
                    Save Balance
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
