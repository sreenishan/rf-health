import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader, EmptyState, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { hkTaskList } from "@/lib/housekeeping-data";
import { createHkTask } from "@/app/actions/housekeeping";
import { AdvanceTaskBtn } from "../_components/advance-task-btn";
import {
  HK_LOCATION_TYPES,
  HK_TASK_TYPES,
  HK_TASK_STATUS_TONE,
  HK_TASK_TYPE_LABEL,
  HK_LOCATION_TYPE_LABEL,
} from "@/lib/ops-constants";

export const dynamic = "force-dynamic";

export default async function HkTasksPage() {
  await requirePageAccess();
  const rows = await hkTaskList();

  return (
    <>
      <PageHeader
        title="Cleaning Tasks"
        subtitle="Schedule and track all housekeeping tasks"
        breadcrumb={<Link href="/housekeeping">Housekeeping</Link>}
      />

      <Panel title="Create Task" className="mb-[20px]">
        <form action={createHkTask} className="flex flex-wrap gap-[16px] p-[16px]">
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="locationType">Location Type</Label>
            <Select id="locationType" name="locationType" required>
              <option value="">Select type…</option>
              {HK_LOCATION_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="locationName">Location Name</Label>
            <Input id="locationName" name="locationName" placeholder="e.g. Ward 3B Room 12" required />
          </div>
          <div className="min-w-[160px] flex-1">
            <Label htmlFor="taskType">Task Type</Label>
            <Select id="taskType" name="taskType" required>
              <option value="">Select type…</option>
              {HK_TASK_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[120px] flex-none">
            <Label htmlFor="priority">Priority</Label>
            <Select id="priority" name="priority">
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
          </div>
          <div className="min-w-[180px] flex-none">
            <Label htmlFor="scheduledFor">Scheduled For</Label>
            <Input id="scheduledFor" name="scheduledFor" type="datetime-local" required />
          </div>
          <div className="w-full">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" name="notes" rows={2} placeholder="Additional details…" />
          </div>
          <div className="flex w-full justify-end">
            <Button type="submit" variant="primary">
              <Plus size={14} strokeWidth={2} aria-hidden />
              Create Task
            </Button>
          </div>
        </form>
      </Panel>

      <section aria-label="Tasks list">
        {rows.length === 0 ? (
          <EmptyState title="No tasks yet." message="Create one above." />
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
                  <TH>Checklist</TH>
                  <TH></TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD>
                      <div className="font-medium">{row.locationName}</div>
                      <div className="text-xs text-ink-3">{HK_LOCATION_TYPE_LABEL[row.locationType] ?? row.locationType}</div>
                    </TD>
                    <TD>{HK_TASK_TYPE_LABEL[row.taskType] ?? row.taskType}</TD>
                    <TD>
                      <Badge tone={row.priority === "urgent" ? "critical" : row.priority === "high" ? "warn" : "neutral"}>
                        {row.priority}
                      </Badge>
                    </TD>
                    <TD>
                      <Badge tone={HK_TASK_STATUS_TONE[row.status as keyof typeof HK_TASK_STATUS_TONE] ?? "neutral"}>
                        {row.status.replace(/_/g, " ")}
                      </Badge>
                    </TD>
                    <TD>{row.scheduledFor.toLocaleDateString("en-IN")}</TD>
                    <TD>{row.assignedToName ?? "—"}</TD>
                    <TD>
                      {row.checklistTotal > 0
                        ? `${row.checklistDone}/${row.checklistTotal}`
                        : "—"}
                    </TD>
                    <TD><AdvanceTaskBtn id={row.id} status={row.status} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </section>
    </>
  );
}
