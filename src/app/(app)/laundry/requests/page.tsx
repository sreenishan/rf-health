import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader, EmptyState, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { laundryRequestList } from "@/lib/laundry-data";
import { createLaundryRequest } from "@/app/actions/laundry";
import { LINEN_ITEM_TYPES, LAUNDRY_STATUS_TONE } from "@/lib/ops-constants";
import { AdvanceRequestBtn } from "../_components/advance-request-btn";

export const dynamic = "force-dynamic";

export default async function LaundryRequestsPage() {
  await requirePageAccess();
  const rows = await laundryRequestList();

  return (
    <>
      <PageHeader
        title="Linen Requests"
        subtitle="Collection requests from wards and departments"
        breadcrumb={<Link href="/laundry">Laundry Management</Link>}
      />

      <Panel title="New Linen Request" className="mb-[20px]">
        <form action={createLaundryRequest} className="flex flex-wrap gap-[16px] p-[16px]">
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="department">Department / Ward</Label>
            <Input id="department" name="department" placeholder="e.g. Ward 3B" required />
          </div>
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="itemType">Item Type</Label>
            <Select id="itemType" name="itemType" required>
              <option value="">Select item…</option>
              {LINEN_ITEM_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[100px] flex-none">
            <Label htmlFor="qtyRequested">Quantity</Label>
            <Input id="qtyRequested" name="qtyRequested" type="number" min="1" defaultValue="1" required />
          </div>
          <div className="min-w-[120px] flex-none">
            <Label htmlFor="priority">Priority</Label>
            <Select id="priority" name="priority">
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </Select>
          </div>
          <div className="w-full">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" name="notes" rows={2} placeholder="Any additional details…" />
          </div>
          <div className="flex w-full justify-end">
            <Button type="submit" variant="primary">
              <Plus size={14} strokeWidth={2} aria-hidden />
              Submit Request
            </Button>
          </div>
        </form>
      </Panel>

      <section aria-label="Linen requests list">
        {rows.length === 0 ? (
          <EmptyState title="No requests yet." message="Submit one above." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Department</TH>
                  <TH>Item</TH>
                  <TH>Qty</TH>
                  <TH>Priority</TH>
                  <TH>Status</TH>
                  <TH>Requested By</TH>
                  <TH>Date</TH>
                  <TH></TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD>{row.department}</TD>
                    <TD>{row.itemType}</TD>
                    <TD>{row.qtyRequested}</TD>
                    <TD>
                      <Badge tone={row.priority === "urgent" ? "critical" : row.priority === "high" ? "warn" : "neutral"}>
                        {row.priority}
                      </Badge>
                    </TD>
                    <TD>
                      <Badge tone={LAUNDRY_STATUS_TONE[row.status as keyof typeof LAUNDRY_STATUS_TONE] ?? "neutral"}>
                        {row.status}
                      </Badge>
                    </TD>
                    <TD>{row.createdByName ?? "—"}</TD>
                    <TD>{row.createdAt.toLocaleDateString("en-IN")}</TD>
                    <TD><AdvanceRequestBtn id={row.id} status={row.status} /></TD>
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
