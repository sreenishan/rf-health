import Link from "next/link";
import { Sparkles, ClipboardCheck, MessageSquare } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { hkTaskList, hkSummary } from "@/lib/housekeeping-data";
import { HK_TASK_STATUS_TONE, HK_TASK_TYPE_LABEL } from "@/lib/ops-constants";

export const dynamic = "force-dynamic";

const CELL = "min-w-0 flex-1 basis-[140px]";

export default async function HousekeepingPage() {
  await requirePageAccess();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const [summary, tasks] = await Promise.all([hkSummary(todayStart, todayEnd), hkTaskList()]);
  const recent = tasks.slice(0, 10);

  return (
    <>
      <PageHeader
        title="Housekeeping"
        subtitle="Cleaning tasks and requests across all locations"
        actions={
          <Link href="/housekeeping/tasks" className={buttonVariants({ variant: "primary" })}>
            <ClipboardCheck size={15} strokeWidth={2} aria-hidden />
            New Task
          </Link>
        }
      />

      <section aria-label="Housekeeping summary" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Today's Tasks" icon={<Sparkles strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.todayTasks} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Pending" className={CELL}>
              <FigureValue value={summary.pendingTasks} tone={summary.pendingTasks ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Completed" className={CELL}>
              <FigureValue value={summary.completedTasks} tone="ok" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Requests" icon={<MessageSquare strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.openRequests} tone={summary.openRequests ? "info" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Low Stock" className={CELL}>
              <FigureValue value={summary.lowStockItems} tone={summary.lowStockItems ? "critical" : "default"} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <div className="mb-[16px] flex flex-wrap gap-[8px]">
        <Link href="/housekeeping/tasks" className={buttonVariants({ variant: "secondary" })}>
          <ClipboardCheck size={14} strokeWidth={2} aria-hidden />
          All Tasks
        </Link>
        <Link href="/housekeeping/requests" className={buttonVariants({ variant: "secondary" })}>
          <MessageSquare size={14} strokeWidth={2} aria-hidden />
          Cleaning Requests
        </Link>
      </div>

      <section aria-label="Recent tasks">
        <h2 className="mb-[12px] text-label font-semibold text-ink-3 uppercase tracking-wide">Recent Tasks</h2>
        {recent.length === 0 ? (
          <EmptyState variant="compact" title="No tasks scheduled." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Location</TH>
                  <TH>Type</TH>
                  <TH>Priority</TH>
                  <TH>Status</TH>
                  <TH>Scheduled</TH>
                  <TH>Assigned To</TH>
                </TR>
              </THead>
              <TBody>
                {recent.map((row) => (
                  <TR key={row.id}>
                    <TD>{row.locationName}</TD>
                    <TD>{HK_TASK_TYPE_LABEL[row.taskType] ?? row.taskType}</TD>
                    <TD>
                      <Badge tone={row.priority === "urgent" ? "critical" : row.priority === "high" ? "warn" : "neutral"}>
                        {row.priority}
                      </Badge>
                    </TD>
                    <TD>
                      <Badge tone={HK_TASK_STATUS_TONE[row.status as keyof typeof HK_TASK_STATUS_TONE] ?? "neutral"}>
                        {row.status}
                      </Badge>
                    </TD>
                    <TD>{row.scheduledFor.toLocaleDateString("en-IN")}</TD>
                    <TD>{row.assignedToName ?? "—"}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
        {tasks.length > 10 && (
          <div className="mt-[12px] text-label text-ink-3">
            Showing 10 of {tasks.length}.{" "}
            <Link href="/housekeeping/tasks" className="text-accent hover:underline">
              View all
            </Link>
          </div>
        )}
      </section>
    </>
  );
}
