import Link from "next/link";
import { WashingMachine, Package, RefreshCw, ClipboardList } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { laundryRequestList, laundrySummary } from "@/lib/laundry-data";
import { LAUNDRY_STATUS_TONE } from "@/lib/ops-constants";

export const dynamic = "force-dynamic";

const CELL = "min-w-0 flex-1 basis-[140px]";

export default async function LaundryPage() {
  await requirePageAccess();
  const [summary, rows] = await Promise.all([laundrySummary(), laundryRequestList()]);
  const recent = rows.slice(0, 10);

  return (
    <>
      <PageHeader
        title="Laundry Management"
        subtitle="Linen collection, processing and distribution"
        actions={
          <Link href="/laundry/requests" className={buttonVariants({ variant: "primary" })}>
            <ClipboardList size={15} strokeWidth={2} aria-hidden />
            New Request
          </Link>
        }
      />

      <section aria-label="Laundry summary" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Total Requests" icon={<WashingMachine strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.totalRequests} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Pending Collection" className={CELL}>
              <FigureValue value={summary.pendingCollection} tone={summary.pendingCollection ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="In Processing" className={CELL}>
              <FigureValue value={summary.inProcessing} tone={summary.inProcessing ? "info" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Distributed" className={CELL}>
              <FigureValue value={summary.distributed} tone="ok" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Batches" icon={<RefreshCw strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.openBatches} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <div className="mb-[16px] flex flex-wrap gap-[8px]">
        <Link href="/laundry/requests" className={buttonVariants({ variant: "secondary" })}>
          <ClipboardList size={14} strokeWidth={2} aria-hidden />
          All Requests
        </Link>
        <Link href="/laundry/batches" className={buttonVariants({ variant: "secondary" })}>
          <RefreshCw size={14} strokeWidth={2} aria-hidden />
          Wash Batches
        </Link>
        <Link href="/laundry/inventory" className={buttonVariants({ variant: "secondary" })}>
          <Package size={14} strokeWidth={2} aria-hidden />
          Linen Inventory
        </Link>
      </div>

      <section aria-label="Recent requests">
        <h2 className="mb-[12px] text-label font-semibold text-ink-3 uppercase tracking-wide">Recent Requests</h2>
        {recent.length === 0 ? (
          <EmptyState variant="compact" title="No requests yet." />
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
                </TR>
              </THead>
              <TBody>
                {recent.map((row) => (
                  <TR key={row.id}>
                    <TD>{row.department}</TD>
                    <TD>{row.itemType}</TD>
                    <TD>{row.qtyRequested}</TD>
                    <TD>{row.priority}</TD>
                    <TD>
                      <Badge tone={LAUNDRY_STATUS_TONE[row.status as keyof typeof LAUNDRY_STATUS_TONE] ?? "neutral"}>
                        {row.status}
                      </Badge>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
        {rows.length > 10 && (
          <div className="mt-[12px] text-label text-ink-3">
            Showing 10 of {rows.length}.{" "}
            <Link href="/laundry/requests" className="text-accent hover:underline">
              View all
            </Link>
          </div>
        )}
      </section>
    </>
  );
}
