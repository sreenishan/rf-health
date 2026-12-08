import Link from "next/link";
import { PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { requirePageAccess } from "@/lib/auth";
import { laundrySummary } from "@/lib/laundry-data";
import { hkSummary } from "@/lib/housekeeping-data";

export const dynamic = "force-dynamic";

const CELL = "min-w-0 flex-1 basis-[140px]";

export default async function OperationsReportsPage() {
  await requirePageAccess();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const [laundry, hk] = await Promise.all([laundrySummary(), hkSummary(todayStart, todayEnd)]);

  return (
    <>
      <PageHeader
        title="Operations Reports"
        subtitle="Laundry and housekeeping performance summary"
        breadcrumb={<Link href="/operations">Hospital Operations</Link>}
      />

      <section aria-label="Laundry report" className="mb-[24px]">
        <h2 className="mb-[12px] text-label font-semibold text-ink-3 uppercase tracking-wide">Laundry</h2>
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Total Requests" className={CELL}>
              <FigureValue value={laundry.totalRequests} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Pending Collection" className={CELL}>
              <FigureValue value={laundry.pendingCollection} tone={laundry.pendingCollection ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="In Processing" className={CELL}>
              <FigureValue value={laundry.inProcessing} tone={laundry.inProcessing ? "info" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Distributed" className={CELL}>
              <FigureValue value={laundry.distributed} tone="ok" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Batches" className={CELL}>
              <FigureValue value={laundry.openBatches} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <section aria-label="Housekeeping report">
        <h2 className="mb-[12px] text-label font-semibold text-ink-3 uppercase tracking-wide">Housekeeping (Today)</h2>
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Today's Tasks" className={CELL}>
              <FigureValue value={hk.todayTasks} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Pending" className={CELL}>
              <FigureValue value={hk.pendingTasks} tone={hk.pendingTasks ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Completed" className={CELL}>
              <FigureValue value={hk.completedTasks} tone="ok" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Requests" className={CELL}>
              <FigureValue value={hk.openRequests} tone={hk.openRequests ? "info" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Low Stock Items" className={CELL}>
              <FigureValue value={hk.lowStockItems} tone={hk.lowStockItems ? "critical" : "default"} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>
    </>
  );
}
