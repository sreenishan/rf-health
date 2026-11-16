import Link from "next/link";
import { CheckCircle2, Glasses } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PatientCell } from "@/components/patient-cell";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { refractionQueue, type RefractionQueueRow } from "@/lib/refraction-data";
import { cn, fmtDate, fmtTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * The Refraction Queue (Specialty EMR Phase 3): today's eye clinic OPD visits
 * (the specialties writing their notes in the ophthalmology template), like the
 * nurse's vitals step. Those still awaiting a refraction first, in the order
 * they were booked, each with Record Refraction; then those refracted today,
 * with Repeat Refraction. A visit closed, ended or billed leaves the queue.
 * The refractionist's landing; the administrator reads it (D-09: the form is
 * not offered, recordRefraction refuses it).
 *
 * Test hooks: the panels "Awaiting Refraction" and "Refracted Today"; one
 * `li[data-refraction-row]` per visit with `data-encounter-id`; the links
 * Record Refraction and Repeat Refraction to /refraction/<visit>.
 */
export default async function RefractionQueuePage() {
  const user = await requirePageAccess();
  const now = new Date();
  const rows = await refractionQueue(now);
  const awaiting = rows.filter((r) => !r.refractedAt);
  const done = rows.filter((r) => r.refractedAt);
  const records = canAct(user.role, "recordRefraction");

  return (
    <>
      <PageHeader
        title="Refraction Queue"
        subtitle={`Eye clinic · ${fmtDate(now)} · ${awaiting.length} awaiting · ${done.length} refracted`}
      />
      <div className="flex flex-col gap-stack">
        <Panel title="Awaiting Refraction" note={`${awaiting.length} ${awaiting.length === 1 ? "visit" : "visits"}`} bodyClassName="p-0">
          {awaiting.length === 0 ? (
            <EmptyState
              icon={<Glasses strokeWidth={1.5} />}
              title={rows.length === 0 ? "No eye clinic visits today" : "Everyone booked today has been refracted"}
              message={
                rows.length === 0
                  ? "Visits booked today in an eye clinic specialty appear here as the front desk books them."
                  : "New eye clinic visits appear here as the front desk books them. Those refracted are listed below."
              }
            />
          ) : (
            <QueueList rows={awaiting} action={records ? "Record Refraction" : "View Refraction"} primary={records} />
          )}
        </Panel>
        {done.length > 0 && (
          <Panel title="Refracted Today" note={`${done.length} ${done.length === 1 ? "visit" : "visits"}`} bodyClassName="p-0">
            <QueueList rows={done} action={records ? "Repeat Refraction" : "View Refraction"} primary={false} />
          </Panel>
        )}
      </div>
    </>
  );
}

function QueueList({ rows, action, primary }: { rows: RefractionQueueRow[]; action: string; primary: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li
          key={r.encounterId}
          data-refraction-row
          data-encounter-id={r.encounterId}
          className="flex flex-col gap-[10px] px-gutter-sm py-[12px] sm:px-gutter md:flex-row md:items-center"
        >
          <div className="min-w-0 flex-1">
            <PatientCell
              name={r.name}
              href={`/patients/${r.patientId}`}
              uhid={r.uhid}
              age={r.age}
              sex={r.sex as "M" | "F" | "O"}
              department={r.department}
              meta={r.consultantName}
            />
          </div>
          <div className="flex flex-wrap items-center gap-[8px] text-caption text-ink-3 md:w-[260px] md:justify-end">
            <span className="tnum">Booked {fmtTime(r.startedAt)}</span>
            <StatusBadge status={r.status} />
            {r.refractedAt && (
              <StatusPill tone="ok" icon={<CheckCircle2 size={12} aria-hidden />}>
                Refracted {fmtTime(r.refractedAt)}
              </StatusPill>
            )}
          </div>
          <Link
            href={`/refraction/${r.encounterId}`}
            className={cn(buttonVariants({ variant: primary ? "primary" : "secondary", size: "md" }), "md:w-[180px]")}
          >
            {action}
          </Link>
        </li>
      ))}
    </ul>
  );
}
