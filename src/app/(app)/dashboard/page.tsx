import Link from "next/link";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { UserPlus } from "lucide-react";
import { db, appointment, consultant, encounter, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { getHospitalBrand } from "@/lib/hospital";
import { getFollowUpCounts } from "@/lib/follow-up";
import { getBillableEncounters } from "@/lib/billing";
import { getSpecialties, specialtyRank } from "@/lib/specialties";
import { fmtTime } from "@/lib/utils";
import { PageHeader } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import { addDays, dayKey, previousRange, startOfDay } from "../reports/_lib/range";
import { getMovement, getNewRegistrations, getOpdActivity, getRevenue } from "../reports/_lib/report-data";
import { boardTotals, loadBedBoard } from "../beds/board-data";
import { countPending } from "../beds/board-ui";
import { labRows } from "../lab/_lib/queries";
import { radiologyRows } from "../radiology/_lib/queries";
import { codingBacklog } from "../mrd/_lib/data";
import { countSurgeries, getSurgeryCounts, getTodaysSurgeries } from "../surgeries/_lib/queries";
import { todaysOpdVisits } from "../opd/_lib/queue";
import { casualtyBoard } from "../emergency/_lib/board";
import { attentionRows, getAlertFacts, getAppointmentCounts, getTrends } from "./_lib/insights";
import { dashboardPresets, dashboardRange, datesText, reportsHref } from "./_lib/period";
import { AttentionPanel } from "./_components/attention";
import { NowStrip } from "./_components/now-strip";
import { WorkQueues, workQueueGroups } from "./_components/work-queues";
import { ActivitySection } from "./_components/activity";
import { OpdToday } from "./_components/opd-today";
import { SpecialtyTable } from "./_components/specialty-table";
import { CriticalPanel } from "./_components/critical-panel";
import { BedsPanel } from "./_components/beds-panel";
import { TheatrePanel } from "./_components/theatre-panel";

export const dynamic = "force-dynamic";

/**
 * The administrator's landing screen.
 *
 * Two kinds of figure, never mixed: what stands right now (beds, requests,
 * queues, today's theatre list, critical results of the last 48 hours) and
 * what happened in a period (Activity, Activity by specialty), which the
 * administrator chooses with the same `?from=&to=` Reports & MIS reads and
 * which defaults to today.
 *
 * Every figure is read through the function the owning screen uses (Reports,
 * the bed board, OPD, Lab, Radiology, Billing, Medical Records, Surgeries,
 * Follow-ups, Casualty), so a number here is the number on the screen it
 * opens. Every read is independent, so they all run together in one round.
 */

function greeting(d: Date) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  await requirePageAccess();
  await ensureSeeded();
  const user = await getCurrentUser();

  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const todayKey = dayKey(today);
  const { range, capped, requested } = dashboardRange(await searchParams, now);
  const prev = previousRange(range);
  const presets = dashboardPresets(now);

  // One day: the week ending on it, so the last point is the tile. Longer: one point per day, summing to the tile.
  const trendFrom = range.days === 1 ? addDays(range.from, -6) : range.from;
  const trendDays = range.days === 1 ? 7 : range.days;

  const surgeriesInRange = countSurgeries({ from: range.from, to: range.to });
  const surgeriesToday = range.isToday ? surgeriesInRange : countSurgeries({ from: today, to: today });

  const [
    census,
    prevCensus,
    opd,
    prevOpd,
    registrations,
    prevRegistrations,
    appts,
    prevAppts,
    revenue,
    surgeryRange,
    surgeryPrev,
    surgeryToday,
    surgeryCounts,
    theatreList,
    opdVisits,
    upcoming,
    admissionRequestRows,
    board,
    facts,
    lab,
    rad,
    billable,
    coding,
    followUps,
    trends,
    specialties,
    rank,
    hospital,
    casualty,
  ] = await Promise.all([
    // Census movement only (admissions, discharges, mean stay): every bed figure comes from the bed board.
    getMovement(range),
    getMovement(prev),
    getOpdActivity(range),
    getOpdActivity(prev),
    getNewRegistrations(range),
    getNewRegistrations(prev),
    getAppointmentCounts(range),
    getAppointmentCounts(prev),
    getRevenue(range),
    surgeriesInRange,
    countSurgeries({ from: prev.from, to: prev.to }),
    surgeriesToday,
    // Counted exactly as the /surgeries tabs count them, with no filter.
    getSurgeryCounts(now),
    getTodaysSurgeries(now, 8),
    // The OPD queue screen's own read of today's bookings.
    todaysOpdVisits(now),
    // Still to arrive: the rest of today and all of tomorrow.
    db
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
          gte(appointment.slotAt, now),
          lt(appointment.slotAt, addDays(today, 2))
        )
      )
      .orderBy(asc(appointment.slotAt))
      .limit(6),
    db.select({ n: sql<number>`count(*)::int` }).from(encounter).where(eq(encounter.status, "admission_advised")),
    // The bed board's own read, once: Right now, Bed availability, full wards and the specialty tally.
    loadBedBoard(),
    getAlertFacts(now),
    // Work queues, counted exactly as each module's own screen counts them.
    labRows(),
    radiologyRows(),
    getBillableEncounters(),
    codingBacklog(),
    getFollowUpCounts(now),
    getTrends(trendFrom, trendDays),
    getSpecialties({ activeOnly: true }),
    specialtyRank(),
    getHospitalBrand(),
    // Today's arrivals and earlier ones still to be seen (HMIS-005): the board's own read.
    casualtyBoard(now),
  ]);

  /* ── Right now ─────────────────────────────────────────────────────────── */
  const totals = boardTotals(board);
  const pending = board.reduce((n, w) => n + countPending(w.beds), 0);
  const admissionRequests = admissionRequestRows[0]?.n ?? 0;
  const opdCount = (s: string) => opdVisits.filter((v) => v.status === s).length;
  const theatreHref = `/surgeries?tab=scheduled&from=${todayKey}&to=${todayKey}`;
  const casualtyWaiting = casualty.filter((r) => r.waiting);
  const redWaiting = casualtyWaiting.filter((r) => r.level === "red");
  const longestRed = redWaiting.reduce((m, r) => Math.max(m, r.minutes), 0);

  /* ── Activity by specialty: who is in a bed now, by the occupant's department ── */
  const inBeds = new Map<string, number>();
  for (const w of board)
    for (const b of w.beds)
      if (b.occupant) inBeds.set(b.occupant.department, (inBeds.get(b.occupant.department) ?? 0) + 1);

  // A hospital with no surgical specialty and nothing on the list has no theatre to show.
  const showTheatre =
    specialties.some((s) => s.performsSurgery) || theatreList.length > 0 || surgeryCounts.upcoming7 > 0;

  const firstName = user?.name ?? "";

  return (
    <>
      <PageHeader
        title={`${greeting(now)}${firstName ? `, ${firstName}` : ""}`}
        subtitle={
          <>
            {hospital.name} ·{" "}
            <span className="whitespace-nowrap">
              {now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </span>{" "}
            · <span className="whitespace-nowrap">as of {fmtTime(now)}</span>
          </>
        }
        actions={
          <>
            <Link href={reportsHref(range)} className={buttonVariants({ variant: "secondary" })}>
              Reports &amp; MIS
            </Link>
            <Link href="/patients/new" className={buttonVariants()}>
              <UserPlus size={15} strokeWidth={2} aria-hidden />
              Register Patient
            </Link>
          </>
        }
      />

      <AttentionPanel
        rows={attentionRows(facts, board, now, { redWaiting: redWaiting.length, longestRed })}
      />

      <NowStrip
        now={now}
        data={{
          beds: { ...totals, pending },
          admissionRequests,
          opd: {
            waiting: opdCount("waiting"),
            vitalsDone: opdCount("vitals_done"),
            inConsultation: opdCount("in_consultation"),
          },
          theatre: { scheduled: surgeryToday.scheduled, completed: surgeryToday.completed, href: theatreHref },
          casualty: { waiting: casualtyWaiting.length, red: redWaiting.length },
        }}
      />

      <WorkQueues
        groups={workQueueGroups(
          { lab, rad, admissionRequests, surgeries: surgeryCounts, followUps, billable, coding },
          now
        )}
      />

      <ActivitySection
        range={range}
        prev={prev}
        requested={requested}
        capped={capped}
        presets={presets}
        now={now}
        opd={opd}
        prevOpd={prevOpd}
        registrations={registrations}
        prevRegistrations={prevRegistrations}
        appts={appts}
        prevAppts={prevAppts}
        census={census}
        prevCensus={prevCensus}
        surgeriesCompleted={surgeryRange.completed}
        prevSurgeriesCompleted={surgeryPrev.completed}
        trends={trends}
        revenue={revenue}
      />

      {/* Two stacks that grow independently: no row pairs a short panel with a tall one.
          OPD today alone is about as tall as the four panels beside it. Activity by specialty
          heads the right stack, so on a wide screen the other period figure sits just under
          Activity; on a phone the order is the same, OPD today first. */}
      <div className="grid grid-cols-1 items-start gap-[20px] xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-[20px]">
          <OpdToday visits={opdVisits} upcoming={upcoming} now={now} tomorrowStart={tomorrow} />
        </div>
        <div className="flex min-w-0 flex-col gap-[20px]">
          <SpecialtyTable
            departments={opd.departments}
            prevDepartments={prevOpd.departments}
            opdTotal={opd.total}
            prevOpdTotal={prevOpd.total}
            inBeds={inBeds}
            occupied={totals.occupied}
            activeSpecialties={specialties.map((s) => s.name)}
            rank={rank}
            dates={datesText(range)}
            reports={reportsHref(range)}
          />
          <CriticalPanel orders={facts.critical} now={now} />
          <BedsPanel wards={board} totals={totals} />
          {showTheatre && (
            <TheatrePanel
              rows={theatreList}
              scheduled={surgeryToday.scheduled}
              completed={surgeryToday.completed}
              upcoming7={surgeryCounts.upcoming7}
              href={theatreHref}
              nextWeekHref={`/surgeries?tab=scheduled&from=${dayKey(tomorrow)}&to=${dayKey(addDays(tomorrow, 6))}`}
            />
          )}
        </div>
      </div>
    </>
  );
}
