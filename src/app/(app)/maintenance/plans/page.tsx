import Link from "next/link";
import { CalendarClock, CalendarPlus } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { raisePlannedJob } from "@/app/actions/maintenance";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { planList } from "@/lib/maintenance-data";
import { DUE_STATUS_TONE, PLAN_KIND_LABEL, dueStatus, dueText } from "@/lib/maintenance";
import { MaintenanceTabs } from "../_components/maintenance-tabs";

export const dynamic = "force-dynamic";

const S = STACK_652;
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Maintenance plans (owner decisions, 29 Nov 2026): every preventive
 * maintenance and calibration plan by next due date, the active ones by
 * default. A plan due within 7 days or overdue offers Raise Job; one with an
 * open job links to it. The administrator and logins granted Maintenance.
 */
export default async function PlansPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  await requirePageAccess();
  const sp = await searchParams;
  const show = sp.show === "all" || sp.show === "inactive" ? sp.show : "active";
  const today = isoDate(new Date());
  const rows = await planList({ active: show === "all" ? "all" : show === "active" });

  return (
    <>
      <PageHeader
        title="Maintenance"
        subtitle="Preventive maintenance and calibration plans"
        actions={
          <Link href="/maintenance/plans/new" className={buttonVariants({ variant: "primary" })}>
            <CalendarPlus size={15} strokeWidth={2} aria-hidden />
            Add Plan
          </Link>
        }
      />
      <MaintenanceTabs current="plans" />

      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="plans-show">Show</Label>
            <Select id="plans-show" name="show" defaultValue={show}>
              <option value="active">Active plans</option>
              <option value="inactive">Deactivated plans</option>
              <option value="all">All plans</option>
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          <span className="ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3">
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "plan" : "plans"}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<CalendarClock strokeWidth={1.75} />}
            title={show === "active" ? "No active plans" : "No plans to show"}
            message="Add a preventive maintenance or calibration plan with Add Plan."
          />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Maintenance plans" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <TR role="row">
                  <TH role="columnheader">Equipment</TH>
                  <TH role="columnheader">Plan</TH>
                  <TH role="columnheader">Next Due</TH>
                  <TH role="columnheader">Job</TH>
                  <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                </TR>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((p) => {
                  const s = p.active ? dueStatus(p.nextDue, today) : null;
                  return (
                    <TR key={p.id} role="row" data-plan={p.id} className={S.row}>
                      <td role="cell" className={stackCell(S, { full: true })}>
                        <span className="block break-words font-medium text-ink">{p.assetName}</span>
                        <span className="block text-caption text-ink-3">
                          {p.assetTag} · {p.department}
                        </span>
                      </td>
                      <td role="cell" data-label="Plan" className={stackCell(S, { label: true }, "text-ink-2")}>
                        {PLAN_KIND_LABEL[p.kind]}
                        <span className="block text-caption text-ink-3">
                          Every {p.intervalDays} days{p.vendor ? ` · ${p.vendor}` : ""}
                        </span>
                      </td>
                      <td role="cell" data-label="Next Due" className={stackCell(S, { label: true })}>
                        {p.active ? (
                          <>
                            <Badge tone={DUE_STATUS_TONE[s ?? "ok"]} dot>
                              {dueText(p.nextDue, today)}
                            </Badge>
                            <span className="mt-[4px] block text-caption text-ink-3">{fmtIsoDate(p.nextDue)}</span>
                          </>
                        ) : (
                          <Badge tone="neutral">Deactivated</Badge>
                        )}
                      </td>
                      <td role="cell" data-label="Job" className={stackCell(S, { label: true })}>
                        {p.openJobId ? (
                          <Link href={`/maintenance/tickets/${p.openJobId}`} className="font-medium text-accent hover:underline">
                            Ticket #{p.openJobId}
                          </Link>
                        ) : p.active && s !== "ok" && p.assetStatus !== "disposed" ? (
                          <form action={raisePlannedJob}>
                            <NoImplicitSubmit />
                            <SubmissionToken />
                            <input type="hidden" name="planId" value={p.id} />
                            <input type="hidden" name="back" value="plans" />
                            <SubmitButton variant="secondary" size="sm" aria-label={`Raise job for ${p.assetTag} ${PLAN_KIND_LABEL[p.kind]}`}>
                              Raise Job
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className="text-ink-3">None open</span>
                        )}
                      </td>
                      <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                        <Link href={`/maintenance/plans/${p.id}`} aria-label={`Open the plan for ${p.assetTag}`} className={ROW_ACTION}>
                          {p.active ? "Edit" : "Open"}
                        </Link>
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
