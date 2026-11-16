import Link from "next/link";
import { eq } from "drizzle-orm";
import {
  AlertOctagon,
  BedDouble,
  CalendarCheck,
  CalendarDays,
  CircleCheck,
  ClipboardList,
  DoorOpen,
  FileCheck,
  Hourglass,
  LogIn,
  NotebookPen,
  ScanLine,
  Scissors,
  Siren,
  Stethoscope,
  TestTube,
  UserCheck,
  Users,
} from "lucide-react";
import { consultant, db, first } from "@/lib/db";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { cn, fmtDate, fmtTime, fmtWhen } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/panel";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { Notice } from "@/components/ui/notice";
import { HeadingFacts } from "@/components/heading-facts";
import { APPOINTMENT_STATUS } from "@/lib/constants";
import { APPOINTMENT_TONE } from "../../appointments/_lib/scheduling";
import { amendedValueText, criticalValueText } from "../../lab/_lib/queries";
import { dayKey } from "../../reports/_lib/range";
import { REVIEW_WINDOW_HOURS, SHOWN, getActions, getFigures, getGlance, getSchedule, readQueue } from "../_lib/dashboard";
import { DashSection, FigureTile, GlanceTile, ItemRow, ItemsCard } from "../_components/dashboard-ui";

export const dynamic = "force-dynamic";

/**
 * The doctor's dashboard (owner approval, 15 Nov 2026): where a doctor lands
 * after sign-in. Four parts, each read through the module its own screen
 * reads (../_lib/dashboard):
 *
 *   Today at a glance   counts, each a link to the list it is counted from
 *   Needs my action     critical values, new results, round notes to confirm,
 *                       consultations to sign, discharges pending
 *   My schedule         today's appointments, surgeries and follow-ups due
 *   My 30-day figures   patients seen, admissions, discharges, surgeries
 *
 * Scope: the signed-in doctor's own patients (the login's consultant, the
 * "You" of the OPD Queue), or every consultant's with `?scope=all`, a plain
 * link. A login with no consultant (the administrator, who may read every
 * screen) sees every consultant's, and the page says why.
 *
 * Read only: nothing on this page writes. Confirming a note, signing a
 * consultation and the rest stay on their own screens, which each item opens.
 * No lab value, flag or impression is shown before its release.
 */
export default async function DoctorDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  const { scope: rawScope } = await searchParams;
  const now = new Date();
  const todayKey = dayKey(now);

  const linked = user.consultantId ?? null;
  const all = linked === null || rawScope === "all";
  const scopeId = all ? null : linked;

  // The OPD Queue's read, once: the glance's OPD counts and the consultations to sign.
  const queue = readQueue(now, scopeId);
  const [me, glance, actions, schedule, figures] = await Promise.all([
    linked
      ? db.select({ name: consultant.name, department: consultant.department }).from(consultant).where(eq(consultant.id, linked)).then(first)
      : Promise.resolve(undefined),
    queue.then((q) => getGlance(now, scopeId, q)),
    queue.then((q) => getActions(now, scopeId, q)),
    getSchedule(now, scopeId),
    getFigures(now, scopeId),
  ]);

  const my = (mine: string, every: string) => (all ? every : mine);
  const who = all ? "all consultants" : (me?.name ?? "your patients");
  const surgeon = scopeId ? `&surgeon=${scopeId}` : "";
  const fuConsultant = scopeId ? `&consultantId=${scopeId}` : "";
  const range = figures.range;
  const reports = canAccess(user.role, "/reports") ? `/reports?from=${range.fromKey}&to=${range.toKey}` : undefined;
  const dates = `${fmtDate(range.from)} to ${fmtDate(range.to)}`;

  const results = actions.released.length + actions.reported.length;
  // The OPD Queue and Inpatients list every consultant's patients (D-42) and mark the doctor's own "You";
  // the casualty board lists everyone with no marker. A tile in "mine" scope says so.
  const marked = (note: string) => (all ? note : `${note} · yours are marked You on the list`);
  const scheduleDay = `${todayKey}&to=${todayKey}${surgeon}`;

  return (
    <div className="flex min-w-0 flex-col gap-section *:mb-0">
      <PageHeader
        title="Dashboard"
        subtitle={
          <HeadingFacts
            facts={[
              { text: fmtDate(now), icon: CalendarDays, strong: true },
              me ? `${me.name} · ${me.department}` : "Not linked to a consultant",
            ]}
          />
        }
        actions={
          <>
            <Link href="/doctor" className={buttonVariants({ size: "md" })}>
              <ClipboardList size={15} strokeWidth={2} aria-hidden />
              Open OPD Queue
            </Link>
            <Link href="/doctor/inpatients" className={buttonVariants({ variant: "secondary", size: "md" })}>
              <BedDouble size={15} strokeWidth={2} aria-hidden />
              Inpatients
            </Link>
          </>
        }
      />

      {/* Whose patients: a plain link either way (no patient identifier in the address). */}
      {linked ? (
        <div className="flex min-w-0 flex-col gap-[8px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-[14px]">
          <SegmentedNav
            label="Whose patients"
            size="md"
            items={[
              { href: "/doctor/dashboard", label: "My patients", current: !all, icon: UserCheck },
              { href: "/doctor/dashboard?scope=all", label: "All consultants", current: all, icon: Users },
            ]}
          />
          <p data-scope={all ? "all" : "mine"} data-consultant={me?.name} className="text-label text-ink-2">
            {all ? (
              <>
                Showing <span className="font-semibold text-ink">every consultant&rsquo;s patients</span>.
              </>
            ) : (
              <>
                Showing <span className="font-semibold text-ink">your patients</span> only: those under {me?.name ?? "your consultant"}.
              </>
            )}
          </p>
        </div>
      ) : (
        <Notice tone="info" data-scope="all" title="Showing every consultant's patients">
          This login is not linked to a consultant, so there are no own patients to show. An administrator links a
          doctor&rsquo;s login to a consultant in Users &amp; Roles.
        </Notice>
      )}

      {/* ── Today at a glance ─────────────────────────────────────────────── */}
      <DashSection id="glance-title" title="Today at a glance" note={`${fmtDate(now)} · ${who}`}>
        <ul className="grid grid-cols-2 gap-[12px] md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7">
          <GlanceTile
            figure="opd-waiting"
            label="OPD waiting"
            value={glance.opdWaiting}
            note={marked("still to be seen today")}
            href="/doctor"
            icon={Hourglass}
            tone="info"
          />
          <GlanceTile
            figure="opd-seen"
            label="OPD seen"
            value={glance.opdSeen}
            note={marked("seen today")}
            href="/doctor"
            icon={Stethoscope}
          />
          <GlanceTile
            figure="inpatients"
            label={my("My inpatients", "Inpatients")}
            value={glance.inpatients}
            note={marked("currently admitted")}
            href="/doctor/inpatients"
            icon={BedDouble}
          />
          <GlanceTile
            figure="surgeries-today"
            label="Surgeries today"
            value={glance.surgeriesScheduled}
            note="scheduled, still to start or finish"
            href={`/surgeries?tab=scheduled&from=${todayKey}&to=${todayKey}${surgeon}`}
            icon={Scissors}
            extra={{
              figure: "surgeries-completed-today",
              text: `${glance.surgeriesCompleted} completed today`,
              href: `/surgeries?tab=completed&from=${todayKey}&to=${todayKey}${surgeon}`,
            }}
          />
          <GlanceTile
            figure="casualty-waiting"
            label="Casualty waiting"
            value={glance.casualtyWaiting}
            note={all ? "not yet called in" : "yours, not yet called in · the board lists everyone"}
            href="/emergency"
            icon={Siren}
            tone="warn"
          />
          <GlanceTile
            figure="appointments-today"
            label="Appointments today"
            value={glance.appointments}
            note={all ? "every booking but a cancelled one" : "yours, every booking but a cancelled one · listed below"}
            // The appointment list has no consultant filter: in "mine" scope the tile opens the doctor's own list here.
            href={all ? "/appointments?view=list&range=today" : "/doctor/dashboard#appointments-title"}
            icon={CalendarDays}
          />
          <GlanceTile
            figure="follow-ups-due"
            label="Follow-ups due"
            value={glance.followUpsDueToday}
            note="due today, still to book"
            href={`/follow-ups?view=week&from=${todayKey}&to=${todayKey}${fuConsultant}`}
            icon={CalendarCheck}
            extra={{
              figure: "follow-ups-overdue",
              text: `${glance.followUpsOverdue} overdue`,
              href: `/follow-ups?view=overdue${fuConsultant}`,
            }}
          />
        </ul>
      </DashSection>

      {/* ── Needs my action ───────────────────────────────────────────────── */}
      <DashSection id="actions-title" title={my("Needs my action", "Needs action")} note={who}>
        <div className="grid grid-cols-1 items-start gap-stack lg:grid-cols-2 2xl:grid-cols-3">
          <ItemsCard
            id="critical-title"
            title="Critical results"
            note={`last ${REVIEW_WINDOW_HOURS} hours`}
            count={actions.critical.length}
            countLabel={`${actions.critical.length} critical`}
            tone="critical"
            empty={`No critical value in the last ${REVIEW_WINDOW_HOURS} hours.`}
            emptyIcon={<CircleCheck />}
            more={{ count: actions.critical.length - SHOWN, what: "on the patients' records" }}
          >
            {actions.critical.slice(0, SHOWN).map((o) => (
              <ItemRow
                key={o.orderId}
                data={`critical-${o.orderId}`}
                href={`/patients/${o.patientId}?tab=investigations`}
                icon={<AlertOctagon className={o.released ? "text-critical" : "text-warn"} />}
                title={
                  o.released ? (
                    <span className="text-critical tnum">
                      <span className="sr-only">Critical value: </span>
                      {o.values.map((v) => (v.amended ? amendedValueText(v) : criticalValueText(v))).join(" · ")}
                    </span>
                  ) : (
                    // Before release: the test and the patient only, never the value (as the header bell).
                    <>Critical value on {o.testName}, awaiting release</>
                  )
                }
                detail={
                  <>
                    <span className="font-medium text-ink-2">{o.testName}</span> · {o.patientName} · {o.uhid}
                  </>
                }
                aside={
                  <>
                    <Badge tone={o.released ? "ok" : "neutral"} dot>
                      {o.released ? "Released" : "Not yet released"}
                    </Badge>
                    <span className="whitespace-nowrap text-micro text-ink-3 tnum">{fmtWhen(o.at, now)}</span>
                  </>
                }
              />
            ))}
          </ItemsCard>

          <ItemsCard
            id="results-title"
            title="New results to review"
            note={`released or reported in the last ${REVIEW_WINDOW_HOURS} hours`}
            count={results}
            countLabel={`${results} to review`}
            tone="info"
            empty={`No result released or reported in the last ${REVIEW_WINDOW_HOURS} hours.`}
            emptyIcon={<FileCheck />}
            more={{ count: results - SHOWN, what: "on the patients' records" }}
          >
            {[
              ...actions.released.map((r) => ({ kind: "lab" as const, at: r.releasedAt, r })),
              ...actions.reported.map((r) => ({ kind: "imaging" as const, at: r.reportedAt, r })),
            ]
              .sort((a, b) => b.at.getTime() - a.at.getTime())
              .slice(0, SHOWN)
              .map((x) =>
                x.kind === "lab" ? (
                  <ItemRow
                    key={`lab-${x.r.orderId}`}
                    data={`lab-${x.r.orderId}`}
                    href={`/patients/${x.r.patientId}?tab=investigations`}
                    icon={<TestTube className="text-ink-3" />}
                    title={x.r.testName}
                    detail={`${x.r.patientName} · ${x.r.uhid}`}
                    aside={
                      <>
                        {x.r.flags.critical > 0 ? (
                          <Badge tone="critical" dot>
                            {x.r.flags.critical} critical
                          </Badge>
                        ) : x.r.flags.high + x.r.flags.low + x.r.flags.abnormal > 0 ? (
                          <Badge tone="warn" dot>
                            {x.r.flags.high + x.r.flags.low + x.r.flags.abnormal} abnormal
                          </Badge>
                        ) : (
                          <Badge tone="ok" dot>
                            Within range
                          </Badge>
                        )}
                        <span className="whitespace-nowrap text-micro text-ink-3 tnum">Released {fmtWhen(x.at, now)}</span>
                      </>
                    }
                  />
                ) : (
                  <ItemRow
                    key={`imaging-${x.r.orderId}`}
                    data={`imaging-${x.r.orderId}`}
                    href={`/patients/${x.r.patientId}?tab=investigations`}
                    icon={<ScanLine className="text-ink-3" />}
                    title={x.r.studyName}
                    detail={`${x.r.patientName} · ${x.r.uhid} · ${x.r.modality}`}
                    aside={
                      <>
                        <Badge tone="ok" dot>
                          Reported
                        </Badge>
                        <span className="whitespace-nowrap text-micro text-ink-3 tnum">{fmtWhen(x.at, now)}</span>
                      </>
                    }
                  />
                )
              )}
          </ItemsCard>

          <ItemsCard
            id="round-notes-title"
            title="Round notes to confirm"
            note="entered by a nurse on a doctor's behalf"
            count={actions.awaitingNotes.length}
            countLabel={`${actions.awaitingNotes.length} awaiting confirmation`}
            tone="warn"
            list={{ href: "/doctor/inpatients", label: "Inpatients" }}
            empty="No round note is awaiting confirmation."
            emptyIcon={<CircleCheck />}
            more={{ count: actions.awaitingNotes.length - SHOWN, href: "/doctor/inpatients", what: "on the inpatients' charts" }}
          >
            {actions.awaitingNotes.slice(0, SHOWN).map((n) => (
              <ItemRow
                key={n.noteId}
                data={`note-${n.noteId}`}
                href={`/doctor/inpatients/${n.admissionId}?notes=round`}
                icon={<NotebookPen className="text-warn" />}
                title={`${n.patientName} · ${n.uhid}`}
                detail={`Entered by ${n.nurseName ?? "a nurse (name not recorded)"}, on behalf of ${n.onBehalfOf ?? "a doctor (name not recorded)"}`}
                aside={
                  <>
                    <Badge tone="warn" dot>
                      Awaiting confirmation
                    </Badge>
                    <span className="whitespace-nowrap text-micro text-ink-3 tnum">{fmtWhen(n.enteredAt, now)}</span>
                  </>
                }
              />
            ))}
          </ItemsCard>

          <ItemsCard
            id="unsigned-title"
            title="Consultations to sign"
            note="on today's OPD Queue, note not yet signed"
            count={actions.unsigned.length}
            countLabel={`${actions.unsigned.length} unsigned`}
            tone="info"
            list={{ href: "/doctor", label: "OPD Queue" }}
            empty="No consultation is waiting for its note to be signed."
            emptyIcon={<CircleCheck />}
            more={{ count: actions.unsigned.length - SHOWN, href: "/doctor", what: "on the OPD Queue" }}
          >
            {actions.unsigned.slice(0, SHOWN).map((u) => (
              <ItemRow
                key={u.encounterId}
                data={`consult-${u.encounterId}`}
                href={`/doctor/consult/${u.encounterId}`}
                icon={<Stethoscope className="text-info" />}
                title={`${u.patientName} · ${u.uhid}`}
                detail={`${u.department} · visit ${fmtWhen(u.startedAt, now)}`}
                aside={
                  <Badge tone="info" dot>
                    Unsigned draft
                  </Badge>
                }
              />
            ))}
          </ItemsCard>

          <ItemsCard
            id="discharges-title"
            title="Discharges pending"
            note="discharged, still in the bed"
            count={actions.discharges.length}
            countLabel={`${actions.discharges.length} discharge pending`}
            tone="warn"
            list={{ href: "/beds", label: "Bed Board" }}
            empty="No discharged patient is still holding a bed."
            emptyIcon={<DoorOpen />}
            more={{ count: actions.discharges.length - SHOWN, href: "/beds", what: "on the Bed Board" }}
          >
            {actions.discharges.slice(0, SHOWN).map((d) => (
              <ItemRow
                key={d.admissionId}
                data={`discharge-${d.admissionId}`}
                href={`/doctor/inpatients/${d.admissionId}`}
                icon={<DoorOpen className="text-warn" />}
                title={`${d.patientName} · ${d.uhid}`}
                detail={`Discharged ${fmtWhen(d.dischargedAt, now)}`}
                aside={
                  <Badge tone="warn" dot>
                    Discharge pending
                  </Badge>
                }
              />
            ))}
          </ItemsCard>
        </div>
      </DashSection>

      {/* ── My schedule ───────────────────────────────────────────────────── */}
      <DashSection id="schedule-title" title={my("My schedule", "Schedule")} note={`${fmtDate(now)} · ${who}`}>
        <div className="grid grid-cols-1 items-start gap-stack lg:grid-cols-2 2xl:grid-cols-3">
          <ItemsCard
            id="appointments-title"
            title="Appointments today"
            note="in slot order"
            count={glance.appointments}
            countLabel={`${glance.appointments} appointments`}
            list={{ href: "/appointments?view=list&range=today", label: "Appointments" }}
            empty="No appointment booked for today."
            emptyIcon={<CalendarDays />}
            more={{ count: glance.appointments - schedule.appointments.length, href: "/appointments?view=list&range=today", what: "today" }}
          >
            {schedule.appointments.map((a) => (
              <ItemRow
                key={a.id}
                data={`appointment-${a.id}`}
                href={`/appointments/${a.id}`}
                title={
                  <>
                    <span className="tnum">{fmtTime(a.slotAt)}</span> · {a.patientName}
                  </>
                }
                detail={`${a.uhid}${all ? ` · ${a.consultantName}` : ""}${a.reason ? ` · ${a.reason}` : ""}`}
                aside={
                  // The appointment status as the appointment screens word and tone it (their _lib, not their components).
                  <Badge tone={APPOINTMENT_TONE[a.status as keyof typeof APPOINTMENT_TONE] ?? "neutral"} dot>
                    {APPOINTMENT_STATUS[a.status as keyof typeof APPOINTMENT_STATUS] ?? a.status}
                  </Badge>
                }
              />
            ))}
          </ItemsCard>

          <ItemsCard
            id="surgeries-title"
            title="Surgeries today"
            note="in start order"
            count={glance.surgeriesScheduled + glance.surgeriesCompleted}
            countLabel={`${glance.surgeriesScheduled + glance.surgeriesCompleted} surgeries`}
            list={[
              { href: `/surgeries?tab=scheduled&from=${scheduleDay}`, label: "Scheduled" },
              { href: `/surgeries?tab=completed&from=${scheduleDay}`, label: "Completed" },
            ]}
            empty="No surgery on today's list."
            emptyIcon={<Scissors />}
            more={{
              count: glance.surgeriesScheduled + glance.surgeriesCompleted - schedule.surgeries.length,
              what: "today, on the Scheduled and Completed lists",
            }}
          >
            {schedule.surgeries.map((s) => (
              <ItemRow
                key={s.id}
                data={`surgery-${s.id}`}
                href={`/surgeries/${s.id}`}
                title={
                  <>
                    <span className="tnum">{fmtTime(s.scheduledAt)}</span> · {s.procedureName}
                  </>
                }
                detail={`${s.patientName} · ${s.uhid}${s.theatre ? ` · ${s.theatre}` : ""}${all ? ` · ${s.surgeonName}` : ""}`}
                aside={
                  <Badge tone={s.status === "completed" ? "done" : "info"} dot>
                    {s.status === "completed" ? "Completed" : "Scheduled"}
                  </Badge>
                }
              />
            ))}
          </ItemsCard>

          <ItemsCard
            id="follow-ups-title"
            title="Follow-ups due"
            note="due today, then overdue"
            count={glance.followUpsDueToday + glance.followUpsOverdue}
            countLabel={`${glance.followUpsDueToday + glance.followUpsOverdue} follow-ups due`}
            tone="warn"
            list={[
              { href: `/follow-ups?view=week&from=${todayKey}&to=${todayKey}${fuConsultant}`, label: "Due today" },
              { href: `/follow-ups?view=overdue${fuConsultant}`, label: "Overdue" },
            ]}
            empty="No follow-up is due today or overdue."
            emptyIcon={<CalendarCheck />}
            more={{
              count: glance.followUpsDueToday + glance.followUpsOverdue - schedule.followUps.length,
              what: "due today or overdue, on those two lists",
            }}
          >
            {schedule.followUps.map((f) => (
              <ItemRow
                key={f.id}
                data={`follow-up-${f.id}`}
                href={`/follow-ups/${f.id}`}
                title={`${f.patientName} · ${f.uhid}`}
                detail={`${f.instructions}${all ? ` · ${f.consultantName}` : ""}`}
                aside={
                  <Badge tone={f.overdue ? "warn" : "info"} dot>
                    {f.overdue ? `Overdue since ${fmtDate(f.dueOn)}` : "Due today"}
                  </Badge>
                }
              />
            ))}
          </ItemsCard>
        </div>
      </DashSection>

      {/* ── My 30-day figures ─────────────────────────────────────────────── */}
      <DashSection id="figures-title" title={my("My 30-day figures", "30-day figures")} note={`${dates} · ${who}`}>
        <ul className={cn("grid grid-cols-2 gap-[12px] xl:grid-cols-4")}>
          <FigureTile
            figure="seen-30"
            label="Patients seen"
            value={figures.seen.total}
            series={figures.seen.series}
            seriesLabel="Patients seen, daily, last 30 days"
            note="OPD visits, as Reports & MIS counts them"
            href={reports}
            icon={Users}
          />
          <FigureTile
            figure="admissions-30"
            label="Admissions"
            value={figures.admissions.total}
            series={figures.admissions.series}
            seriesLabel="Admissions, daily, last 30 days"
            note={my("admitted under you", "stays admitted")}
            href={reports}
            icon={LogIn}
          />
          <FigureTile
            figure="discharges-30"
            label="Discharges"
            value={figures.discharges.total}
            series={figures.discharges.series}
            seriesLabel="Discharges, daily, last 30 days"
            note={my("discharged under your care", "stays discharged")}
            href={reports}
            icon={DoorOpen}
          />
          <FigureTile
            figure="surgeries-30"
            label="Surgeries"
            value={figures.surgeries.total}
            series={figures.surgeries.series}
            seriesLabel="Surgeries completed, daily, last 30 days"
            note="completed, by scheduled date"
            href={`/surgeries?tab=completed&from=${range.fromKey}&to=${range.toKey}${surgeon}`}
            icon={Scissors}
          />
        </ul>
      </DashSection>
    </div>
  );
}
