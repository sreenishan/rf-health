import { Fragment } from "react";
import Link from "next/link";
import { CalendarDays, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { appointment, consultant, db, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { APPOINTMENT_STATUS, SLOT_TIMES } from "@/lib/constants";
import { getSpecialties, specialtyRank } from "@/lib/specialties";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  ARRIVED,
  AWAITING,
  CANCELLED,
  CONFIRMED,
  HOLDS_SLOT,
  NO_SHOW,
  SEEN,
  SESSIONS,
  addDays,
  dayBounds,
  isSameDay,
  isoDate,
  parseIsoDate,
  slotKey,
  slotLabel,
  withParams,
  type AppointmentStatus,
} from "./_lib/scheduling";
import { AppointmentBadge, Figure, FigureRule, FillMeter } from "./_lib/scheduling-ui";
import { ListView } from "./_lib/list-view";
import { FocusClearOfPinned } from "@/components/focus-clear-of-pinned";
import { PinnedRowOffset } from "@/components/pinned-row-offset";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The day's consulting schedule (§5.2), as a clinic actually reads it:
 * consultants across, slot times down, one rectangle per bookable quarter hour.
 *
 * It is deliberately the bed board's sibling. A free slot is flush with the
 * board and recedes; a booked slot is a white tile that lifts off it and
 * carries a semantic rail: booked grey, confirmed graphite, arrived navy, seen
 * green, no-show amber. A cancelled booking gives its cell back to the grid and
 * is listed under it instead. Scanning a column tells you a consultant's day;
 * scanning a row tells you who is free at half past ten.
 *
 * `?view=week` turns the same data into the seven days from the chosen date:
 * consultants down, days across, each cell how full that clinic is. A rolling
 * week rather than Monday to Sunday, because a booking desk looks ahead from
 * today, not back to the start of the calendar week.
 */

/* ── Tile chrome ──────────────────────────────────────────────────────────── */

const SLOT_TILE =
  "relative flex h-[34px] flex-col justify-center overflow-hidden rounded-[4px] border py-[3px] pl-[8px] pr-[4px]";

const STATUS_TILE: Record<AppointmentStatus, { shell: string; rail: string; reason: string }> = {
  booked: {
    shell: "border-line bg-white shadow-[var(--shadow-card)] hover:border-ink-3/40",
    rail: "bg-ink-3",
    reason: "text-ink-3",
  },
  arrived: {
    shell: "border-info-border bg-info-soft shadow-[var(--shadow-card)] hover:border-info",
    rail: "bg-info",
    reason: "text-info",
  },
  seen: {
    shell: "border-ok-border bg-ok-soft shadow-[var(--shadow-card)] hover:border-ok",
    rail: "bg-ok",
    reason: "text-ok",
  },
  confirmed: {
    shell: "border-done-border bg-white shadow-[var(--shadow-card)] hover:border-done",
    rail: "bg-done",
    reason: "text-done",
  },
  no_show: {
    shell: "border-warn-border bg-warn-soft/70 hover:border-warn",
    rail: "bg-warn",
    reason: "text-warn",
  },
  // Never drawn in the grid (the cell is free again); kept so every status has a style.
  cancelled: {
    shell: "border-critical-border bg-critical-soft",
    rail: "bg-critical",
    reason: "text-critical",
  },
};

type Booking = {
  id: number;
  status: string;
  reason: string | null;
  patientId: number;
  patientName: string;
  uhid: string;
};

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; booked?: string; view?: string; range?: string; status?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Doctors read the schedule; only the roles bookAppointment accepts book.
  const canBook = canAct(user.role, "bookAppointment") && canAccess(user.role, "/appointments/new");
  const { date, booked, view, range, status } = await searchParams;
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
  const doctors = (await db
      .select()
      .from(consultant)
      .orderBy(asc(consultant.name)))
    .sort(
      (a, b) =>
        deptRank(a.department) - deptRank(b.department) || a.name.localeCompare(b.name)
    );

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
    cells.set(`${r.consultantId}|${slotKey(r.slotAt)}`, r);
    perConsultant.set(r.consultantId, (perConsultant.get(r.consultantId) ?? 0) + 1);
  }

  const capacity = doctors.length * SLOT_TIMES.length;
  const bookedCount = holding.length;
  const count = (st: AppointmentStatus) => rows.filter((r) => r.status === st).length;
  const confirmed = count(CONFIRMED);
  const arrived = count(ARRIVED);
  const seen = count(SEEN);
  const noShow = count(NO_SHOW);
  const awaiting = rows.filter((r) => AWAITING.includes(r.status as AppointmentStatus)).length;
  const justBooked = rows.find((r) => r.id === justBookedId);

  const groups: { department: string; span: number }[] = [];
  for (const c of doctors) {
    const last = groups[groups.length - 1];
    if (last && last.department === c.department) last.span += 1;
    else groups.push({ department: c.department, span: 1 });
  }

  const weekday = day.toLocaleDateString("en-IN", { weekday: "long" });

  return (
    <>
      <PageHeader
        title="Appointments"
        subtitle={`${weekday}, ${fmtDate(day)} · ${doctors.length} consultants · ${capacity} slots in the day`}
        actions={
          <>
            <ViewToggle view="day" iso={iso} />
            <DayNav day={day} today={today} />
            {canBook && (
              <Link
                href={withParams("/appointments/new", { date: iso })}
                className={buttonVariants({ size: "md" })}
              >
                <CalendarPlus size={14} strokeWidth={2} />
                Book Appointment
              </Link>
            )}
          </>
        }
      />

      {justBooked && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-ok-border bg-ok-soft px-3 py-2 text-[12px] text-ok">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 size={14} strokeWidth={2.5} />
            {justBooked.patientName} booked with{" "}
            {doctors.find((c) => c.id === justBooked.consultantId)?.name} at{" "}
            {slotLabel(slotKey(justBooked.slotAt))}
          </span>
          <Link
            href={`/appointments/${justBooked.id}`}
            className="font-medium underline hover:text-accent"
          >
            Open appointment
          </Link>
        </div>
      )}

      {/* ── Instrument panel ───────────────────────────────────────────────
          What the desk asks before it looks at any single slot: how much of
          the day is spoken for, and how far through it the clinic is. */}
      <StatStrip className="gap-x-6 py-2.5">
        <Figure
          label="Booked"
          value={bookedCount}
          after={<FillMeter filled={bookedCount} total={capacity} className="w-[132px]" />}
        />
        <FigureRule />
        <Figure label="Free" value={capacity - bookedCount} tone="muted" />
        <FigureRule />
        <Figure label="Confirmed" value={confirmed} tone="muted" />
        <FigureRule />
        <Figure label="Arrived" value={arrived} tone={arrived > 0 ? "info" : "muted"} />
        <FigureRule />
        <Figure label="Seen" value={seen} tone={seen > 0 ? "ok" : "muted"} />
        <FigureRule />
        <Figure label="No-show" value={noShow} tone={noShow > 0 ? "warn" : "muted"} />
        <FigureRule />
        <Figure label="Cancelled" value={cancelled.length} tone="muted" />
        <GridLegend className="ml-auto" />
      </StatStrip>

      <Panel
        bodyClassName="p-0"
        title={`Consulting Day · ${fmtDate(day)}`}
        actions={
          <span className="tnum text-[11px] text-ink-3">
            {bookedCount} of {capacity} slots taken · {awaiting} still to arrive
          </span>
        }
      >
        {/* The grid box is its own scroller (UI-02): the two header rows stick
            to its top and the slot times to its left edge, so the day reads
            from the first session band and 9:00 am, a column never loses its
            doctor, and below eight columns' width the grid scrolls sideways
            with the times still in view. Separate borders, so the pinned
            cells keep theirs while the grid scrolls under them. A slot that
            takes keyboard focus ends clear of the pinned parts and the grid's
            edges, its 3px focus ring included: the scroll padding (the header
            rows and the slot column, plus the ring) guides the browser's own
            scroll, and FocusClearOfPinned finishes it where the browser
            leaves a partly visible slot under them, however many doctors
            there are and however tall the header rows wrap. The outermost
            slots keep 4px to the slot column, the right edge and the bottom,
            room for the ring where the grid can scroll no further.
            A department's name stays on one line, cut short with an ellipsis
            where its columns are too narrow (its full name in the cell's text
            and title), so the department row stays one line (22px) high and
            never reaches past the table (a doctor's cell clips what it cannot
            fit, too, however many doctors there are); the doctors' row sticks
            where it ends (--pinned-row-1, set by PinnedRowOffset, which
            follows that one line when a larger text size makes it taller). */}
        <div
          data-day-grid
          className="table-scroll relative max-h-[max(360px,calc(100vh-260px))] scroll-pt-[calc(var(--pinned-row-1,22px)+48px)] scroll-pl-[66px] overflow-auto"
        >
        <FocusClearOfPinned />
        <PinnedRowOffset />
        <table className="w-full min-w-[940px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col className="w-[62px]" />
            {doctors.map((c) => (
              <col key={c.id} />
            ))}
          </colgroup>

          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 h-[22px] border-b border-line bg-surface-3" />
              {groups.map((g) => (
                <th
                  key={g.department}
                  colSpan={g.span}
                  scope="colgroup"
                  title={g.department}
                  className="microlabel sticky top-0 z-20 h-[22px] border-b border-l border-line bg-surface-3 px-2 text-left"
                >
                  <span className="block truncate">{g.department}</span>
                </th>
              ))}
            </tr>
            <tr>
              <th className="microlabel sticky left-0 top-[var(--pinned-row-1,22px)] z-30 h-[38px] border-b border-line-2 bg-white px-2 text-left align-middle">
                Slot
              </th>
              {doctors.map((c) => {
                const n = perConsultant.get(c.id) ?? 0;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    className="sticky top-[var(--pinned-row-1,22px)] z-20 h-[38px] overflow-hidden border-b border-line-2 border-l border-l-line bg-white px-2 text-left align-middle"
                  >
                    <span className="block truncate text-[12px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                      {c.name}
                    </span>
                    <span className="tnum block text-[10.5px] leading-tight text-ink-3">
                      {n} booked · {SLOT_TIMES.length - n} free
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {SESSIONS.map((session) => (
              <Fragment key={session.name}>
                <tr data-session={session.name}>
                  <td
                    colSpan={doctors.length + 1}
                    className="border-y border-line bg-surface-3 px-2 py-[3px]"
                  >
                    <span className="microlabel sticky left-2 inline-block">
                      {session.name} · {slotLabel(session.slots[0])} –{" "}
                      {slotLabel(session.slots[session.slots.length - 1])}
                    </span>
                  </td>
                </tr>
                {session.slots.map((slot, i) => {
                  const onTheHour = slot.endsWith(":00");
                  // The hour rule sits on the cells (separate borders); the
                  // session band above the first slot already draws one.
                  const rule = onTheHour && i > 0 && "border-t border-line";
                  const lastOfDay =
                    session === SESSIONS[SESSIONS.length - 1] && i === session.slots.length - 1;
                  return (
                    <tr key={slot} data-slot={slot}>
                      <th
                        scope="row"
                        className={cn(
                          "tnum sticky left-0 z-10 h-[38px] border-r border-line bg-white px-2 text-right align-middle text-[11px] font-medium",
                          onTheHour ? "text-ink-2" : "text-ink-3",
                          rule
                        )}
                      >
                        {onTheHour ? slotLabel(slot) : slot.slice(2)}
                      </th>
                      {doctors.map((c, j) => (
                        <td
                          key={c.id}
                          className={cn(
                            "p-[2px] align-middle",
                            j === 0 && "pl-[4px]",
                            j === doctors.length - 1 && "pr-[4px]",
                            lastOfDay && "pb-[4px]",
                            rule
                          )}
                        >
                          <SlotCell
                            booking={cells.get(`${c.id}|${slot}`)}
                            consultantId={c.id}
                            consultantName={c.name}
                            slot={slot}
                            iso={iso}
                            canBook={canBook && offered.has(c.department)}
                            highlight={cells.get(`${c.id}|${slot}`)?.id === justBookedId}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
        </div>
      </Panel>

      {cancelled.length > 0 && (
        <Panel
          className="mt-[20px]"
          bodyClassName="p-0"
          title={`Cancelled · ${cancelled.length}`}
          actions={<span className="text-[12px] text-ink-3">These slots are free to book again</span>}
        >
          <Table density="compact">
            <THead>
              <tr>
                <TH className="w-[90px]">Slot</TH>
                <TH>Patient</TH>
                <TH>Consultant</TH>
                <TH>Reason</TH>
                <TH className="w-[110px]">Status</TH>
              </tr>
            </THead>
            <TBody>
              {cancelled.map((r) => (
                <TR key={r.id}>
                  <TD className="tnum whitespace-nowrap text-ink-2">{fmtTime(r.slotAt)}</TD>
                  <TD>
                    <Link href={`/appointments/${r.id}`} className="font-medium text-ink hover:text-accent">
                      {r.patientName}
                    </Link>
                  </TD>
                  <TD className="text-ink-2">{doctors.find((c) => c.id === r.consultantId)?.name}</TD>
                  <TD className="text-ink-3">{r.cancelReason ?? "Not recorded"}</TD>
                  <TD>
                    <AppointmentBadge status={r.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Panel>
      )}
    </>
  );
}

/**
 * A cell is either an open slot or a booked one. Both are links — an open slot
 * carries the consultant, the day and the time straight into the booking form,
 * so the clerk only has to name the patient.
 */
function SlotCell({
  booking,
  consultantId,
  consultantName,
  slot,
  iso,
  canBook,
  highlight,
}: {
  booking?: Booking;
  consultantId: number;
  consultantName: string;
  slot: string;
  iso: string;
  /** Roles that cannot book see a free slot as free, not as a booking link. */
  canBook: boolean;
  highlight?: boolean;
}) {
  if (!booking && !canBook) {
    return (
      <span
        title={`${slotLabel(slot)} with ${consultantName} is free`}
        className={cn(
          SLOT_TILE,
          "items-center justify-center border-transparent bg-surface-2 shadow-[inset_0_1px_2px_rgb(12_40_38/0.04)]"
        )}
      >
        <span className="sr-only">
          {slotLabel(slot)} with {consultantName} is free
        </span>
      </span>
    );
  }
  if (!booking) {
    return (
      <Link
        href={withParams("/appointments/new", { date: iso, consultantId, slot })}
        title={`Book ${slotLabel(slot)} with ${consultantName}`}
        className={cn(
          SLOT_TILE,
          "group items-center justify-center border-transparent bg-surface-2 shadow-[inset_0_1px_2px_rgb(12_40_38/0.04)]",
          "hover:border-accent-border hover:bg-accent-soft"
        )}
      >
        <Plus
          size={12}
          strokeWidth={2.5}
          aria-hidden
          className="text-ink-3/30 group-hover:text-accent"
        />
        <span className="sr-only">
          Book {slotLabel(slot)} with {consultantName}
        </span>
      </Link>
    );
  }

  const tile = STATUS_TILE[booking.status as AppointmentStatus] ?? STATUS_TILE.booked;
  const statusLabel = APPOINTMENT_STATUS[booking.status as AppointmentStatus] ?? booking.status;
  return (
    <Link
      href={`/appointments/${booking.id}`}
      title={`${booking.patientName} (${booking.uhid}) · ${slotLabel(slot)} · ${statusLabel} · ${booking.reason ?? "No reason recorded"}`}
      className={cn(
        SLOT_TILE,
        tile.shell,
        highlight && "outline outline-2 outline-offset-1 outline-accent"
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", tile.rail)} />
      <span className="truncate text-[11.5px] font-medium leading-[14px] tracking-[-0.01em] text-ink">
        {booking.patientName}
        <span className="sr-only">
          {", "}
          {slotLabel(slot)}, {statusLabel}
        </span>
      </span>
      <span className={cn("truncate text-[10px] leading-[12px]", tile.reason)}>
        {booking.reason ?? "Reason not recorded"}
      </span>
    </Link>
  );
}

/** Previous day, a date to jump to, next day — and the way back to today. */
function DayNav({ day, today, week = false }: { day: Date; today: Date; week?: boolean }) {
  const view = week ? "week" : undefined;
  const span = week ? 7 : 1;
  const step = (n: number) =>
    withParams("/appointments", { date: isoDate(addDays(day, n * span)), view });
  const current = isSameDay(day, today);
  const arrow =
    "inline-flex h-[36px] w-[36px] items-center justify-center rounded-[8px] border border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3";

  return (
    <form method="get" action="/appointments" className="flex flex-wrap items-center gap-1.5">
      {week && <input type="hidden" name="view" value="week" />}
      <Link href={step(-1)} aria-label={week ? "Previous week" : "Previous day"} className={arrow}>
        <ChevronLeft size={15} strokeWidth={2} />
      </Link>
      <Input
        type="date"
        name="date"
        defaultValue={isoDate(day)}
        aria-label="Schedule date"
        className="tnum w-[148px]"
      />
      <button type="submit" className={buttonVariants({ variant: "secondary", size: "md" })}>
        Go
      </button>
      <Link href={step(1)} aria-label={week ? "Next week" : "Next day"} className={arrow}>
        <ChevronRight size={15} strokeWidth={2} />
      </Link>
      <Link
        href={withParams("/appointments", { view })}
        aria-current={current ? "true" : undefined}
        className={cn(
          buttonVariants({ variant: "secondary", size: "md" }),
          current && "border-accent bg-accent-soft font-semibold text-accent"
        )}
      >
        {week ? "From Today" : "Today"}
      </Link>
    </form>
  );
}

/** Miniature tiles, so the legend shows the thing it explains. */
function GridLegend({ className }: { className?: string }) {
  const items: { label: string; shell: string; rail?: string }[] = [
    { label: "Free", shell: "border-transparent bg-surface-2" },
    { label: "Booked", shell: STATUS_TILE.booked.shell, rail: STATUS_TILE.booked.rail },
    { label: "Confirmed", shell: STATUS_TILE.confirmed.shell, rail: STATUS_TILE.confirmed.rail },
    { label: "Arrived", shell: STATUS_TILE.arrived.shell, rail: STATUS_TILE.arrived.rail },
    { label: "Seen", shell: STATUS_TILE.seen.shell, rail: STATUS_TILE.seen.rail },
    { label: "No-show", shell: STATUS_TILE.no_show.shell, rail: STATUS_TILE.no_show.rail },
  ];
  return (
    <div className={cn("grid grid-cols-3 gap-x-3 gap-y-[3px]", className)}>
      {items.map((i) => (
        <span
          key={i.label}
          className="flex items-center gap-1.5 text-[10.5px] leading-none text-ink-3"
        >
          <span
            className={cn(
              "relative block h-3 w-[18px] shrink-0 overflow-hidden rounded-[2px] border shadow-none",
              i.shell
            )}
          >
            {i.rail && <span className={cn("absolute inset-y-0 left-0 w-[2px]", i.rail)} />}
          </span>
          {i.label}
        </span>
      ))}
    </div>
  );
}

/* ── Day / week / list switch ──────────────────────────────────────────────────── */

function ViewToggle({ view, iso }: { view: "day" | "week" | "list"; iso: string }) {
  const item = (v: "day" | "week" | "list", label: string) => (
    <Link
      href={withParams("/appointments", { date: iso, view: v === "day" ? undefined : v })}
      aria-current={view === v ? "page" : undefined}
      className={cn(
        "flex h-[30px] items-center rounded-[6px] px-[12px] text-[13px]",
        view === v
          ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(15_29_43/0.08)] ring-1 ring-line"
          : "text-ink-2 hover:text-ink"
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Schedule view" className="flex rounded-[8px] border border-line bg-surface-3 p-[3px]">
      {item("day", "Day")}
      {item("week", "Week")}
      {item("list", "List")}
    </nav>
  );
}

/* ── Week view ──────────────────────────────────────────────────────────── */

type WeekCell = { total: number; confirmed: number; arrived: number; seen: number; noShow: number };

/**
 * Seven days from the chosen date: consultants down, days across. Each cell is
 * how many of that clinic's slots are held, with a fill meter against the day's
 * capacity, and links into that day's grid.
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

  const empty = (): WeekCell => ({ total: 0, confirmed: 0, arrived: 0, seen: 0, noShow: 0 });
  const grid = new Map<string, WeekCell>();
  const dayTotals = new Map<string, WeekCell & { cancelled: number }>();
  for (const d of days) dayTotals.set(isoDate(d), { ...empty(), cancelled: 0 });

  for (const r of rows) {
    const k = isoDate(r.slotAt);
    const totals = dayTotals.get(k);
    if (!totals) continue;
    if (r.status === CANCELLED) {
      totals.cancelled += 1;
      continue;
    }
    const key = `${r.consultantId}|${k}`;
    const cell = grid.get(key) ?? empty();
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
      <PageHeader
        title="Appointments"
        subtitle={`${range} · ${doctors.length} consultants`}
        actions={
          <>
            <ViewToggle view="week" iso={isoDate(anchor)} />
            <DayNav day={anchor} today={today} week />
            {canBook && (
              <Link
                href={withParams("/appointments/new", { date: isoDate(anchor) })}
                className={buttonVariants({ size: "md" })}
              >
                <CalendarPlus size={14} strokeWidth={2} />
                Book Appointment
              </Link>
            )}
          </>
        }
      />

      <StatStrip className="gap-x-6 py-2.5">
        <Figure
          label="Booked, 7 days"
          value={weekTotal}
          after={<FillMeter filled={weekTotal} total={capacity} className="w-[132px]" />}
        />
        <FigureRule />
        <Figure label="Free" value={capacity - weekTotal} tone="muted" />
        <FigureRule />
        <Figure label="Cancelled" value={weekCancelled} tone="muted" />
      </StatStrip>

      <Panel
        bodyClassName="p-0"
        title={
          <span className="flex items-center gap-[8px]">
            <CalendarDays size={16} strokeWidth={1.75} className="text-ink-3" />
            <span className="text-[14px] font-semibold text-ink">{range}</span>
          </span>
        }
        actions={<span className="text-[12px] text-ink-3">Select a day to open its slot grid</span>}
      >
        <Table className="min-w-[900px] table-fixed">
          <colgroup>
            <col className="w-[200px]" />
            {days.map((d) => (
              <col key={isoDate(d)} />
            ))}
          </colgroup>
          <THead>
            <tr>
              <TH>Consultant</TH>
              {days.map((d) => {
                const t = dayTotals.get(isoDate(d))!;
                const isToday = isSameDay(d, today);
                return (
                  <TH key={isoDate(d)} className={cn("normal-case tracking-normal", isToday && "bg-accent-soft")}>
                    <Link
                      href={withParams("/appointments", { date: isoDate(d) })}
                      className="block rounded-[4px] py-[4px] hover:text-accent"
                    >
                      <span className={cn("block text-[11px] font-semibold uppercase tracking-[0.06em]", isToday ? "text-accent" : "text-ink-3")}>
                        {d.toLocaleDateString("en-IN", { weekday: "short" })}
                        {isToday && " · Today"}
                      </span>
                      <span className="block text-[13px] font-semibold text-ink">
                        {d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                      </span>
                      {/* Two short lines, not one long one: header cells never wrap, so a
                          single line would run into the next day at 1440px. */}
                      <span className="block text-[11.5px] font-normal normal-case tracking-normal text-ink-3 tnum">
                        {t.total} booked
                      </span>
                      {t.cancelled > 0 && (
                        <span className="block text-[11.5px] font-normal normal-case tracking-normal text-ink-3 tnum">
                          {t.cancelled} cancelled
                        </span>
                      )}
                    </Link>
                  </TH>
                );
              })}
            </tr>
          </THead>
          <TBody>
            {doctors.map((c) => (
              <TR key={c.id}>
                <TD className="py-[8px]">
                  <span className="block truncate font-semibold text-ink">{c.name}</span>
                  <span className="block truncate text-[12px] text-ink-3">{c.department}</span>
                </TD>
                {days.map((d) => {
                  const cell = grid.get(`${c.id}|${isoDate(d)}`) ?? empty();
                  const isToday = isSameDay(d, today);
                  return (
                    <TD key={isoDate(d)} className={cn("p-[4px]", isToday && "bg-accent-soft/40")}>
                      <Link
                        href={withParams("/appointments", { date: isoDate(d) })}
                        aria-label={`${c.name}, ${fmtDate(d)}: ${cell.total} of ${perDay} slots booked`}
                        className={cn(
                          "block rounded-[8px] border px-[10px] py-[8px] hover:border-accent-border hover:bg-white",
                          cell.total ? "border-line bg-white" : "border-transparent bg-surface-3"
                        )}
                      >
                        <span className="flex items-baseline justify-between gap-[6px]">
                          <span className={cn("text-[15px] font-semibold tnum", cell.total ? "text-ink" : "text-ink-3")}>
                            {cell.total}
                          </span>
                          <span className="text-[11px] text-ink-3 tnum">of {perDay}</span>
                        </span>
                        <FillMeter filled={cell.total} total={perDay} className="mt-[6px] w-full" />
                        {(cell.confirmed > 0 || cell.arrived + cell.seen > 0 || cell.noShow > 0) && (
                          <span className="mt-[6px] flex flex-wrap gap-x-[8px] gap-y-[2px] text-[11px] leading-[14px] text-ink-3">
                            {cell.confirmed > 0 && <span className="text-done">{cell.confirmed} confirmed</span>}
                            {cell.arrived + cell.seen > 0 && (
                              <span className="text-ok">{cell.arrived + cell.seen} attended</span>
                            )}
                            {cell.noShow > 0 && <span className="text-warn">{cell.noShow} no-show</span>}
                          </span>
                        )}
                      </Link>
                    </TD>
                  );
                })}
              </TR>
            ))}
          </TBody>
        </Table>
      </Panel>
    </>
  );
}
