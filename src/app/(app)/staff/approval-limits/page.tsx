import Link from "next/link";
import { BadgeIndianRupee, GitBranch, Save } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { setApprovalLimit } from "@/app/actions/requests";
import { requirePageAccess } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { limitChoices, limitSheet } from "@/lib/request-data";
import { AMOUNT_MAX, REQUEST_TEXT_MAX, fmtAmount } from "@/lib/requests";

export const dynamic = "force-dynamic";

const S = STACK_652;
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Approval Limits (hospital feedback step 5e, owner approval 18 Nov 2026):
 * the most, in whole rupees, each manager may finally approve. A request
 * goes up the raiser's reporting line; the first manager whose limit covers
 * its amount closes it, otherwise it reaches the administrator. Lists every
 * active staff member who manages someone or holds a limit, with how many
 * report to them and whether they have a login (one without is skipped,
 * whatever the limit). Beside it, the form to set, change or remove a limit
 * (setApprovalLimit; audited with the old and new limit). The
 * administrator's only (under Staff, which is in no other role's menu).
 */
export default async function ApprovalLimitsPage({ searchParams }: { searchParams: Promise<{ staff?: string }> }) {
  await requirePageAccess();
  const sp = await searchParams;
  const [rows, people] = await Promise.all([limitSheet(), limitChoices()]);
  const chosen = people.find((p) => String(p.id) === sp.staff);
  const withLimit = rows.filter((r) => r.approvalLimit !== null).length;

  return (
    <>
      <PageHeader
        title="Approval Limits"
        subtitle="The most each manager may finally approve; above it, a request passes up the reporting line"
        actions={
          <>
            <Link href="/staff/reporting" className={buttonVariants({ variant: "secondary" })}>
              <GitBranch size={14} strokeWidth={2} aria-hidden />
              Reporting Lines
            </Link>
            <BackLink href="/staff">Back to Staff</BackLink>
          </>
        }
      />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel
            title={`Managers and Limits (${rows.length})`}
            note={`${withLimit} with a limit`}
            bodyClassName={rows.length ? "p-0" : undefined}
          >
            {rows.length === 0 ? (
              <EmptyState
                icon={<BadgeIndianRupee strokeWidth={1.75} />}
                title="Nobody manages anyone yet"
                message="Set who reports to whom on Staff. Managers are listed here to give each an approval limit."
              />
            ) : (
              <div className="@container">
                <Table role="table" aria-label="Approval limits" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Staff</TH>
                      <TH role="columnheader">Reports</TH>
                      <TH role="columnheader">Approval Limit</TH>
                      <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.staffId} role="row" className={cn(S.row, chosen?.id === r.staffId && "bg-accent-soft/60")}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="block font-medium text-ink">{r.name}</span>
                          <span className="block text-caption text-ink-3">
                            {r.designation} · {r.department}
                          </span>
                          {r.loginName === null ? (
                            <Badge tone="warn" className="mt-[4px]">
                              No login: skipped
                            </Badge>
                          ) : r.loginActive === false ? (
                            <Badge tone="warn" className="mt-[4px]">
                              Login disabled: skipped
                            </Badge>
                          ) : null}
                        </td>
                        <td role="cell" data-label="Reports" className={stackCell(S, { label: true }, "text-ink-2 tnum")}>
                          {r.reports}
                        </td>
                        <td role="cell" data-label="Approval Limit" className={stackCell(S, { label: true })}>
                          {r.approvalLimit === null ? (
                            <span className="text-ink-3">None: passes requests up</span>
                          ) : (
                            <span className="font-semibold text-ink tnum">Up to {fmtAmount(r.approvalLimit)}</span>
                          )}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                          <Link
                            href={`/staff/approval-limits?staff=${r.staffId}#limit-form`}
                            aria-label={`Change ${r.name}'s approval limit`}
                            className={ROW_ACTION}
                          >
                            Change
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

        <div id="limit-form" className="col-span-12 min-w-0 max-w-[720px] scroll-mt-[84px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Set an Approval Limit">
            <form action={setApprovalLimit} key={chosen?.id ?? "none"}>
              <NoImplicitSubmit />
              <SubmissionToken />
              <FieldGrid>
                <Field label="Staff Member" required span={12}>
                  <Select name="staffId" required defaultValue={chosen ? String(chosen.id) : ""}>
                    <option value="" disabled>
                      Choose a staff member…
                    </option>
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.designation}, {p.department})
                        {p.approvalLimit !== null ? ` · ${fmtAmount(p.approvalLimit)}` : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Limit (₹)" span={12} hint={`Whole rupees, up to ${fmtAmount(AMOUNT_MAX)}. Leave empty to remove the limit: their approval then always passes a request up.`}>
                  <Input
                    name="limit"
                    inputMode="numeric"
                    pattern="[0-9,₹ ]*"
                    autoComplete="off"
                    defaultValue={chosen?.approvalLimit !== null && chosen?.approvalLimit !== undefined ? String(chosen.approvalLimit) : ""}
                  />
                </Field>
                <Field label="Note" span={12} hint="Optional. Kept on the audit log with the old and new limit.">
                  <Textarea name="note" maxLength={REQUEST_TEXT_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <p className="mt-[12px] text-caption text-ink-3">
                A manager&apos;s approval is final when their limit covers the request&apos;s amount. A request with no amount (an asset transfer, or
                Other without one) is final only with the administrator. A new limit applies from the next approval.
              </p>
              <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                <SubmitButton>
                  <Save size={15} strokeWidth={2} aria-hidden />
                  Save Limit
                </SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
