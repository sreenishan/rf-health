import { Fragment } from "react";
import Link from "next/link";
import { CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { appointment, consultant, db, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { DEPARTMENTS, SLOT_TIMES, type Department } from "@/lib/constants";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import {
  ARRIVED,
  BOOKED,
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
import { Figure, FigureRule, FillMeter } from "./_lib/scheduling-ui";

export const dynamic = "force-dynamic";

/**
 * The day's consulting schedule (§5.2), as a clinic actually reads it:
 * consultants across, slot times down, one rectangle per bookable quarter hour.
 *
 * It is deliberately the bed board's sibling. A free slot is flush with the
 * board and recedes; a booked slot is a white tile that lifts off it and
 * carries a semantic rail — planned grey, arrived blue, seen green. Scanning a
 * column tells you a consultant's day; scanning a row tells you who is free at
 * half past ten.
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
  searchParams: Promise<{ date?: string; booked?: string }>;
}) {
  await ensureSeeded();
  const { date, booked } = await searchParams;

  const today = new Date();
  const day = parseIsoDate(date, today);
  const iso = isoDate(day);
  const { start, end } = dayBounds(day);
  const justBookedId = Number(booked);

  // Columns follow the canonical department order, then the consultant's name,
  // so the same doctor sits in the same column every day of the week.
  const doctors = db
    .select()
    .from(consultant)
    .orderBy(asc(consultant.name))
    .all()
    .sort(
      (a, b) =>
        deptRank(a.department) - deptRank(b.department) || a.name.localeCompare(b.name)
    );

  const rows = db
    .select({
      id: appointment.id,
      consultantId: appointment.consultantId,
      slotAt: appointment.slotAt,
      status: appointment.status,
      reason: appointment.reason,
      patientId: appointment.patientId,
      patientName: patient.name,
      uhid: patient.uhid,
    })
    .from(appointment)
    .innerJoin(patient, eq(appointment.patientId, patient.id))
    .where(and(gte(appointment.slotAt, start), lt(appointment.slotAt, end)))
    .orderBy(asc(appointment.slotAt))
    .all();

  // One lookup keyed by the cell it belongs to — the grid is then a straight
  // read, with no per-cell scan of the day's bookings.
  const cells = new Map<string, Booking>();
  const perConsultant = new Map<number, number>();
  for (const r of rows) {
    cells.set(`${r.consultantId}|${slotKey(r.slotAt)}`, r);
    perConsultant.set(r.consultantId, (perConsultant.get(r.consultantId) ?? 0) + 1);
  }

  const capacity = doctors.length * SLOT_TIMES.length;
  const bookedCount = rows.length;
  const arrived = rows.filter((r) => r.status === ARRIVED).length;
  const seen = rows.filter((r) => r.status === SEEN).length;
  const awaiting = rows.filter((r) => r.status === BOOKED).length;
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
            <DayNav day={day} today={today} />
            <Link
              href={withParams("/appointments/new", { date: iso })}
              className={buttonVariants({ size: "md" })}
            >
              <CalendarPlus size={14} strokeWidth={2} />
              Book Appointment
            </Link>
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
        <Figure label="Arrived" value={arrived} tone={arrived > 0 ? "info" : "muted"} />
        <FigureRule />
        <Figure label="Seen" value={seen} tone={seen > 0 ? "ok" : "muted"} />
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
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[62px]" />
            {doctors.map((c) => (
              <col key={c.id} />
            ))}
          </colgroup>

          <thead>
            {/* Two header rows, both pinned under the application header, so a
                column never loses the name of the doctor it belongs to. */}
            <tr>
              <th className="sticky top-[52px] z-10 h-[22px] border-b border-line bg-surface-3" />
              {groups.map((g) => (
                <th
                  key={g.department}
                  colSpan={g.span}
                  scope="colgroup"
                  className="microlabel sticky top-[52px] z-10 h-[22px] border-b border-l border-line bg-surface-3 px-2 text-left"
                >
                  {g.department}
                </th>
              ))}
            </tr>
            <tr>
              <th className="microlabel sticky top-[74px] z-10 h-[38px] border-b border-line-2 bg-white px-2 text-left align-middle">
                Slot
              </th>
              {doctors.map((c) => {
                const n = perConsultant.get(c.id) ?? 0;
                return (
                  <th
                    key={c.id}
                    scope="col"
                    className="sticky top-[74px] z-10 h-[38px] border-b border-line-2 border-l border-l-line bg-white px-2 text-left align-middle"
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
                <tr>
                  <td
                    colSpan={doctors.length + 1}
                    className="border-y border-line bg-surface-3 px-2 py-[3px]"
                  >
                    <span className="microlabel">
                      {session.name} · {slotLabel(session.slots[0])} –{" "}
                      {slotLabel(session.slots[session.slots.length - 1])}
                    </span>
                  </td>
                </tr>
                {session.slots.map((slot) => {
                  const onTheHour = slot.endsWith(":00");
                  return (
                    <tr key={slot} className={cn(onTheHour && "border-t border-line")}>
                      <th
                        scope="row"
                        className={cn(
                          "tnum h-[38px] border-r border-line px-2 text-right align-middle text-[11px] font-medium",
                          onTheHour ? "text-ink-2" : "text-ink-3"
                        )}
                      >
                        {onTheHour ? slotLabel(slot) : slot.slice(2)}
                      </th>
                      {doctors.map((c) => (
                        <td key={c.id} className="p-[2px] align-middle">
                          <SlotCell
                            booking={cells.get(`${c.id}|${slot}`)}
                            consultantId={c.id}
                            consultantName={c.name}
                            slot={slot}
                            iso={iso}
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
      </Panel>
    </>
  );
}

function deptRank(department: string): number {
  const i = DEPARTMENTS.indexOf(department as Department);
  return i === -1 ? DEPARTMENTS.length : i;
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
  highlight,
}: {
  booking?: Booking;
  consultantId: number;
  consultantName: string;
  slot: string;
  iso: string;
  highlight?: boolean;
}) {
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
  return (
    <Link
      href={`/appointments/${booking.id}`}
      title={`${booking.patientName} (${booking.uhid}) · ${slotLabel(slot)} · ${booking.reason ?? "No reason recorded"}`}
      className={cn(
        SLOT_TILE,
        tile.shell,
        highlight && "outline outline-2 outline-offset-1 outline-accent"
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", tile.rail)} />
      <span className="truncate text-[11.5px] font-medium leading-[14px] tracking-[-0.01em] text-ink">
        {booking.patientName}
      </span>
      <span className={cn("truncate text-[10px] leading-[12px]", tile.reason)}>
        {booking.reason ?? "Reason not recorded"}
      </span>
    </Link>
  );
}

/** Previous day, a date to jump to, next day — and the way back to today. */
function DayNav({ day, today }: { day: Date; today: Date }) {
  const step = (n: number) =>
    withParams("/appointments", { date: isoDate(addDays(day, n)) });
  const arrow =
    "inline-flex h-8 w-8 items-center justify-center rounded-[5px] border border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3";

  return (
    <form method="get" action="/appointments" className="flex items-center gap-1.5">
      <Link href={step(-1)} aria-label="Previous day" className={arrow}>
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
      <Link href={step(1)} aria-label="Next day" className={arrow}>
        <ChevronRight size={15} strokeWidth={2} />
      </Link>
      <Link
        href="/appointments"
        aria-current={isSameDay(day, today) ? "true" : undefined}
        className={cn(
          buttonVariants({ variant: "secondary", size: "md" }),
          isSameDay(day, today) && "border-accent bg-accent-soft font-semibold text-accent"
        )}
      >
        Today
      </Link>
    </form>
  );
}

/** Miniature tiles, so the legend shows the thing it explains. */
function GridLegend({ className }: { className?: string }) {
  const items: { label: string; shell: string; rail?: string }[] = [
    { label: "Free", shell: "border-transparent bg-surface-2" },
    { label: "Booked", shell: STATUS_TILE.booked.shell, rail: STATUS_TILE.booked.rail },
    { label: "Arrived", shell: STATUS_TILE.arrived.shell, rail: STATUS_TILE.arrived.rail },
    { label: "Seen", shell: STATUS_TILE.seen.shell, rail: STATUS_TILE.seen.rail },
  ];
  return (
    <div className={cn("grid grid-cols-2 gap-x-3 gap-y-[3px]", className)}>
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
