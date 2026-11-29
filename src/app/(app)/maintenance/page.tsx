import Link from "next/link";
import { AlertTriangle, BellRing, CalendarClock, CalendarPlus, IndianRupee, Wrench } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { raisePlannedJob } from "@/app/actions/maintenance";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { duePlans, maintenanceReminders, maintenanceTotals, openQueue, recentlyClosed, type Reminder } from "@/lib/maintenance-data";
import { DUE_SOON_DAYS, DUE_STATUS_TONE, PLAN_KIND_LABEL, coverText, dueStatus, dueText, fmtCost } from "@/lib/maintenance";
import { MaintenanceTabs } from "./_components/maintenance-tabs";
import { TicketTable } from "./_components/ticket-table";

export const dynamic = "force-dynamic";

const CELL = "min-w-0 flex-1 basis-[150px] justify-between";

/**
 * Maintenance (owner decisions, 29 Nov 2026): the maintenance team's
 * dashboard. Its figures (open and urgent tickets, overdue plans, this
 * month's cost); every open ticket, urgent first; the plans due within 7 days
 * or overdue, each with Raise Job; the reminders (warranty and AMC ending or
 * ended, plans due); and the latest closed tickets. The administrator and
 * logins granted Maintenance (requirePageAccess opens it to exactly them).
 */
export default async function MaintenancePage() {
  await requirePageAccess();
  const today = isoDate(new Date());
  const [totals, queue, due, reminders, closed] = await Promise.all([
    maintenanceTotals(today),
    openQueue(),
    duePlans(today),
    maintenanceReminders(today),
    recentlyClosed(10),
  ]);
  const monthName = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" });

  return (
    <>
      <PageHeader
        title="Maintenance"
        subtitle="Breakdowns, preventive maintenance and calibration, with cost and reminders"
        actions={
          <Link href="/maintenance/plans/new" className={buttonVariants({ variant: "secondary" })}>
            <CalendarPlus size={15} strokeWidth={2} aria-hidden />
            Add Plan
          </Link>
        }
      />
      <MaintenanceTabs current="tickets" open={totals.open} />

      <section aria-label="Maintenance summary" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Open Tickets" icon={<Wrench strokeWidth={2} />} className={CELL}>
              <FigureValue value={totals.open} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Urgent" icon={<AlertTriangle strokeWidth={2} />} iconClassName={totals.urgent ? "text-critical" : undefined} className={CELL}>
              <FigureValue value={totals.urgent} tone={totals.urgent ? "critical" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Overdue Plans" icon={<CalendarClock strokeWidth={2} />} iconClassName={totals.overduePlans ? "text-warn" : undefined} className={CELL}>
              <FigureValue value={totals.overduePlans} tone={totals.overduePlans ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label={`Cost in ${monthName}`} icon={<IndianRupee strokeWidth={2} />} className={CELL}>
              <FigureValue value={fmtCost(totals.monthCost)} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title={`Open Tickets (${queue.length})`} bodyClassName={queue.length ? "p-0" : undefined}>
            {queue.length === 0 ? (
              <EmptyState variant="compact" icon={<Wrench strokeWidth={1.75} />} title="No open tickets" message="Faults staff report, and jobs raised from plans, are listed here." />
            ) : (
              <TicketTable rows={queue} label="Open tickets" />
            )}
          </Panel>

          <Panel title="Recently Closed" className="mt-stack" bodyClassName={closed.length ? "p-0" : undefined}>
            {closed.length === 0 ? (
              <p className="text-body-sm text-ink-3">No ticket has been resolved or cancelled yet.</p>
            ) : (
              <TicketTable rows={closed} label="Recently closed tickets" />
            )}
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title={`Due and Overdue Plans (${due.length})`} bodyClassName={due.length ? "p-0" : undefined}>
            {due.length === 0 ? (
              <p className="text-body-sm text-ink-3">No plan is due within {DUE_SOON_DAYS} days.</p>
            ) : (
              <ul className="divide-y divide-line" aria-label="Due and overdue plans">
                {due.map((p) => {
                  const s = dueStatus(p.nextDue, today) ?? "ok";
                  return (
                    <li key={p.id} data-plan={p.id} className="px-gutter py-[12px]">
                      <div className="flex flex-wrap items-start justify-between gap-[8px]">
                        <div className="min-w-0">
                          <p className="break-words font-medium text-ink">{p.assetName}</p>
                          <p className="text-caption text-ink-3">
                            {p.assetTag} · {p.department} · {PLAN_KIND_LABEL[p.kind]}
                          </p>
                        </div>
                        <Badge tone={DUE_STATUS_TONE[s]} dot>
                          {dueText(p.nextDue, today)}
                        </Badge>
                      </div>
                      {p.openJobId ? (
                        <p className="mt-[8px] text-body-sm text-ink-2">
                          Job raised:{" "}
                          <Link href={`/maintenance/tickets/${p.openJobId}`} className="font-medium text-accent hover:underline">
                            ticket #{p.openJobId}
                          </Link>
                        </p>
                      ) : (
                        <form action={raisePlannedJob} className="mt-[8px] flex justify-end">
                          <NoImplicitSubmit />
                          <SubmissionToken />
                          <input type="hidden" name="planId" value={p.id} />
                          <SubmitButton variant="secondary" size="sm" aria-label={`Raise job for ${p.assetTag} ${PLAN_KIND_LABEL[p.kind]}`}>
                            Raise Job
                          </SubmitButton>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel
            title={
              <h2 className="flex items-center gap-[8px] text-card-title font-semibold text-ink">
                <BellRing size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
                Reminders ({reminders.length})
              </h2>
            }
            bodyClassName={reminders.length ? "p-0" : undefined}
          >
            {reminders.length === 0 ? (
              <p className="text-body-sm text-ink-3">Nothing to remind you of: no warranty or AMC ends within 30 days and no plan is due.</p>
            ) : (
              <ul className="divide-y divide-line" aria-label="Reminders">
                {reminders.map((r) => (
                  <ReminderItem key={r.key} r={r} today={today} />
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

/** One reminder: a warranty or AMC ending or ended, or a plan due, with its equipment. */
function ReminderItem({ r, today }: { r: Reminder; today: string }) {
  const plan = r.kind === "preventive" || r.kind === "calibration";
  const text = plan ? `${PLAN_KIND_LABEL[r.kind as "preventive" | "calibration"]}: ${dueText(r.date, today).toLowerCase()}` : coverText(r.kind as "warranty" | "amc", r.date, today);
  const tone = plan ? DUE_STATUS_TONE[dueStatus(r.date, today) ?? "ok"] : r.cover === "ended" ? "critical" : "warn";
  return (
    <li className="px-gutter py-[10px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <span className="min-w-0 break-words text-body-sm text-ink">
          {r.assetName} <span className="text-caption text-ink-3">({r.assetTag})</span>
        </span>
        <Badge tone={tone}>{text}</Badge>
      </div>
      <p className="text-caption text-ink-3">
        {r.department} · {fmtIsoDate(r.date)}
      </p>
    </li>
  );
}
