import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader, EmptyState, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { hkRequestList } from "@/lib/housekeeping-data";
import { createHkRequest } from "@/app/actions/housekeeping";
import { AdvanceHkRequestBtn } from "../_components/advance-request-btn";
import { HK_REQUEST_TYPES, HK_REQUEST_TYPE_LABEL } from "@/lib/ops-constants";

export const dynamic = "force-dynamic";

const REQUEST_STATUS_TONE: Record<string, "neutral" | "info" | "ok" | "warn"> = {
  open: "warn",
  assigned: "info",
  completed: "ok",
  rejected: "neutral",
};

export default async function HkRequestsPage() {
  await requirePageAccess();
  const rows = await hkRequestList();

  return (
    <>
      <PageHeader
        title="Cleaning Requests"
        subtitle="Ad-hoc cleaning requests raised by ward staff"
        breadcrumb={<Link href="/housekeeping">Housekeeping</Link>}
      />

      <Panel title="Raise a Cleaning Request" className="mb-[20px]">
        <form action={createHkRequest} className="flex flex-wrap gap-[16px] p-[16px]">
          <div className="min-w-[200px] flex-1">
            <Label htmlFor="locationName">Location</Label>
            <Input id="locationName" name="locationName" placeholder="e.g. Ward 3B Corridor" required />
          </div>
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="requestType">Request Type</Label>
            <Select id="requestType" name="requestType" required>
              <option value="">Select type…</option>
              {HK_REQUEST_TYPES.map((t) => (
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
          <div className="w-full">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" name="notes" rows={2} placeholder="Describe what needs attention…" />
          </div>
          <div className="flex w-full justify-end">
            <Button type="submit" variant="primary">
              <Plus size={14} strokeWidth={2} aria-hidden />
              Submit Request
            </Button>
          </div>
        </form>
      </Panel>

      <section aria-label="Cleaning requests list">
        {rows.length === 0 ? (
          <EmptyState title="No requests yet." message="Submit one above." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Location</TH>
                  <TH>Type</TH>
                  <TH>Priority</TH>
                  <TH>Status</TH>
                  <TH>Requested By</TH>
                  <TH>Raised</TH>
                  <TH></TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD>{row.locationName}</TD>
                    <TD>{HK_REQUEST_TYPE_LABEL[row.requestType] ?? row.requestType}</TD>
                    <TD>
                      <Badge tone={row.priority === "urgent" ? "critical" : row.priority === "high" ? "warn" : "neutral"}>
                        {row.priority}
                      </Badge>
                    </TD>
                    <TD>
                      <Badge tone={REQUEST_STATUS_TONE[row.status] ?? "neutral"}>
                        {row.status}
                      </Badge>
                    </TD>
                    <TD>{row.requestedByName ?? "—"}</TD>
                    <TD>{row.createdAt.toLocaleDateString("en-IN")}</TD>
                    <TD><AdvanceHkRequestBtn id={row.id} status={row.status} /></TD>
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
