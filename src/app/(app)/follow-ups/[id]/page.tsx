import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, CalendarPlus, ClipboardPen, Stethoscope, TriangleAlert, UserRound } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { followUpById, followUpFlags, followUpVisitHref } from "@/lib/follow-up";
import { cn, fmtDate } from "@/lib/utils";
import { DateDotUnits, DateTimeUnits, HeldName } from "@/components/nowrap-units";
import { AuditTrail } from "@/components/audit-trail";
import { PatientHeader } from "@/components/patient-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, TextLink } from "@/components/ui/card";
import { PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { CancelFollowUpForm, FollowUpBadges, FollowUpOutcome } from "../_lib/follow-up-ui";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

/** One figure cell of the summary card; every cell grows to fill its row. */
const CELL = "min-w-0 flex-1 basis-[160px]";

/** A line in the Outcome panel that needs the desk's attention: words first, the tone and icon as support. */
function Attention({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-[12px] flex gap-[8px] rounded-control border border-warn-border bg-warn-soft px-[12px] py-[8px] text-label text-warn">
      <TriangleAlert size={14} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * One follow-up: what the consultant asked for and when, and whether a later
 * visit with the consultant has attended it (counted by itself since 17 Nov
 * 2026, when patient appointments were retired; @/lib/follow-up). While it
 * awaits the patient: Book OPD Visit when the patient is at the desk (front
 * desk), or cancel it with a reason (consultant or front desk).
 *
 * No page breadcrumb: the app header's is the one trail (#21), and Back to
 * Follow-ups in the page header is the way back, as on the booking screens. The summary is
 * the shared figure card; its Status cell keeps the label and the badges in one
 * element (tests read the "Status" caption's parent).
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

  const visitHref = followUpVisitHref(f);
  const canBook = canAct(user.role, "bookOpdVisit") && canAccess(user.role, visitHref.split("?")[0]);
  const canCancel = canAct(user.role, "cancelFollowUp");
  const canOpenConsult = canAccess(user.role, `/doctor/consult/${f.encounterId}`);
  // The administrator opens the consultation read-only: "View visit" (UI-11).
  const consultWrites = canAct(user.role, "saveConsultationNote");
  const here = `/follow-ups/${f.id}`;

  return (
    <>
      <PageHeader
        title="Follow-up"
        subtitle={`${f.consultantName} · ${f.department} · due ${fmtDate(f.dueOn)}`}
        actions={
          <>
            {/* The way back the page breadcrumb used to give, as on the booking screens. */}
            {canAccess(user.role, "/follow-ups") && (
              <BackLink href="/follow-ups">Back to Follow-ups</BackLink>
            )}
            {/* When the patient is at the desk: a visit with the same consultant, which attends this follow-up. */}
            {flags.awaitingVisit && canBook && (
              <Link href={visitHref} className={buttonVariants({ size: "md" })}>
                <CalendarPlus size={14} strokeWidth={2} aria-hidden />
                Book OPD Visit
              </Link>
            )}
          </>
        }
      />

      <PatientHeader patient={pt} />

      <section aria-label="Follow-up summary" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell
              label="Due"
              icon={<CalendarClock strokeWidth={2} />}
              iconClassName={flags.overdue ? "text-warn" : undefined}
              className={CELL}
            >
              <FigureValue value={fmtDate(f.dueOn)} size="xs" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Consultant" icon={<Stethoscope strokeWidth={2} />} className={CELL}>
              <FigureValue value={<HeldName name={f.consultantName} />} size="xs" className="mt-[6px]" />
            </StatCell>
            {/* The longest value ("30 Sept 2026 · Dr. Ramesh Varma") takes a larger share of the row, so it
                reads on one line at 1440; narrower, it breaks after the date's dot, never inside the name. */}
            <StatCell label="Recommended" icon={<UserRound strokeWidth={2} />} className={cn(CELL, "grow-[1.6]")}>
              <FigureValue
                value={<DateDotUnits at={f.createdAt} then={f.createdByName ?? undefined} />}
                size="xs"
                className="mt-[6px]"
              />
            </StatCell>
            <StatCell label="Status" icon={<ClipboardPen strokeWidth={2} />} className={CELL}>
              <span className="mt-[8px]">
                <FollowUpBadges f={f} now={now} />
              </span>
            </StatCell>
          </ul>
        </Card>
      </section>

      <div className="grid grid-cols-12 gap-[20px]">
        <div className="col-span-12 space-y-[20px] xl:col-span-8">
          <Panel title="Instructions" bodyClassName="px-gutter py-[16px]">
            <p className="whitespace-pre-line text-body text-ink">{f.instructions}</p>
            {/* The icon and the sentence are one row that never splits (on a phone the icon stayed alone on
                its line); only the link wraps under them. The time is one unit, so "am" is never orphaned. */}
            <p className="mt-[14px] flex flex-wrap items-start gap-x-[8px] gap-y-[4px] border-t border-line pt-[12px] text-label text-ink-3">
              <span className="flex min-w-0 items-start gap-[8px]">
                <Stethoscope size={14} strokeWidth={1.75} aria-hidden className="mt-[2px] shrink-0" />
                <span className="min-w-0">
                  Recorded at the consultation of <DateTimeUnits at={f.visitAt} />
                </span>
              </span>
              {canOpenConsult && (
                <TextLink href={`/doctor/consult/${f.encounterId}`}>
                  {consultWrites ? "Open consultation" : "View visit"}
                </TextLink>
              )}
            </p>
          </Panel>

          {flags.open && canCancel && (
            <Panel title="Cancel Follow-up" bodyClassName="px-gutter py-[16px]">
              <CancelFollowUpForm followUpId={f.id} returnTo={here} />
            </Panel>
          )}

          <Panel title="History" bodyClassName="p-0">
            <AuditTrail
              entries={history}
              showEntity={false}
              empty="No changes recorded."
            />
          </Panel>
        </div>

        <div className="col-span-12 xl:col-span-4">
          <Panel title="Outcome" bodyClassName="px-gutter py-[16px]">
            <p className="text-body">
              <FollowUpOutcome f={f} />
            </p>
            {flags.overdue && (
              <Attention>Past its due day and the patient has not visited {f.consultantName} since. Contact the patient to come in for the review.</Attention>
            )}
            {flags.late && <Attention>Attended after the due day of {fmtDate(f.dueOn)}.</Attention>}
            {flags.lapsed && <Attention>The earlier appointment did not take place. The review is still awaited.</Attention>}
            {flags.awaitingVisit && (
              <p className="mt-[12px] text-label text-ink-3">
                Counts as attended when the patient has an OPD visit with {f.consultantName}. Patients come in person and join
                the queue; nothing is booked ahead.
              </p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
