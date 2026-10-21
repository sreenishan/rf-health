import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Stethoscope } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { followUpBookHref, followUpById, followUpFlags } from "@/lib/follow-up";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { AuditTrail } from "@/components/audit-trail";
import { PatientHeader } from "@/components/patient-header";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { CancelFollowUpForm, FollowUpBadges, FollowUpOutcome } from "../_lib/follow-up-ui";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * One follow-up: what the consultant asked for and when, the appointment that
 * holds it, and the two moves still open while it is recommended or booked:
 * book it (front desk) or cancel it with a reason (consultant or front desk).
 */
export default async function FollowUpPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess();
  const { id } = await params;
  const followUpId = parseId(id);
  if (!followUpId) notFound();

  const f = await followUpById(followUpId);
  if (!f) notFound();
  const pt = await db.select().from(patient).where(eq(patient.id, f.patientId)).then(first);
  if (!pt) notFound();

  const now = new Date();
  const flags = followUpFlags(f, now);
  const history = await auditEntries({ entity: "follow_up", entityId: f.id });

  const canBook = canAct(user.role, "bookAppointment") && canAccess(user.role, "/appointments/new");
  const canCancel = canAct(user.role, "cancelFollowUp");
  const canOpenAppointments = canAccess(user.role, "/appointments/0");
  const canOpenConsult = canAccess(user.role, `/doctor/consult/${f.encounterId}`);
  // The administrator opens the consultation read-only: "View visit" (UI-11).
  const consultWrites = canAct(user.role, "saveConsultationNote");
  const here = `/follow-ups/${f.id}`;

  return (
    <>
      <PageHeader
        title="Follow-up"
        subtitle={`${f.consultantName} · ${f.department} · due ${fmtDate(f.dueOn)}`}
        breadcrumb={
          <>
            <Link href="/follow-ups" className="hover:text-accent hover:underline">
              Follow-ups
            </Link>
            <span className="mx-1.5">/</span>
            <span className="font-mono tnum">{f.uhid}</span>
          </>
        }
        actions={
          flags.needsBooking && canBook ? (
            <Link href={followUpBookHref(f, now)} className={buttonVariants({ size: "lg" })}>
              <CalendarPlus size={15} strokeWidth={2} />
              {flags.lapsed ? "Book Again" : "Book Appointment"}
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={pt} />

      <StatStrip className="py-2.5">
        <Stat label="Due" value={fmtDate(f.dueOn)} />
        <Stat label="Consultant" value={f.consultantName} />
        <Stat label="Recommended" value={`${fmtDate(f.createdAt)}${f.createdByName ? ` · ${f.createdByName}` : ""}`} />
        <span className="ml-auto flex items-center gap-2">
          <span className="microlabel">Status</span>
          <FollowUpBadges f={f} now={now} />
        </span>
      </StatStrip>

      <div className="grid grid-cols-12 gap-[20px]">
        <div className="col-span-12 space-y-[20px] xl:col-span-8">
          <Panel title="Instructions" bodyClassName="px-[20px] py-[16px]">
            <p className="whitespace-pre-line text-[13.5px] leading-[20px] text-ink">{f.instructions}</p>
            <p className="mt-[12px] flex flex-wrap items-center gap-[8px] border-t border-line pt-[10px] text-[12.5px] text-ink-3">
              <Stethoscope size={14} strokeWidth={1.75} aria-hidden />
              Recorded at the consultation of {fmtDateTime(f.visitAt)}
              {canOpenConsult && (
                <Link href={`/doctor/consult/${f.encounterId}`} className="font-medium text-accent hover:underline">
                  {consultWrites ? "Open consultation" : "View visit"}
                </Link>
              )}
            </p>
          </Panel>

          {flags.open && canCancel && (
            <Panel title="Cancel Follow-up" bodyClassName="px-[20px] py-[16px]">
              <CancelFollowUpForm followUpId={f.id} returnTo={here} booked={f.status === "booked" && !flags.lapsed} />
            </Panel>
          )}

          <Panel title="History" bodyClassName="p-0">
            <AuditTrail
              entries={history}
              showEntity={false}
              empty="No changes recorded. A follow-up booked again after a cancelled or missed appointment appears here."
            />
          </Panel>
        </div>

        <div className="col-span-12 xl:col-span-4">
          <Panel title="Outcome" bodyClassName="px-[20px] py-[16px]">
            <p className="text-[13.5px] leading-[20px]">
              <FollowUpOutcome f={f} canOpenAppointments={canOpenAppointments} />
            </p>
            {flags.overdue && (
              <p className="mt-[10px] text-[12.5px] leading-[18px] text-warn">
                Past its due day and not booked. Contact the patient to arrange the review.
              </p>
            )}
            {flags.late && (
              <p className="mt-[10px] text-[12.5px] leading-[18px] text-warn">
                Booked for a day after the due day of {fmtDate(f.dueOn)}.
              </p>
            )}
            {flags.lapsed && (
              <p className="mt-[10px] text-[12.5px] leading-[18px] text-warn">
                The appointment did not take place. Book again to keep the review.
              </p>
            )}
            {flags.needsBooking && !canBook && (
              <p className="mt-[10px] text-[12.5px] leading-[18px] text-ink-3">The front desk books the appointment.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
