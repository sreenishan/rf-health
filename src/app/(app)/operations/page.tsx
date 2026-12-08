import Link from "next/link";
import { WashingMachine, Brush, Package, MessageSquare } from "lucide-react";
import { PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { laundrySummary } from "@/lib/laundry-data";
import { hkSummary } from "@/lib/housekeeping-data";

export const dynamic = "force-dynamic";

const CELL = "min-w-0 flex-1 basis-[160px]";

export default async function OperationsPage() {
  await requirePageAccess();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const [laundry, hk] = await Promise.all([laundrySummary(), hkSummary(todayStart, todayEnd)]);

  return (
    <>
      <PageHeader
        title="Hospital Operations"
        subtitle="Laundry and housekeeping at a glance"
        actions={
          <div className="flex gap-[8px]">
            <Link href="/laundry" className={buttonVariants({ variant: "secondary" })}>
              <WashingMachine size={15} strokeWidth={2} aria-hidden />
              Laundry
            </Link>
            <Link href="/housekeeping" className={buttonVariants({ variant: "secondary" })}>
              Housekeeping
            </Link>
          </div>
        }
      />

      <section aria-label="Laundry summary" className="mb-[20px]">
        <h2 className="mb-[10px] text-label font-semibold text-ink-3 uppercase tracking-wide">Laundry</h2>
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Total Requests" icon={<WashingMachine strokeWidth={2} />} className={CELL}>
              <FigureValue value={laundry.totalRequests} className="mt-[6px]" />
            </StatCell>
            <StatCell
              label="Pending Collection"
              icon={<Package strokeWidth={2} />}
              iconClassName={laundry.pendingCollection ? "text-warn" : undefined}
              className={CELL}
            >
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

      <section aria-label="Housekeeping summary" className="mb-[20px]">
        <h2 className="mb-[10px] text-label font-semibold text-ink-3 uppercase tracking-wide">Housekeeping</h2>
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Today's Tasks" className={CELL}>
              <FigureValue value={hk.todayTasks} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Pending Tasks" iconClassName={hk.pendingTasks ? "text-warn" : undefined} className={CELL}>
              <FigureValue value={hk.pendingTasks} tone={hk.pendingTasks ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Completed" className={CELL}>
              <FigureValue value={hk.completedTasks} tone="ok" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Requests" icon={<MessageSquare strokeWidth={2} />} iconClassName={hk.openRequests ? "text-info" : undefined} className={CELL}>
              <FigureValue value={hk.openRequests} tone={hk.openRequests ? "info" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Low Stock Items" iconClassName={hk.lowStockItems ? "text-critical" : undefined} className={CELL}>
              <FigureValue value={hk.lowStockItems} tone={hk.lowStockItems ? "critical" : "default"} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <div className="flex gap-[12px] flex-wrap">
        <Link href="/laundry/requests" className={buttonVariants({ variant: "secondary" })}>
          Linen Requests
        </Link>
        <Link href="/laundry/inventory" className={buttonVariants({ variant: "secondary" })}>
          <Package size={15} strokeWidth={2} aria-hidden />
          Linen Inventory
        </Link>
        <Link href="/housekeeping/tasks" className={buttonVariants({ variant: "secondary" })}>
          Cleaning Tasks
        </Link>
        <Link href="/housekeeping/requests" className={buttonVariants({ variant: "secondary" })}>
          <MessageSquare size={15} strokeWidth={2} aria-hidden />
          Cleaning Requests
        </Link>
        <Link href="/operations/reports" className={buttonVariants({ variant: "secondary" })}>
          Reports
        </Link>
      </div>
    </>
  );
}
