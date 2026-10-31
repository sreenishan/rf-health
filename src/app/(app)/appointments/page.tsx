import { and, asc, eq, gte, lt } from "drizzle-orm";
import { appointment, consultant, db, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { SLOT_TIMES } from "@/lib/constants";
import { getSpecialties, specialtyRank } from "@/lib/specialties";
import { fmtDate } from "@/lib/utils";
import {
  ARRIVED,
  AWAITING,
  CANCELLED,
  CONFIRMED,
  HOLDS_SLOT,
  NO_SHOW,
  SEEN,
  addDays,
  dayBounds,
  isoDate,
  parseIsoDate,
  slotKey,
  slotLabel,
  type AppointmentStatus,
} from "./_lib/scheduling";
import { ListView } from "./_lib/list-view";
import { AppointmentsToolbar, ViewToggle } from "./_components/toolbar";
import { DaySummary, JustBookedNotice, WeekSummary } from "./_components/summary";
import { CancelledPanel, DayGrid, type Booking } from "./_components/day-grid";
import { WeekGrid, emptyWeekCell, type WeekCell } from "./_components/week-grid";
import { DepartmentFilter } from "./_components/day/department-filter";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The Appointments screen: data loading and composition only. The parts are
 * in ./_components (toolbar, summary, day-grid, week-grid) and ./_lib
 * (list-view, scheduling-ui); the layout notes are in day-grid.tsx.
 *
 * `?view=week` turns the same data into the seven days from the chosen date:
 * consultants down, days across, each cell how full that clinic is. A rolling
 * week rather than Monday to Sunday, because a booking desk looks ahead from
 * today, not back to the start of the calendar week.
 *
 * `?dept=` (a department's name) narrows the Day view's board, the timetable
 * and the By consultant agenda, to that department's consultants, so a day
 * with many doctors can be read without a sideways scroll. A read of the URL
 * only: the page summary, the header's facts and the cancelled list stay the
 * whole day's, and an unknown name shows every department, as with no filter.
 */
export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; booked?: string; view?: string; range?: string; status?: string; dept?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Doctors read the schedule; only the roles bookAppointment accepts book.
  const canBook = canAct(user.role, "bookAppointment") && canAccess(user.role, "/appointments/new");
  const { date, booked, view, range, status, dept } = await searchParams;
  if (view === "week") return <WeekView date={date} canBook={canBook} />;
  if (view === "list") {
    await ensureSeeded();
    return <ListView date={date} range={range} status={status} canBook={canBook} toggle={<ViewToggle view="list" iso={date ?? isoDate(new Date())} />} />;
  }

  const today = new Date();
  const day = parseIsoDate(date, today);
  const iso = isoDate(day);
  const { start, end } = dayBounds(day);
  const justBookedId = Number(booked);

  // Columns follow the specialty master's order, then the consultant's name,
  // so the same doctor sits in the same column every day of the week.
  const deptRank = await specialtyRank();
  // Open slots are booking links only for consultants in an active specialty;
  // a deactivated one keeps its column and its bookings but takes no new ones.
  const offered = new Set((await getSpecialties({ activeOnly: true })).map((s) => s.name));
  const allDoctors = (await db
      .select()
      .from(consultant)
      .orderBy(asc(consultant.name)))
    .sort(
      (a, b) =>
        deptRank(a.department) - deptRank(b.department) || a.name.localeCompare(b.name)
    );
  // The day's departments in column order, and the one the board is narrowed
  // to (none, the whole board, when `dept` names no department on it).
  const departments = [...new Set(allDoctors.map((c) => c.department))];
  const shownDept = dept && departments.includes(dept) ? dept : undefined;
  const doctors = shownDept ? allDoctors.filter((c) => c.department === shownDept) : allDoctors;
  const shownIds = new Set(doctors.map((c) => c.id));
  const shown = (consultantId: number) => shownIds.has(consultantId);

  const rows = await db
      .select({
        id: appointment.id,
        consultantId: appointment.consultantId,
        slotAt: appointment.slotAt,
        status: appointment.status,
        reason: appointment.reason,
        cancelReason: appointment.cancelReason,
        patientId: appointment.patientId,
        patientName: patient.name,
        uhid: patient.uhid,
      })
      .from(appointment)
      .innerJoin(patient, eq(appointment.patientId, patient.id))
      .where(and(gte(appointment.slotAt, start), lt(appointment.slotAt, end)))
      .orderBy(asc(appointment.slotAt));

  // Cancelled bookings give their cell back; they are listed below the grid.
  const holding = rows.filter((r) => HOLDS_SLOT.includes(r.status as AppointmentStatus));
  const cancelled = rows.filter((r) => r.status === CANCELLED);

  // One lookup keyed by the cell it belongs to — the grid is then a straight
  // read, with no per-cell scan of the day's bookings.
  const cells = new Map<string, Booking>();
  const perConsultant = new Map<number, number>();
  for (const r of holding) {
    if (!shown(r.consultantId)) continue;
    cells.set(`${r.consultantId}|${slotKey(r.slotAt)}`, r);
    perConsultant.set(r.consultantId, (perConsultant.get(r.consultantId) ?? 0) + 1);
  }

  // The whole day's figures (the header and the summary) ...
  const capacity = allDoctors.length * SLOT_TIMES.length;
  const bookedCount = holding.length;
  const count = (st: AppointmentStatus) => rows.filter((r) => r.status === st).length;
  const confirmed = count(CONFIRMED);
  const arrived = count(ARRIVED);
  const seen = count(SEEN);
  const noShow = count(NO_SHOW);
  const awaiting = rows.filter((r) => AWAITING.includes(r.status as AppointmentStatus)).length;
  const justBooked = rows.find((r) => r.id === justBookedId);
  // ... and the board's, for the consultants it shows (the same figures with no filter).
  const shownCapacity = doctors.length * SLOT_TIMES.length;
  const shownBooked = shownDept ? holding.filter((r) => shown(r.consultantId)).length : bookedCount;
  const shownAwaiting = shownDept
    ? rows.filter((r) => shown(r.consultantId) && AWAITING.includes(r.status as AppointmentStatus)).length
    : awaiting;

  const groups: { department: string; span: number }[] = [];
  for (const c of doctors) {
    const last = groups[groups.length - 1];
    if (last && last.department === c.department) last.span += 1;
    else groups.push({ department: c.department, span: 1 });
  }

  const weekday = day.toLocaleDateString("en-IN", { weekday: "long" });

  return (
    <>
      <AppointmentsToolbar
        view="day"
        subtitle={`${weekday}, ${fmtDate(day)} · ${allDoctors.length} consultants · ${capacity} slots in the day`}
        day={day}
        today={today}
        canBook={canBook}
        dept={shownDept}
      />

      {justBooked && (
        <JustBookedNotice
          id={justBooked.id}
          patientName={justBooked.patientName}
          consultantName={allDoctors.find((c) => c.id === justBooked.consultantId)?.name}
          slotLabel={slotLabel(slotKey(justBooked.slotAt))}
        />
      )}

      <DaySummary
        bookedCount={bookedCount}
        capacity={capacity}
        confirmed={confirmed}
        arrived={arrived}
        seen={seen}
        noShow={noShow}
        cancelled={cancelled.length}
      />

      <DayGrid
        day={day}
        iso={iso}
        doctors={doctors}
        groups={groups}
        cells={cells}
        perConsultant={perConsultant}
        offered={offered}
        canBook={canBook}
        justBookedId={justBookedId}
        bookedCount={shownBooked}
        capacity={shownCapacity}
        awaiting={shownAwaiting}
        department={shownDept}
        filter={
          departments.length > 1 ? (
            <DepartmentFilter departments={departments} current={shownDept} date={date ? iso : undefined} />
          ) : undefined
        }
      />

      {cancelled.length > 0 && <CancelledPanel cancelled={cancelled} doctors={allDoctors} />}
    </>
  );
}

/* ── Week view ──────────────────────────────────────────────────────────── */

/**
 * Seven days from the chosen date: consultants down, days across. Loads and
 * counts here; WeekGrid draws it.
 */
async function WeekView({ date, canBook }: { date?: string; canBook: boolean }) {
  const today = new Date();
  const anchor = parseIsoDate(date, today);
  const first = parseIsoDate(isoDate(anchor), today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const start = days[0];
  const end = addDays(first, 7);

  const deptRank = await specialtyRank();
  const doctors = (await db
      .select()
      .from(consultant)
      .orderBy(asc(consultant.name)))
    .sort((a, b) => deptRank(a.department) - deptRank(b.department) || a.name.localeCompare(b.name));

  const rows = await db
      .select({ consultantId: appointment.consultantId, slotAt: appointment.slotAt, status: appointment.status })
      .from(appointment)
      .where(and(gte(appointment.slotAt, start), lt(appointment.slotAt, end)));

  const grid = new Map<string, WeekCell>();
  const dayTotals = new Map<string, WeekCell & { cancelled: number }>();
  for (const d of days) dayTotals.set(isoDate(d), { ...emptyWeekCell(), cancelled: 0 });

  for (const r of rows) {
    const k = isoDate(r.slotAt);
    const totals = dayTotals.get(k);
    if (!totals) continue;
    if (r.status === CANCELLED) {
      totals.cancelled += 1;
      continue;
    }
    const key = `${r.consultantId}|${k}`;
    const cell = grid.get(key) ?? emptyWeekCell();
    for (const target of [cell, totals]) {
      target.total += 1;
      if (r.status === CONFIRMED) target.confirmed += 1;
      if (r.status === ARRIVED) target.arrived += 1;
      if (r.status === SEEN) target.seen += 1;
      if (r.status === NO_SHOW) target.noShow += 1;
    }
    grid.set(key, cell);
  }

  const perDay = SLOT_TIMES.length;
  const weekTotal = [...dayTotals.values()].reduce((n, t) => n + t.total, 0);
  const weekCancelled = [...dayTotals.values()].reduce((n, t) => n + t.cancelled, 0);
  const capacity = doctors.length * perDay * 7;
  const range = `${fmtDate(days[0])} to ${fmtDate(days[6])}`;

  return (
    <>
      <AppointmentsToolbar
        view="week"
        subtitle={`${range} · ${doctors.length} consultants`}
        day={anchor}
        today={today}
        canBook={canBook}
      />

      <WeekSummary weekTotal={weekTotal} capacity={capacity} weekCancelled={weekCancelled} />

      <WeekGrid
        days={days}
        today={today}
        range={range}
        doctors={doctors}
        grid={grid}
        dayTotals={dayTotals}
        perDay={perDay}
      />
    </>
  );
}
