import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader, EmptyState, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { laundryBatchList } from "@/lib/laundry-data";
import { createLaundryBatch } from "@/app/actions/laundry";
import { AdvanceBatchBtn } from "../_components/advance-batch-btn";

export const dynamic = "force-dynamic";

const BATCH_STATUS_TONE: Record<string, "neutral" | "info" | "warn" | "ok" | "done"> = {
  open: "neutral",
  washing: "info",
  drying: "info",
  folding: "warn",
  quality_check: "warn",
  stored: "done",
};

export default async function LaundryBatchesPage() {
  await requirePageAccess();
  const rows = await laundryBatchList();

  return (
    <>
      <PageHeader
        title="Wash Batches"
        subtitle="Laundry batches through the washing cycle"
        breadcrumb={<Link href="/laundry">Laundry Management</Link>}
      />

      <Panel title="Create Batch" className="mb-[20px]">
        <form action={createLaundryBatch} className="flex flex-wrap gap-[16px] p-[16px]">
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="machineNo">Machine No. (optional)</Label>
            <Input id="machineNo" name="machineNo" placeholder="e.g. M-01" />
          </div>
          <div className="w-full">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" name="notes" rows={2} placeholder="Batch notes…" />
          </div>
          <div className="flex w-full justify-end">
            <Button type="submit" variant="primary">
              <Plus size={14} strokeWidth={2} aria-hidden />
              Create Batch
            </Button>
          </div>
        </form>
      </Panel>

      <section aria-label="Wash batches list">
        {rows.length === 0 ? (
          <EmptyState title="No batches yet." message="Create one above." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Batch No.</TH>
                  <TH>Status</TH>
                  <TH>Machine</TH>
                  <TH>Assigned To</TH>
                  <TH>Items</TH>
                  <TH>Started</TH>
                  <TH>Completed</TH>
                  <TH></TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD className="font-mono text-sm">{row.batchNo}</TD>
                    <TD>
                      <Badge tone={BATCH_STATUS_TONE[row.status] ?? "neutral"}>{row.status}</Badge>
                    </TD>
                    <TD>{row.machineNo ?? "—"}</TD>
                    <TD>{row.assignedToName ?? "—"}</TD>
                    <TD>{row.itemCount}</TD>
                    <TD>{row.startedAt ? row.startedAt.toLocaleString("en-IN") : "—"}</TD>
                    <TD>{row.completedAt ? row.completedAt.toLocaleString("en-IN") : "—"}</TD>
                    <TD><AdvanceBatchBtn id={row.id} status={row.status} /></TD>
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
