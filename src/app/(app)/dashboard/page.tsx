import { eq, sql } from "drizzle-orm";
import { BedDouble, IndianRupee, Scissors, Stethoscope } from "lucide-react";
import { db, encounter } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { requirePageAccess } from "@/lib/auth";
import { modulesOf } from "@/lib/modules";
import { collections, collectionsFilter } from "@/lib/payments-data";
import { dayBounds } from "@/lib/scheduling";
import { inr } from "@/lib/money";
import { recentActivity } from "@/lib/recent-activity";
import { getHospitalBrand } from "@/lib/hospital";
import { getFollowUpCounts } from "@/lib/follow-up";
import { getBillableEncounters } from "@/lib/billing";
import { getSpecialties, specialtyRank } from "@/lib/specialties";
import {
  ActivityCard,
  AttentionStrip,
  DashboardBanner,
  DashboardTabs,
  KpiCard,
  KpiGrid,
  OverviewColumns,
  QuickAccess,
} from "@/components/dashboard-kit";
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
import { attentionRows, getAlertFacts, getTrends } from "./_lib/insights";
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
 * The administrator's landing screen (minimal layout, owner request 24 Nov 2026).
 *
 *   Banner          role, "Hospital Dashboard", the hospital, a live clock
 *   Four cards      OPD today, Bed occupancy, Surgeries today, Collections today
 *   Needs attention what Needs Attention flags (critical results, red casualty
 *                   cases waiting, full wards, overdue vitals, beds waiting on
 *                   housekeeping): one compact line, only while any is
 *                   flagged, each a link to the screen where it is dealt with
 *   Overview        Bed availability | Theatre today, Critical results (while
 *                   any), Recent activity; then Needs Attention in full (the
 *                   longest waits behind "Show"), while anything is flagged
 *   Analytics       Right now, Work queues, Activity (the period), OPD today,
 *                   Activity by specialty: unchanged in what they count
 *   Quick access    the screens this login may open (navFor, canAccess)
 *
 * The tab is `?tab=analytics`; a period (`?from=&to=`, which the Activity
 * section's own control sets) opens Analytics too, so its links and bookmarks
 * keep landing on Activity.
 *
 * Two kinds of figure, never mixed: what stands right now (beds, requests,
 * queues, today's theatre list, critical results of the last 48 hours) and
 * what happened in a period (Activity, Activity by specialty), which the
 * administrator chooses with the same `?from=&to=` Reports & MIS reads and
 * which defaults to today.
 *
 * Every figure is read through the function the owning screen uses (Reports,
 * the bed board, OPD, Lab, Radiology, Billing, Collections, Medical Records,
 * Surgeries, Follow-ups, Casualty), so a number here is the number on the
 * screen it opens. Every read is independent, so they all run together in one
 * round.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[]; tab?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();

  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const todayKey = dayKey(today);
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab: "overview" | "analytics" = one(sp.tab) === "analytics" || !!one(sp.from) || !!one(sp.to) ? "analytics" : "overview";
  const { range, capped, requested } = dashboardRange(sp, now);
  const prev = previousRange(range);
  const presets = dashboardPresets(now);
  // Collections today: the Collections screen's own day (no date asked for) and its own read.
  const { start: dayStart, end: dayEnd } = dayBounds(collectionsFilter({}).day);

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
    revenue,
    surgeryRange,
    surgeryPrev,
    surgeryToday,
    surgeryCounts,
    theatreList,
    opdVisits,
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
    takings,
    activity,
    modules,
  ] = await Promise.all([
    // Census movement only (admissions, discharges, mean stay): every bed figure comes from the bed board.
    getMovement(range),
    getMovement(prev),
    getOpdActivity(range),
    getOpdActivity(prev),
    getNewRegistrations(range),
    getNewRegistrations(prev),
    getRevenue(range),
    surgeriesInRange,
    countSurgeries({ from: prev.from, to: prev.to }),
    surgeriesToday,
    // Counted exactly as the /surgeries tabs count them, with no filter.
    getSurgeryCounts(now),
    getTodaysSurgeries(now, 8),
    // The OPD queue screen's own read of today's bookings.
    todaysOpdVisits(now),
    db.select({ n: sql<number>`count(*)::int` }).from(encounter).where(eq(encounter.status, "admission_advised")),
    // The bed board's own read, once: the cards, Right now, Bed availability, full wards and the specialty tally.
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
    // The day's receipts, cancellations and refunds, every cashier: the Collections screen's read.
    collections(dayStart, dayEnd, null),
    recentActivity(now, null),
    modulesOf(user),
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
  const attention = attentionRows(facts, board, now, { redWaiting: redWaiting.length, longestRed });

  /* ── The cards ─────────────────────────────────────────────────────────── */
  // OPD: still in the queue (waiting, vitals done, in consultation), as OPD today counts it; the rest are seen.
  const opdOpen = opdCount("waiting") + opdCount("vitals_done") + opdCount("in_consultation");
  const opdSeen = opdVisits.length - opdOpen;
  const surgeriesOnList = surgeryToday.scheduled + surgeryToday.completed;
  const reversed = takings.total.cancelled + takings.total.refunded;

  /* ── Activity by specialty: who is in a bed now, by the occupant's department ── */
  const inBeds = new Map<string, number>();
  for (const w of board)
    for (const b of w.beds)
      if (b.occupant) inBeds.set(b.occupant.department, (inBeds.get(b.occupant.department) ?? 0) + 1);

  // A hospital with no surgical specialty and nothing on the list has no theatre to show.
  const showTheatre =
    specialties.some((s) => s.performsSurgery) || theatreList.length > 0 || surgeryCounts.upcoming7 > 0;

  // The Analytics tab keeps a chosen period.
  const period = one(sp.from) || one(sp.to) ? `&from=${range.fromKey}&to=${range.toKey}` : "";

  return (
    <div className="@container/dash flex min-w-0 flex-col gap-section *:mb-0">
      <DashboardBanner role="Administrator" title="Hospital Dashboard" subtitle={hospital.name} now={now} />

      {/* ── The four cards ────────────────────────────────────────────────── */}
      <KpiGrid label="Today">
        <KpiCard
          kpi="opd"
          href="/opd"
          icon={Stethoscope}
          value={opdVisits.length.toLocaleString("en-IN")}
          unit={opdVisits.length === 1 ? "patient" : "patients"}
          label="OPD today"
          detail={
            <>
              <span data-kpi-part="opd-seen" className="tnum">{opdSeen}</span> seen ·{" "}
              <span data-kpi-part="opd-open" className="tnum">{opdOpen}</span> in the queue
            </>
          }
        />
        <KpiCard
          kpi="beds"
          href="/beds"
          icon={BedDouble}
          value={totals.occupied.toLocaleString("en-IN")}
          unit={`of ${totals.total.toLocaleString("en-IN")} beds`}
          label="Bed occupancy"
          tone={totals.percent >= 90 ? "warn" : "ok"}
          detail={
            <>
              <span data-kpi-part="beds-percent" className="tnum">{totals.percent}%</span> occupied ·{" "}
              <span data-kpi-part="beds-free" className="tnum">{totals.vacant}</span> free
            </>
          }
        />
        <KpiCard
          kpi="surgeries"
          href={theatreHref}
          icon={Scissors}
          value={surgeriesOnList.toLocaleString("en-IN")}
          unit="scheduled"
          label="Surgeries today"
          tone="done"
          detail={
            <>
              <span data-kpi-part="surgeries-remaining" className="tnum">{surgeryToday.scheduled}</span> remaining ·{" "}
              <span data-kpi-part="surgeries-completed" className="tnum">{surgeryToday.completed}</span> completed
            </>
          }
        />
        <KpiCard
          kpi="collections"
          href="/billing/collections"
          icon={IndianRupee}
          value={inr(takings.total.net)}
          unit="net"
          label="Collections today"
          tone="info"
          detail={
            <>
              <span data-kpi-part="collections-received" className="tnum">{inr(takings.total.received)}</span> received
              {reversed > 0 && (
                <>
                  {" · "}
                  <span data-kpi-part="collections-reversed" className="tnum">{inr(reversed)}</span> cancelled or refunded
                </>
              )}
            </>
          }
        />
      </KpiGrid>

      <AttentionStrip
        items={attention.map((r) => ({
          key: r.key,
          text: r.title,
          href: r.href,
          tone: r.severity === "critical" ? ("critical" as const) : ("warn" as const),
        }))}
      />

      <DashboardTabs
        overviewHref="/dashboard"
        analyticsHref={`/dashboard?tab=analytics${period}`}
        analyticsLabel="Analytics"
        current={tab}
      />

      {tab === "overview" ? (
        <>
          <OverviewColumns
            left={<BedsPanel wards={board} totals={totals} />}
            right={
              <>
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
                {facts.critical.length > 0 && <CriticalPanel orders={facts.critical} now={now} />}
                <ActivityCard items={activity} now={now} note="hospital-wide" />
              </>
            }
          />
          {/* The strip's items in full, with the longest waits behind "Show": only while anything is flagged. */}
          {attention.length > 0 && <AttentionPanel rows={attention} />}
        </>
      ) : (
        <>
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
            census={census}
            prevCensus={prevCensus}
            surgeriesCompleted={surgeryRange.completed}
            prevSurgeriesCompleted={surgeryPrev.completed}
            trends={trends}
            revenue={revenue}
          />

          {/* Two stacks that grow independently: OPD today beside Activity by specialty. */}
          <div className="grid grid-cols-1 items-start gap-stack @dash-lg/dash:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <div className="flex min-w-0 flex-col gap-stack">
              <OpdToday visits={opdVisits} now={now} />
            </div>
            <div className="flex min-w-0 flex-col gap-stack">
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
            </div>
          </div>
        </>
      )}

      <QuickAccess role={user.role} modules={modules} exclude={["/dashboard"]} />
    </div>
  );
}
