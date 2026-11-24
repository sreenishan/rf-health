import { eq } from "drizzle-orm";
import {
  AlertOctagon,
  BedDouble,
  CalendarCheck,
  CalendarDays,
  CircleCheck,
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
import { modulesOf } from "@/lib/modules";
import { getHospitalBrand } from "@/lib/hospital";
import { recentActivity } from "@/lib/recent-activity";
import { cn, fmtDate, fmtTime, fmtWhen } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { Notice } from "@/components/ui/notice";
import {
  ActivityCard,
  AttentionStrip,
  DashboardBanner,
  DashboardTabs,
  KpiCard,
  KpiGrid,
  OverviewColumns,
  QuickAccess,
  counted,
  type AttentionItem,
} from "@/components/dashboard-kit";
import { eventTimeLabel } from "@/lib/calendar";
import { EventTypeBadge } from "@/app/(app)/calendar/_components/calendar-ui";
import { getTodaysSurgeries } from "../../surgeries/_lib/queries";
import { amendedValueText, criticalValueText } from "../../lab/_lib/queries";
import { dayKey } from "../../reports/_lib/range";
import {
  REVIEW_WINDOW_HOURS,
  SHOWN,
  getActions,
  getFigures,
  getGlance,
  getMyInpatients,
  getSchedule,
  readQueue,
} from "../_lib/dashboard";
import { DashSection, FigureTile, GlanceTile, IpdPatientsCard, ItemRow, ItemsCard } from "../_components/dashboard-ui";

export const dynamic = "force-dynamic";

const DASH = "/doctor/dashboard";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The dashboard's own address for a tab and a scope: `?tab=analytics` and `?scope=all`, both plain GET. */
function dashHref(tab: "overview" | "analytics", all: boolean): string {
  const p = new URLSearchParams();
  if (tab === "analytics") p.set("tab", "analytics");
  if (all) p.set("scope", "all");
  const q = p.toString();
  return q ? `${DASH}?${q}` : DASH;
}

/**
 * The doctor's dashboard (owner approval, 15 Nov 2026; minimal layout, owner
 * request 24 Nov 2026): where a doctor lands after sign-in.
 *
 *   Banner          role, "Clinical Dashboard", the hospital, the consultant, a live clock
 *   Four cards      Today's OPD, Surgeries today, Results to review, My inpatients
 *   Needs attention critical results, new results to review, round notes to
 *                   confirm, consultations to sign, discharges pending: one
 *                   compact line, only while any is pending, each a link to its
 *                   list under "Needs my action" (each row opens its record)
 *   Overview        My IPD patients | Surgeries today, Recent activity; then
 *                   Needs my action, only the lists that hold something
 *   My Analytics    Today at a glance, My schedule (calendar, follow-ups),
 *                   My 30-day figures: unchanged in what they count
 *   Quick access    the screens this login may open (navFor, canAccess)
 *
 * Every figure is read through the module its own screen reads
 * (../_lib/dashboard). The tab is `?tab=analytics` (Overview without it).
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
  searchParams: Promise<{ scope?: string | string[]; tab?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  const { scope: rawScope, tab: rawTab } = await searchParams;
  const now = new Date();
  const todayKey = dayKey(now);
  const tab: "overview" | "analytics" = one(rawTab) === "analytics" ? "analytics" : "overview";

  const linked = user.consultantId ?? null;
  const all = linked === null || one(rawScope) === "all";
  const scopeId = all ? null : linked;

  // The OPD Queue's read, once: the cards' and the glance's OPD counts and the consultations to sign.
  const queue = readQueue(now, scopeId);
  const [me, glance, actions, modules, hospital, overview, analytics] = await Promise.all([
    linked
      ? db.select({ name: consultant.name, department: consultant.department }).from(consultant).where(eq(consultant.id, linked)).then(first)
      : Promise.resolve(undefined),
    queue.then((q) => getGlance(now, scopeId, q)),
    queue.then((q) => getActions(now, scopeId, q)),
    modulesOf(user),
    getHospitalBrand(),
    // Only the open tab's reads.
    tab === "overview"
      ? Promise.all([getMyInpatients(scopeId), getTodaysSurgeries(now, SHOWN, scopeId), recentActivity(now, scopeId)]).then(
          ([ipd, surgeries, activity]) => ({ ipd, surgeries, activity })
        )
      : Promise.resolve(null),
    tab === "analytics"
      ? Promise.all([getSchedule(now, scopeId), getFigures(now, scopeId)]).then(([schedule, figures]) => ({ schedule, figures }))
      : Promise.resolve(null),
  ]);

  const my = (mine: string, every: string) => (all ? every : mine);
  const who = all ? "all consultants" : (me?.name ?? "your patients");
  const surgeon = scopeId ? `&surgeon=${scopeId}` : "";
  const fuConsultant = scopeId ? `&consultantId=${scopeId}` : "";

  const results = actions.released.length + actions.reported.length;
  // The OPD Queue and Inpatients list every consultant's patients (D-42) and mark the doctor's own "You";
  // the casualty board lists everyone with no marker. A tile in "mine" scope says so.
  const marked = (note: string) => (all ? note : `${note} · yours are marked You on the list`);
  const scheduleDay = `${todayKey}&to=${todayKey}${surgeon}`;
  const surgeriesToday = glance.surgeriesScheduled + glance.surgeriesCompleted;
  const range = analytics?.figures.range;
  const reports = range && canAccess(user.role, "/reports") ? `/reports?from=${range.fromKey}&to=${range.toKey}` : undefined;

  // The safety items: each opens its own list under Needs my action, on the Overview.
  const here = dashHref("overview", all);
  const attention: AttentionItem[] = [
    actions.critical.length > 0 && {
      key: "critical",
      text: counted(actions.critical.length, "critical result", "critical results"),
      href: `${here}#critical-title`,
      tone: "critical" as const,
    },
    results > 0 && {
      key: "results",
      text: `${counted(results, "new result", "new results")} to review`,
      href: `${here}#results-title`,
      tone: "info" as const,
    },
    actions.unsigned.length > 0 && {
      key: "unsigned",
      text: `${counted(actions.unsigned.length, "consultation", "consultations")} to sign`,
      href: `${here}#unsigned-title`,
      tone: "info" as const,
    },
    actions.awaitingNotes.length > 0 && {
      key: "round-notes",
      text: `${counted(actions.awaitingNotes.length, "round note", "round notes")} to confirm`,
      href: `${here}#round-notes-title`,
      tone: "warn" as const,
    },
    actions.discharges.length > 0 && {
      key: "discharges",
      text: `${counted(actions.discharges.length, "discharge", "discharges")} pending`,
      href: `${here}#discharges-title`,
      tone: "warn" as const,
    },
  ].filter((x): x is AttentionItem => !!x);

  return (
    <div className="flex min-w-0 flex-col gap-section *:mb-0">
      <DashboardBanner role="Doctor" title="Clinical Dashboard" subtitle={hospital.name} now={now}>
        <p className="mt-[6px] text-label text-rail-ink-2">
          {me ? (
            <>
              <span className="font-semibold text-rail-ink">{me.name}</span> · {me.department}
            </>
          ) : (
            "Not linked to a consultant"
          )}
        </p>
      </DashboardBanner>

      {/* Whose patients: a plain link either way (no patient identifier in the address); it keeps the tab. */}
      {linked ? (
        <div className="flex min-w-0 flex-col gap-[8px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-[14px]">
          <SegmentedNav
            label="Whose patients"
            size="md"
            items={[
              { href: dashHref(tab, false), label: "My patients", current: !all, icon: UserCheck },
              { href: dashHref(tab, true), label: "All consultants", current: all, icon: Users },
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

      {/* ── The four cards ────────────────────────────────────────────────── */}
      <KpiGrid label={`Today, ${who}`}>
        <KpiCard
          kpi="opd"
          href="/doctor"
          icon={Stethoscope}
          value={(glance.opdSeen + glance.opdWaiting).toLocaleString("en-IN")}
          unit={glance.opdSeen + glance.opdWaiting === 1 ? "patient" : "patients"}
          label="Today's OPD"
          detail={
            <>
              <span data-kpi-part="opd-seen" className="tnum">{glance.opdSeen}</span> done ·{" "}
              <span data-kpi-part="opd-waiting" className="tnum">{glance.opdWaiting}</span> waiting
            </>
          }
        />
        <KpiCard
          kpi="surgeries"
          href={`/surgeries?tab=scheduled&from=${todayKey}&to=${todayKey}${surgeon}`}
          icon={Scissors}
          value={surgeriesToday.toLocaleString("en-IN")}
          unit="scheduled"
          label="Surgeries today"
          tone="done"
          detail={
            <>
              <span data-kpi-part="surgeries-remaining" className="tnum">{glance.surgeriesScheduled}</span> remaining ·{" "}
              <span data-kpi-part="surgeries-completed" className="tnum">{glance.surgeriesCompleted}</span> completed
            </>
          }
        />
        <KpiCard
          kpi="results"
          href={results > 0 ? `${here}#results-title` : actions.critical.length > 0 ? `${here}#critical-title` : here}
          icon={FileCheck}
          value={results.toLocaleString("en-IN")}
          unit={results === 1 ? "result" : "results"}
          label="Results to review"
          tone={actions.critical.length > 0 ? "critical" : "warn"}
          detail={
            actions.critical.length > 0 ? (
              <span className="font-semibold text-critical">
                <span data-kpi-part="critical" className="tnum">{actions.critical.length}</span> critical
              </span>
            ) : (
              `released or reported, last ${REVIEW_WINDOW_HOURS} hours`
            )
          }
        />
        <KpiCard
          kpi="inpatients"
          href="/doctor/inpatients"
          icon={BedDouble}
          value={glance.inpatients.toLocaleString("en-IN")}
          unit={glance.inpatients === 1 ? "bed" : "beds"}
          label={my("My inpatients", "Inpatients")}
          tone="ok"
          detail="currently admitted"
        />
      </KpiGrid>

      <AttentionStrip items={attention} />

      <DashboardTabs
        overviewHref={dashHref("overview", all)}
        analyticsHref={dashHref("analytics", all)}
        analyticsLabel="My Analytics"
        current={tab}
      />

      {overview && (
        <>
          <OverviewColumns
            left={
              <IpdPatientsCard
                title={my("My IPD patients", "IPD patients")}
                note={who}
                rows={overview.ipd.rows}
                total={overview.ipd.total}
                now={now}
              />
            }
            right={
              <>
                <ItemsCard
                  id="surgeries-title"
                  title="Surgeries today"
                  note="in start order"
                  count={surgeriesToday}
                  countLabel={`${surgeriesToday} surgeries`}
                  list={[
                    { href: `/surgeries?tab=scheduled&from=${scheduleDay}`, label: "Scheduled" },
                    { href: `/surgeries?tab=completed&from=${scheduleDay}`, label: "Completed" },
                  ]}
                  empty="No surgery on today's list."
                  emptyIcon={<Scissors />}
                  more={{
                    count: surgeriesToday - overview.surgeries.length,
                    what: "today, on the Scheduled and Completed lists",
                  }}
                >
                  {overview.surgeries.map((s) => (
                    <ItemRow
                      key={s.id}
                      data={`surgery-${s.id}`}
                      href={`/surgeries/${s.id}`}
                      title={
                        <>
                          <span className="tnum">{fmtTime(s.scheduledAt)}</span> · {s.procedureName}
                        </>
                      }
                      detail={`${s.patientName} · ${s.uhid} · ${s.theatre ?? "Theatre not set"} · ${s.surgeonName}`}
                      aside={
                        <Badge tone={s.status === "completed" ? "done" : "info"} dot>
                          {s.status === "completed" ? "Completed" : "Scheduled"}
                        </Badge>
                      }
                    />
                  ))}
                </ItemsCard>
                <ActivityCard items={overview.activity} now={now} note={my("your patients", "all consultants")} />
              </>
            }
          />

          {/* ── Needs my action: the lists behind the strip, only those holding something ── */}
          {attention.length > 0 && (
            <DashSection id="actions-title" title={my("Needs my action", "Needs action")} note={who}>
              <div className="grid grid-cols-1 items-start gap-stack lg:grid-cols-2 2xl:grid-cols-3">
                {actions.critical.length > 0 && (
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
                )}

                {results > 0 && (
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
                )}

                {actions.awaitingNotes.length > 0 && (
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
                )}

                {actions.unsigned.length > 0 && (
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
                )}

                {actions.discharges.length > 0 && (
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
                )}
              </div>
            </DashSection>
          )}
        </>
      )}

      {analytics && (
        <>
          {/* ── Today at a glance ─────────────────────────────────────────── */}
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
                figure="calendar-today"
                label="Calendar today"
                value={glance.calendarEvents}
                note={all ? "meetings, surgery blocks, leave and rounds" : "your meetings, surgery blocks, leave and rounds · listed below"}
                href={all ? "/calendar" : `${dashHref("analytics", all)}#calendar-title`}
                icon={CalendarDays}
              />
              <GlanceTile
                figure="follow-ups-due"
                label="Follow-ups due"
                value={glance.followUpsDueToday}
                note="due today, awaiting the patient"
                href={`/follow-ups?view=week&from=${todayKey}&to=${todayKey}${fuConsultant}`}
                icon={CalendarCheck}
                extra={{
                  figure: "follow-ups-overdue",
                  text: `${glance.followUpsOverdue} overdue`,
                  href: `/follow-ups?view=overdue${fuConsultant}`,
                }}
              />
            </ul>          </DashSection>

          {/* ── My schedule ───────────────────────────────────────────────── */}
          <DashSection id="schedule-title" title={my("My schedule", "Schedule")} note={`${fmtDate(now)} · ${who}`}>
            <div className="grid grid-cols-1 items-start gap-stack lg:grid-cols-2">
              <ItemsCard
                id="calendar-title"
                title="Calendar today"
                note="all day first, then by start"
                count={glance.calendarEvents}
                countLabel={`${glance.calendarEvents} calendar events`}
                list={{ href: scopeId ? `/calendar?doctor=${scopeId}` : "/calendar", label: "Calendar" }}
                empty="Nothing on the calendar today."
                emptyIcon={<CalendarDays />}
                more={{ count: glance.calendarEvents - analytics.schedule.events.length, href: scopeId ? `/calendar?doctor=${scopeId}` : "/calendar", what: "today" }}
              >
                {analytics.schedule.events.map((e) => (
                  <ItemRow
                    key={e.id}
                    data={`calendar-event-${e.id}`}
                    href={`/calendar/${e.id}`}
                    title={
                      <>
                        <span className="tnum">{eventTimeLabel(e)}</span> · {e.title}
                      </>
                    }
                    detail={[all ? e.consultantName : null, e.location].filter(Boolean).join(" · ") || undefined}
                    aside={<EventTypeBadge type={e.type} />}
                  />
                ))}
              </ItemsCard>              <ItemsCard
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
                  count: glance.followUpsDueToday + glance.followUpsOverdue - analytics.schedule.followUps.length,
                  what: "due today or overdue, on those two lists",
                }}
              >
                {analytics.schedule.followUps.map((f) => (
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
              </ItemsCard>            </div>
          </DashSection>

          {/* ── My 30-day figures ─────────────────────────────────────────── */}
          <DashSection
            id="figures-title"
            title={my("My 30-day figures", "30-day figures")}
            note={`${fmtDate(analytics.figures.range.from)} to ${fmtDate(analytics.figures.range.to)} · ${who}`}
          >
            <ul className={cn("grid grid-cols-2 gap-[12px] xl:grid-cols-4")}>
              <FigureTile
                figure="seen-30"
                label="Patients seen"
                value={analytics.figures.seen.total}
                series={analytics.figures.seen.series}
                seriesLabel="Patients seen, daily, last 30 days"
                note="OPD visits, as Reports & MIS counts them"
                href={reports}
                icon={Users}
              />
              <FigureTile
                figure="admissions-30"
                label="Admissions"
                value={analytics.figures.admissions.total}
                series={analytics.figures.admissions.series}
                seriesLabel="Admissions, daily, last 30 days"
                note={my("admitted under you", "stays admitted")}
                href={reports}
                icon={LogIn}
              />
              <FigureTile
                figure="discharges-30"
                label="Discharges"
                value={analytics.figures.discharges.total}
                series={analytics.figures.discharges.series}
                seriesLabel="Discharges, daily, last 30 days"
                note={my("discharged under your care", "stays discharged")}
                href={reports}
                icon={DoorOpen}
              />
              <FigureTile
                figure="surgeries-30"
                label="Surgeries"
                value={analytics.figures.surgeries.total}
                series={analytics.figures.surgeries.series}
                seriesLabel="Surgeries completed, daily, last 30 days"
                note="completed, by scheduled date"
                href={`/surgeries?tab=completed&from=${analytics.figures.range.fromKey}&to=${analytics.figures.range.toKey}${surgeon}`}
                icon={Scissors}
              />
            </ul>
          </DashSection>
        </>
      )}

      <QuickAccess role={user.role} modules={modules} exclude={[DASH]} />
    </div>
  );
}
