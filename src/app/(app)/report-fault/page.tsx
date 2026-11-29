import Link from "next/link";
import { IdCard, Send, TriangleAlert, Wrench } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { reportFault } from "@/app/actions/maintenance";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { staffOfLogin } from "@/lib/leave-data";
import { departmentAssets, departmentOpenTickets, myReports } from "@/lib/maintenance-data";
import { ASSET_CONDITION_LABEL } from "@/lib/assets";
import { MAINTENANCE_PRIORITIES, PRIORITY_LABEL, PROBLEM_MAX } from "@/lib/maintenance";
import { TicketTable } from "../maintenance/_components/ticket-table";

export const dynamic = "force-dynamic";

/**
 * Report a Fault (owner decisions, 29 Nov 2026): any staff member reports a
 * breakdown of their own department's equipment. Open to every role (a
 * self-service screen, @/lib/access SELF_SERVICE_NAV); what it shows comes
 * from the login's own staff record: the form (one of the department's
 * equipment still held, what is wrong, how urgent), the faults this login
 * reported, and the department's open tickets with their status. Equipment
 * with a breakdown already open is marked, and reporting it again is
 * refused with the open ticket's number. A login with no staff record is
 * told so, and how to get one linked.
 */
export default async function ReportFaultPage() {
  const me = await requirePageAccess();
  const mine = await staffOfLogin(me.id);
  const team = await hasModule(me, "maintenance");

  if (!mine) {
    return (
      <>
        <PageHeader title="Report a Fault" subtitle="Tell the maintenance team about broken equipment in your department" />
        <Panel>
          <EmptyState
            icon={<IdCard strokeWidth={1.75} />}
            title="No staff record is linked to your login"
            message={
              me.role === "admin"
                ? "A fault is reported for the equipment of your own department, which comes from your staff record. Link your login to your record on Staff to report one. Every ticket is on Maintenance."
                : "A fault is reported for the equipment of your own department, which comes from your staff record. Ask the administrator to link your login to your staff record on Staff."
            }
            action={
              me.role === "admin" ? (
                <Link href="/maintenance" className={buttonVariants({ variant: "secondary" })}>
                  Open Maintenance
                </Link>
              ) : undefined
            }
          />
        </Panel>
      </>
    );
  }

  const [assets, reports, deptOpen] = await Promise.all([departmentAssets(mine.departmentId), myReports(me.id), departmentOpenTickets(mine.departmentId)]);
  const active = mine.status === "active";

  return (
    <>
      <PageHeader
        title="Report a Fault"
        subtitle={`${mine.name} · ${mine.department}`}
        actions={
          team ? (
            <Link href="/maintenance" className={buttonVariants({ variant: "secondary" })}>
              <Wrench size={15} strokeWidth={2} aria-hidden />
              Open Maintenance
            </Link>
          ) : undefined
        }
      />

      {!active && (
        <Notice tone="info" title="Your staff record is marked as left" className="mb-[20px]">
          Your reports are kept. No new fault is reported.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:order-2 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {active && (
            <Panel title="Report a Fault">
              {assets.length === 0 ? (
                <p className="text-body-sm text-ink-3">No equipment of {mine.department} is on record. Equipment is kept on Assets.</p>
              ) : (
                <form action={reportFault}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <FieldGrid>
                    <Field label="Equipment" required span={12} hint={`${mine.department}'s equipment. Marked ones already have a fault reported.`}>
                      <Select name="assetId" required defaultValue="">
                        <option value="" disabled>
                          Choose the equipment…
                        </option>
                        {assets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.assetTag} {a.name}
                            {a.location ? `, ${a.location}` : ""}
                            {a.openBreakdownId ? ` (fault reported, ticket #${a.openBreakdownId})` : a.condition !== "good" ? ` (${ASSET_CONDITION_LABEL[a.condition]})` : ""}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="What Is Wrong" required span={12} hint="e.g. The alarm sounds with the line clear; the screen stays blank.">
                      <Textarea name="problem" required minLength={3} maxLength={PROBLEM_MAX} rows={3} />
                    </Field>
                    <Field label="Priority" required span={12} hint="Urgent: patient care is affected now.">
                      <Select name="priority" required defaultValue="normal">
                        {MAINTENANCE_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {PRIORITY_LABEL[p]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </FieldGrid>
                  <p className="mt-[12px] text-caption text-ink-3">The equipment is marked Needs repair, and the maintenance team takes it from here.</p>
                  <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                    <SubmitButton>
                      <Send size={15} strokeWidth={2} aria-hidden />
                      Report Fault
                    </SubmitButton>
                  </div>
                </form>
              )}
            </Panel>
          )}
        </div>

        <div className="col-span-12 flex min-w-0 flex-col gap-stack 2xl:order-1 2xl:col-span-8">
          <Panel title={`My Reports (${reports.length})`} bodyClassName={reports.length ? "p-0" : undefined}>
            {reports.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<TriangleAlert strokeWidth={1.75} />}
                title="No fault reported yet"
                message="Each fault you report is listed here with where the maintenance team has got to."
              />
            ) : (
              <TicketTable rows={reports} label="My reports" linked={team} />
            )}
          </Panel>

          <Panel title={`Open in ${mine.department} (${deptOpen.length})`} bodyClassName={deptOpen.length ? "p-0" : undefined}>
            {deptOpen.length === 0 ? (
              <p className="text-body-sm text-ink-3">Nothing is waiting on the maintenance team for {mine.department}.</p>
            ) : (
              <TicketTable rows={deptOpen} label={`Open tickets in ${mine.department}`} linked={team} />
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
