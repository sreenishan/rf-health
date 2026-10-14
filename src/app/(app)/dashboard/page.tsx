import Link from "next/link";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import {
  CalendarCheck,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  BedDouble,
  CalendarDays,
  ClipboardList,
  DoorOpen,
  FileSearch,
  FlaskConical,
  LogIn,
  Receipt,
  ScanLine,
  Scissors,
  TestTube,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { db, appointment, consultant, encounter, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { ENCOUNTER_STATUS, STATUS_TONE, type EncounterStatus } from "@/lib/constants";
import { getHospitalBrand } from "@/lib/hospital";
import { getFollowUpCounts } from "@/lib/follow-up";
import { getSurgeryCounts } from "../surgeries/_lib/queries";
import { getBillableEncounters } from "@/lib/billing";
import { ageSex, cn, fmtTime } from "@/lib/utils";
import { PageHeader, Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { HourBars, Sparkline } from "@/components/ui/charts";
import { getAlerts, getArrivalsByHour, getTrends, TREND_DAYS, type Alert } from "./_lib/insights";
import { dayKey, resolveRange } from "../reports/_lib/range";
import { getCensus, getNewRegistrations, getOpdActivity } from "../reports/_lib/report-data";
import { labRows } from "../lab/_lib/queries";
import { radiologyRows } from "../radiology/_lib/queries";
import { getCodingWorklist } from "../mrd/_lib/data";

export const dynamic = "force-dynamic";

/**
 * Today at the hospital: the administrator's landing screen. Every figure is
 * a live read through the same queries the module screens use (Reports, Lab,
 * Radiology, Billing, Medical Records), so a number here always matches the
 * screen its card links to.
 */

const STAGE_BAR: Record<string, string> = {
  neutral: "bg-[#94a3b8]",
  info: "bg-info",
  ok: "bg-ok",
  warn: "bg-warn",
  done: "bg-done",
};

function greeting(d: Date) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage() {
  const viewer = await requirePageAccess();
  await ensureSeeded();
  const user = await getCurrentUser();

  const now = new Date();
  const range = resolveRange({ from: dayKey(now), to: dayKey(now) });

  // Still to arrive in a window: today from now, or tomorrow when today is done.
  const bookedBetween = async (from: Date, to: Date) =>
    await db
            .select({
            id: appointment.id,
            slotAt: appointment.slotAt,
            department: appointment.department,
            reason: appointment.reason,
            patientName: patient.name,
            uhid: patient.uhid,
            consultantName: consultant.name,
          })
          .from(appointment)
          .innerJoin(patient, eq(patient.id, appointment.patientId))
          .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
            .where(
              and(
                inArray(appointment.status, ["booked", "confirmed"]),
                gte(appointment.slotAt, from),
                lt(appointment.slotAt, to)
              )
            )
            .orderBy(asc(appointment.slotAt))
            .limit(6);

  // Every panel reads independently of the others, so the reads run together
  // rather than one round trip after another (only the alerts need the census).
  const [
    census,
    opd,
    newRegistrations,
    appts,
    upcomingToday,
    upcomingTomorrow,
    queue,
    admissionRequestRows,
    lab,
    rad,
    billable,
    coding,
    trends,
    arrivals,
    hospital,
    followUps,
    surgeries,
  ] = await Promise.all([
    getCensus(range),
    getOpdActivity(range),
    getNewRegistrations(range),
    // Appointments booked into today's clinic slots.
    db
      .select({ status: appointment.status, n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(and(gte(appointment.slotAt, range.from), lt(appointment.slotAt, range.end)))
      .groupBy(appointment.status),
    bookedBetween(now, range.end),
    bookedBetween(range.end, new Date(range.end.getTime() + 86_400_000)),
    // The front of today's OPD queue, in booking order.
    db
      .select({
        id: encounter.id,
        status: encounter.status,
        startedAt: encounter.startedAt,
        department: encounter.department,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(
        and(
          eq(encounter.type, "opd"),
          inArray(encounter.status, ["waiting", "vitals_done", "in_consultation"]),
          gte(encounter.startedAt, range.from),
          lt(encounter.startedAt, range.end)
        )
      )
      .orderBy(asc(encounter.startedAt))
      .limit(6),
    db.select({ n: sql<number>`count(*)::int` }).from(encounter).where(eq(encounter.status, "admission_advised")),
    // Work queues, counted exactly as each module's own screen counts them.
    labRows(),
    radiologyRows(),
    getBillableEncounters(),
    getCodingWorklist(now),
    getTrends(range.from),
    getArrivalsByHour(range.from),
    getHospitalBrand(),
    // Follow-ups still to be booked, counted exactly as the /follow-ups worklist counts them.
    getFollowUpCounts(now),
    // Surgery cases, counted exactly as the /surgeries tabs count them.
    getSurgeryCounts(now),
  ]);
  const alerts = await getAlerts(now, census.wards, viewer.role);

  const statusCount = (s: EncounterStatus) => opd.statuses.find((x) => x.status === s)?.count ?? 0;
  const waiting = statusCount("waiting") + statusCount("vitals_done");
  const inConsultation = statusCount("in_consultation");

  const apptBy = (s: string) => appts.find((a) => a.status === s)?.n ?? 0;
  // A cancelled booking no longer counts as one of today's appointments.
  const apptTotal = appts.reduce((n, a) => n + a.n, 0) - apptBy("cancelled");

  // Still to arrive today; late in the day, the first bookings of tomorrow.
  const upcomingIsTomorrow = upcomingToday.length === 0;
  const upcoming = upcomingIsTomorrow ? upcomingTomorrow : upcomingToday;

  const admissionRequests = admissionRequestRows[0]?.n ?? 0;

  // As the bench counts it: every order not yet drawn, closed visits included.
  const labToCollect = lab.filter((r) => r.stage === "ordered").length;
  const labToResult = lab.filter((r) => r.stage === "collected").length;
  const labToValidate = lab.filter((r) => r.stage === "resulted").length;
  const radToPerform = rad.filter((r) => r.order.status === "ordered").length;
  const radToReport = rad.filter((r) => r.order.status === "performed").length;
  const toBill = billable.length;
  const toCode = coding.length;

  const pending: { label: string; count: number; href: string; icon: LucideIcon }[] = [
    { label: "Admission requests", count: admissionRequests, href: "/admissions", icon: LogIn },
    { label: "Samples to collect", count: labToCollect, href: "/lab", icon: TestTube },
    { label: "Lab results to enter", count: labToResult, href: "/lab/results", icon: FlaskConical },
    { label: "Lab results to validate", count: labToValidate, href: "/lab/results", icon: FlaskConical },
    { label: "Imaging studies to perform", count: radToPerform, href: "/radiology", icon: ScanLine },
    { label: "Imaging reports to write", count: radToReport, href: "/radiology", icon: ScanLine },
    { label: "Encounters to bill", count: toBill, href: "/billing", icon: Receipt },
    { label: "Records to code", count: toCode, href: "/mrd", icon: FileSearch },
    { label: "Follow-ups overdue", count: followUps.overdue, href: "/follow-ups?view=overdue", icon: CalendarCheck },
    { label: "Follow-ups due this week", count: followUps.dueThisWeek, href: "/follow-ups?view=week", icon: CalendarCheck },
    { label: "Surgeries awaiting review", count: surgeries.awaitingReview, href: "/surgeries", icon: Scissors },
    { label: "Surgeries ready to schedule", count: surgeries.readyToSchedule, href: "/surgeries?tab=ready", icon: Scissors },
    { label: "Surgeries today", count: surgeries.today, href: `/surgeries?tab=scheduled&from=${dayKey(now)}&to=${dayKey(now)}`, icon: Scissors },
  ];


  const stages = opd.statuses.filter((s) => s.count > 0);
  const firstName = user?.name ?? "";

  return (
    <>
      <PageHeader
        title={`${greeting(now)}${firstName ? `, ${firstName}` : ""}`}
        subtitle={
          <>
            {hospital.name} · Today&apos;s hospital overview ·{" "}
            {now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </>
        }
        actions={
          <>
            <Link href="/reports" className={buttonVariants({ variant: "secondary" })}>
              Reports &amp; MIS
            </Link>
            <Link href="/patients/new" className={buttonVariants()}>
              <UserPlus size={15} strokeWidth={2} />
              Register Patient
            </Link>
          </>
        }
      />

      <AlertsPanel alerts={alerts} now={now} />

      {/* ── Today in figures ─────────────────────────────────────────────── */}
      <section aria-label="Today in figures" className="mb-[20px] grid grid-cols-2 gap-[12px] md:grid-cols-3 2xl:grid-cols-6">
        <StatCard
          icon={Users}
          label="Patients Today"
          value={opd.total}
          context={`${newRegistrations} new ${newRegistrations === 1 ? "registration" : "registrations"}`}
          href="/opd"
          trend={trends.opd}
        />
        <StatCard
          icon={CalendarDays}
          label="Appointments"
          value={apptTotal}
          context={`${apptBy("arrived") + apptBy("seen")} arrived · ${apptBy("booked") + apptBy("confirmed")} to come${apptBy("no_show") ? ` · ${apptBy("no_show")} no-show` : ""}`}
          href="/appointments"
          trend={trends.appointments}
        />
        <StatCard
          icon={ClipboardList}
          label="OPD Queue"
          value={waiting}
          context={`waiting · ${inConsultation} in consultation`}
          href="/opd"
          tone={waiting > 0 ? "warn" : undefined}
        />
        <StatCard
          icon={LogIn}
          label="Admissions"
          value={census.admissionsToday}
          context={`${admissionRequests} ${admissionRequests === 1 ? "request" : "requests"} pending`}
          href="/admissions"
          trend={trends.admissions}
        />
        <StatCard
          icon={DoorOpen}
          label="Discharges"
          value={census.dischargesToday}
          context={`${census.inpatientsNow} inpatients now`}
          href="/beds"
          trend={trends.discharges}
        />
        <StatCard
          icon={BedDouble}
          label="Available Beds"
          value={census.beds.vacant}
          context={`of ${census.beds.total} · ${Math.round(census.beds.percent)}% occupied`}
          href="/beds"
          tone={census.beds.vacant === 0 ? "critical" : "ok"}
        />
      </section>

      {/* ── Today's operations ───────────────────────────────────────────── */}
      <div className="grid grid-cols-12 items-start gap-[20px]">
        <Panel
          className="col-span-12 xl:col-span-7"
          bodyClassName="p-0"
          title={<SectionTitle title="OPD Queue" note={`${opd.total} visits today`} />}
          actions={<PanelLink href="/opd">Open queue</PanelLink>}
        >
          {opd.total > 0 && (
            <div className="border-b border-line px-[20px] py-[14px]">
              <div className="flex h-[8px] overflow-hidden rounded-full bg-surface-2" aria-hidden>
                {stages.map((s) => (
                  <span
                    key={s.status}
                    className={STAGE_BAR[STATUS_TONE[s.status] ?? "neutral"]}
                    style={{ width: `${(s.count / opd.total) * 100}%` }}
                  />
                ))}
              </div>
              <ul className="mt-[10px] flex flex-wrap gap-x-[16px] gap-y-[4px] text-[12.5px] text-ink-3">
                {stages.map((s) => (
                  <li key={s.status} className="flex items-center gap-[6px]">
                    <span className={cn("h-[8px] w-[8px] rounded-full", STAGE_BAR[STATUS_TONE[s.status] ?? "neutral"])} />
                    {ENCOUNTER_STATUS[s.status]}
                    <span className="font-semibold text-ink tnum">{s.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {opd.total > 0 && (
            <div className="border-b border-line px-[20px] pb-[12px] pt-[30px]">
              <HourBars hours={arrivals} currentHour={now.getHours()} />
            </div>
          )}
          {queue.length === 0 ? (
            <Quiet>No one is waiting in OPD right now.</Quiet>
          ) : (
            <Table density="compact">
              <THead>
                <tr>
                  <TH>Patient</TH>
                  <TH>Department</TH>
                  <TH>Consultant</TH>
                  <TH>Booked</TH>
                  <TH>Status</TH>
                </tr>
              </THead>
              <TBody>
                {queue.map((q) => (
                  <TR key={q.id}>
                    <TD className="py-[6px]">
                      <Link href={`/patients/${q.patientId}`} className="font-semibold text-ink hover:text-accent">
                        {q.patientName}
                      </Link>
                      <span className="block font-mono text-[11.5px] text-ink-3">
                        {q.uhid} · {ageSex(q.age, q.sex)}
                      </span>
                    </TD>
                    <TD className="text-ink-2">{q.department}</TD>
                    <TD className="whitespace-nowrap text-ink-2">{q.consultantName}</TD>
                    <TD className="whitespace-nowrap tnum text-ink-2">{fmtTime(q.startedAt)}</TD>
                    <TD>
                      <StatusBadge status={q.status} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-5"
          bodyClassName="px-[20px] py-[8px]"
          title={
            <SectionTitle
              title="Bed Availability"
              note={`${census.beds.occupied} of ${census.beds.total} occupied`}
            />
          }
          actions={<PanelLink href="/beds">Bed board</PanelLink>}
        >
          <ul className="divide-y divide-line">
            {census.wards.map((w) => (
              <li key={w.id} className="py-[12px]">
                <div className="flex items-baseline justify-between gap-[12px]">
                  <span className="text-[13.5px] font-medium text-ink">{w.name}</span>
                  <span className="text-[12.5px] text-ink-3 tnum">
                    <span className={cn("font-semibold", w.vacant === 0 ? "text-critical" : "text-ok")}>
                      {w.vacant} free
                    </span>{" "}
                    · {w.occupied}/{w.total}
                  </span>
                </div>
                <div
                  className="mt-[8px] h-[6px] overflow-hidden rounded-full bg-surface-2"
                  role="meter"
                  aria-label={`${w.name} occupancy`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(w.percent)}
                >
                  <span className="block h-full rounded-full bg-info" style={{ width: `${w.percent}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-7"
          bodyClassName="p-0"
          title={
            <SectionTitle
              title="Upcoming Appointments"
              note={upcomingIsTomorrow ? "none left today · first bookings tomorrow" : "still to arrive today"}
            />
          }
          actions={<PanelLink href="/appointments">Appointments</PanelLink>}
        >
          {upcoming.length === 0 ? (
            <Quiet>No booked appointments today or tomorrow.</Quiet>
          ) : (
            <ul className="divide-y divide-line">
              {upcoming.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/appointments/${a.id}`}
                    className="flex items-center gap-[16px] px-[20px] py-[12px] hover:bg-surface-3"
                  >
                    <span className="w-[64px] shrink-0 text-[13px] font-semibold text-ink tnum">
                      {fmtTime(a.slotAt)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium text-ink">{a.patientName}</span>
                      <span className="block truncate text-[12px] text-ink-3">
                        {a.reason ?? "Reason not recorded"}
                      </span>
                    </span>
                    <span className="hidden min-w-0 text-right sm:block">
                      <span className="block truncate text-[13px] text-ink-2">{a.consultantName}</span>
                      <span className="block truncate text-[12px] text-ink-3">{a.department}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          className="col-span-12 xl:col-span-5"
          bodyClassName="p-0"
          title={<SectionTitle title="Pending Work" note="across departments" />}
        >
          <ul className="divide-y divide-line">
            {pending.map(({ label, count, href, icon: Icon }) => (
              <li key={label}>
                <Link href={href} className="group flex items-center gap-[12px] px-[20px] py-[11px] hover:bg-surface-3">
                  <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-line bg-surface-3 text-ink-3">
                    <Icon size={15} strokeWidth={1.75} />
                  </span>
                  <span className="flex-1 text-[13.5px] text-ink">{label}</span>
                  <span
                    className={cn(
                      "min-w-[32px] rounded-[6px] border px-[8px] py-[1px] text-center text-[12.5px] font-semibold tnum",
                      count > 0
                        ? "border-warn-border bg-warn-soft text-warn"
                        : "border-line bg-surface-3 text-ink-3"
                    )}
                  >
                    {count}
                  </span>
                  <ArrowRight
                    size={14}
                    strokeWidth={2}
                    className="text-line-2 transition-transform duration-150 group-hover:translate-x-[2px] group-hover:text-accent"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  context,
  href,
  tone,
  trend,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  context: string;
  href: string;
  tone?: "ok" | "warn" | "critical";
  /** Daily counts for the last TREND_DAYS days, today last. */
  trend?: number[];
}) {
  return (
    <Link
      href={href}
      className="group rounded-[12px] border border-line bg-white px-[16px] py-[14px] shadow-[var(--shadow-card)] hover:border-accent-border"
    >
      <div className="flex items-center justify-between gap-[8px]">
        <span className="microlabel">{label}</span>
        <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[8px] bg-surface-3 text-ink-3 group-hover:bg-accent-soft group-hover:text-accent">
          <Icon size={15} strokeWidth={1.75} />
        </span>
      </div>
      <div className="mt-[6px] flex items-end justify-between gap-[10px]">
        <div
          className={cn(
            "text-[26px] font-semibold leading-none tracking-[-0.02em] tnum",
            tone === "critical" ? "text-critical" : tone === "ok" ? "text-ok" : "text-ink"
          )}
        >
          {value}
        </div>
        {trend && (
          <div className="w-[76px] shrink-0 text-accent/80" title={`Last ${TREND_DAYS} days`}>
            <Sparkline values={trend} label={`${label}, last ${TREND_DAYS} days`} />
          </div>
        )}
      </div>
      <p className="mt-[8px] text-[12.5px] text-ink-3 sm:truncate">{context}</p>
    </Link>
  );
}

function SectionTitle({ title, note }: { title: string; note?: string }) {
  return (
    <div className="flex items-baseline gap-[8px]">
      <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
      {note && <span className="text-[12.5px] text-ink-3">{note}</span>}
    </div>
  );
}

function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-[4px] rounded-[6px] px-[8px] py-[4px] text-[12.5px] font-medium text-accent hover:bg-accent-soft"
    >
      {children}
      <ArrowRight size={13} strokeWidth={2} />
    </Link>
  )
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-[20px] py-[28px] text-center text-[13px] text-ink-3">{children}</p>;
}

/**
 * What needs someone now. Critical items first, each linking to the screen
 * where it is resolved. With nothing to flag, a single calm line says so.
 */
function AlertsPanel({ alerts, now }: { alerts: Alert[]; now: Date }) {
  if (alerts.length === 0) {
    return (
      <p className="mb-[20px] flex items-center gap-[10px] rounded-[12px] border border-ok-border bg-ok-soft px-[16px] py-[11px] text-[13px] text-ok">
        <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
        <span className="font-semibold">All clear.</span>
        <span className="text-ink-2">No critical results, overdue vitals, full wards or beds waiting on housekeeping.</span>
      </p>
    );
  }
  const critical = alerts.filter((a) => a.severity === "critical").length;
  return (
    <section aria-labelledby="alerts-title" className="mb-[20px] overflow-hidden rounded-[12px] border border-line bg-white shadow-[var(--shadow-card)]">
      <header className="flex items-center gap-[10px] border-b border-line px-[20px] py-[12px]">
        <span className="relative flex h-[10px] w-[10px]" aria-hidden>
          <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden", critical ? "bg-critical" : "bg-warn")} />
          <span className={cn("relative inline-flex h-[10px] w-[10px] rounded-full", critical ? "bg-critical" : "bg-warn")} />
        </span>
        <h2 id="alerts-title" className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
          Needs Attention
        </h2>
        <span className="text-[12.5px] text-ink-3">
          {critical > 0 && <span className="font-semibold text-critical">{critical} critical</span>}
          {critical > 0 && alerts.length > critical && " · "}
          {alerts.length > critical && `${alerts.length - critical} to follow up`}
        </span>
      </header>
      <ul className="grid md:grid-cols-2">
        {alerts.map((a, i) => {
          const Icon = a.severity === "critical" ? AlertOctagon : AlertTriangle;
          return (
            <li key={a.key} className={cn("border-line", i > 0 && "border-t", i === 1 && "md:border-t-0", i % 2 === 1 && "md:border-l")}>
              <Link href={a.href} className="group flex items-start gap-[12px] px-[20px] py-[12px] hover:bg-surface-3">
                <span
                  className={cn(
                    "mt-[1px] flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[8px] border",
                    a.severity === "critical" ? "border-critical-border bg-critical-soft text-critical" : "border-warn-border bg-warn-soft text-warn"
                  )}
                >
                  <Icon size={15} strokeWidth={2} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  {/* Wraps rather than truncates: the patient's name must stay readable on a phone. */}
                  <span className="block break-words text-[13.5px] font-semibold text-ink">
                    <span className="sr-only">{a.severity === "critical" ? "Critical: " : "Follow up: "}</span>
                    {a.title}
                  </span>
                  <span className="block text-[12.5px] text-ink-3 sm:truncate">{a.detail}</span>
                </span>
                {a.at && <span className="hidden shrink-0 pt-[2px] text-[12px] text-ink-3 tnum sm:block">{ago(now, a.at)}</span>}
                <ArrowRight size={14} strokeWidth={2} className="mt-[4px] hidden shrink-0 text-line-2 group-hover:text-accent sm:block" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ago(now: Date, then: Date) {
  const m = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}
