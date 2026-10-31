import { Fragment } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { SLOT_TIMES } from "@/lib/constants";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FocusClearOfPinned } from "@/components/focus-clear-of-pinned";
import { PinnedRowOffset } from "@/components/pinned-row-offset";
import { GridBelowAppHeader } from "./day/grid-below-app-header";
import { SESSIONS, slotLabel, withParams, type AppointmentStatus } from "../_lib/scheduling";
import { ApptStatus, CardHeader, DashCard, TONE_FILL, TONE_TEXT, apptStatusMeta } from "./ui";
import { DayAgenda } from "./day/agenda";

/**
 * The day's consulting schedule (§5.2), as a clinic actually reads it:
 * consultants across under their departments, slot times down, one cell per
 * bookable quarter hour, in the morning and evening clinic sessions.
 *
 * The board stays quiet so the bookings read: a free slot is empty white (or
 * the hour's light grey band) and shows "Book" only under the pointer or the
 * keyboard's focus; a booking is a compact card with a rail and an icon in
 * its status's tone, the patient's name (up to two lines) and the reason.
 * Booked and Confirmed differ in shape as well as tone: a dashed rail and an
 * open clock on white for Booked, a solid rail and a check badge on grey for
 * Confirmed. The status is always said in words as well (the card's title,
 * its accessible text and, at every column width, beside the reason, which
 * truncates first), never by colour alone. A cancelled booking gives its
 * cell back to the grid and is listed under it instead.
 * Scanning a column tells you a consultant's day; scanning a row tells you
 * who is free at half past ten.
 *
 * Server-rendered and cheap: page.tsx computes the cell lookup, per-consultant
 * counts and department groups once, so a cell is a straight Map read; every
 * class string here is worked out once per column, row or status, never per
 * cell; and there is no client component per cell.
 */

export type Booking = {
  id: number;
  status: string;
  reason: string | null;
  patientId: number;
  patientName: string;
  uhid: string;
};

export type CancelledRow = {
  id: number;
  consultantId: number;
  slotAt: Date;
  status: string;
  cancelReason: string | null;
  patientName: string;
};

/* ── Measures (CSS px) ──────────────────────────────────────────────────── */

/** The slot-time column. scroll-pl below is this plus the focus ring and 1px. */
const TIME_COL = 62;
/** A doctor's column at its narrowest: a two-line name and a reason still read. Below this the grid scrolls sideways. */
const COL_MIN = 128;
/** And at its widest, so a day with few doctors does not stretch a card across a 4K screen. */
const COL_MAX = 300;
/** A day with few doctors may still widen to this. The table is never forced wider than its columns need, so a day whose doctors fit the card (their narrowest columns) never scrolls sideways at 1024 (hotfix; UI-02 kept for a day that does not fit). */
const TABLE_MIN = 940;

/* ── Class strings, worked out once ─────────────────────────────────────── */

/** Where each slot falls in its session: the session's index, and the hour band's parity. */
const SESSION_OF = new Map<string, number>();
SESSIONS.forEach((s, i) => s.slots.forEach((slot) => SESSION_OF.set(slot, i)));

const TILE = "relative flex h-[44px] w-full min-w-0 rounded-[5px] border";

const FREE_LINK = cn(
  TILE,
  "group/slot items-center justify-center overflow-hidden border-transparent text-micro font-semibold text-accent",
  "hover:border-accent-border hover:bg-accent-soft focus-visible:border-accent-border focus-visible:bg-accent-soft active:bg-accent-soft/70",
  "motion-safe:transition-colors motion-safe:duration-150"
);
const FREE_HINT =
  "pointer-events-none inline-flex items-center gap-[3px] whitespace-nowrap opacity-0 group-hover/slot:opacity-100 group-focus-visible/slot:opacity-100 motion-safe:transition-opacity motion-safe:duration-150";
const FREE_SPAN = cn(TILE, "border-transparent");

/** A booked card per status: its ground, border, rail and icon colour. */
const CARD: Record<AppointmentStatus, { shell: string; rail: string; icon: string }> = (() => {
  const ground: Record<AppointmentStatus, string> = {
    booked: "border-line-2 bg-surface hover:border-ink-3/60",
    confirmed: "border-done-border bg-done-soft hover:border-done",
    arrived: "border-info-border bg-info-soft hover:border-info",
    seen: "border-ok-border bg-ok-soft hover:border-ok",
    no_show: "border-warn-border bg-warn-soft hover:border-warn",
    // Never drawn in the grid (the cell is free again); kept so every status has a style.
    cancelled: "border-critical-border bg-critical-soft hover:border-critical",
  };
  const out = {} as Record<AppointmentStatus, { shell: string; rail: string; icon: string }>;
  for (const key of Object.keys(ground) as AppointmentStatus[]) {
    const tone = apptStatusMeta(key).tone;
    out[key] = {
      shell: cn(
        TILE,
        "flex-col justify-center overflow-hidden py-[2px] pl-[9px] pr-[6px] shadow-card hover:shadow-card-hover active:shadow-none",
        "motion-safe:transition-[box-shadow,border-color] motion-safe:duration-150",
        ground[key]
      ),
      // Booked is not yet confirmed: its rail is dashed, every other status's solid.
      rail: cn(
        "absolute inset-y-0 left-0 w-[3px]",
        key === "booked"
          ? "bg-[repeating-linear-gradient(to_bottom,var(--color-ink-3)_0_3px,transparent_3px_6px)]"
          : TONE_FILL[tone]
      ),
      icon: TONE_TEXT[tone],
    };
  }
  return out;
})();

export function DayGrid({
  day,
  iso,
  doctors,
  groups,
  cells,
  perConsultant,
  offered,
  canBook,
  justBookedId,
  bookedCount,
  capacity,
  awaiting,
  department,
  filter,
}: {
  day: Date;
  iso: string;
  doctors: Consultant[];
  groups: { department: string; span: number }[];
  /** `${consultantId}|${slot}` to the booking that holds the cell. */
  cells: Map<string, Booking>;
  perConsultant: Map<number, number>;
  /** Departments taking new bookings (active specialties). */
  offered: Set<string>;
  canBook: boolean;
  justBookedId: number;
  bookedCount: number;
  capacity: number;
  awaiting: number;
  /** The department the board is narrowed to (`?dept=`), named beside the date; undefined for the whole day. */
  department?: string;
  /** The department chips, under the card's header (the page leaves them out when the day has one department). */
  filter?: React.ReactNode;
}) {
  const last = doctors.length - 1;

  // Per column, once: whether its free slots book, and its cell's side rules.
  // A department starts with a darker hairline than the one between its doctors.
  const firstOfGroup = new Set<number>();
  {
    let at = 0;
    for (const g of groups) {
      firstOfGroup.add(at);
      at += g.span;
    }
  }
  const columns = doctors.map((c, j) => ({
    c,
    bookable: canBook && offered.has(c.department),
    cell: cn(
      "px-[3px] py-[2px] align-middle",
      j > 0 && (firstOfGroup.has(j) ? "border-l border-line-2" : "border-l border-line/70"),
      j === 0 && "pl-[4px]",
      j === last && "pr-[4px]"
    ),
    head: j > 0 && firstOfGroup.has(j) ? "border-l border-l-line-2" : "border-l border-l-line/70",
  }));

  // Booked slots per session, from the one lookup: a pass over the day's bookings.
  const perSession = SESSIONS.map(() => 0);
  for (const key of cells.keys()) {
    const s = SESSION_OF.get(key.slice(key.indexOf("|") + 1));
    if (s !== undefined) perSession[s] += 1;
  }

  const tableStyle = {
    minWidth: TIME_COL + doctors.length * COL_MIN,
    maxWidth: Math.max(TABLE_MIN, TIME_COL + doctors.length * COL_MAX),
  };

  return (
    <DashCard>
      <CardHeader
        title="Consulting Day"
        note={department ? `${department} · ${fmtDate(day)}` : fmtDate(day)}
        action={
          <span className="tnum text-label text-ink-3">
            {bookedCount} of {capacity} slots taken · {awaiting} still to arrive
          </span>
        }
      />

      {/* A day with many doctors is read a department at a time: the chips
          narrow the columns (and the agenda's rows) to one department, so its
          consultants fit the card instead of scrolling sideways. */}
      {filter}

      <DayAgenda
        iso={iso}
        doctors={doctors}
        groups={groups}
        cells={cells}
        perConsultant={perConsultant}
        offered={offered}
        canBook={canBook}
        justBookedId={justBookedId}
      />

      {/* The grid box is its own scroller (UI-02): the two header rows stick
          to its top and the slot times to its left edge, so the day reads
          from the first session band and 9:00 am, a column never loses its
          doctor, and below its columns' narrowest width the grid scrolls
          sideways (never the page) with the times still in view. Separate
          borders, so the pinned cells keep theirs while the grid scrolls
          under them. A slot that takes keyboard focus ends clear of the
          pinned parts and the grid's edges, its 3px focus ring included: the
          scroll padding (the header rows, 22px and 56px, and the slot column,
          plus the ring) guides the browser's own scroll, and
          FocusClearOfPinned finishes it where the browser leaves a partly
          visible slot under them. The outermost slots keep 4px to the slot
          column, the right edge and the bottom, room for the ring where the
          grid can scroll no further.
          A department's name stays on one line, cut short with an ellipsis
          where its columns are too narrow (its full name in the cell's text
          and title), and sticks beside the Time corner while any of its
          columns are in view, so the department row stays one line (22px)
          high and never reaches past the table; the doctors' row sticks
          where it ends (--pinned-row-1, set by PinnedRowOffset, which follows
          that one line when a larger text size makes it taller).
          When keyboard focus enters the grid while the page has scrolled its
          top under the app header, GridBelowAppHeader first brings the grid
          to just under the header (scroll-mt), so the pinned rows show.
          On a phone (below 768px) the agenda above is the day (every booking
          and every free slot) and the timetable is not drawn: a 390px box
          shows two columns at a time. A tablet has both, the timetable at its
          readable column width (COL_MIN), scrolling sideways in its box.
          The free slots are many tab stops (one per doctor per slot), so
          a skip link before the grid jumps past it. */}
      {/* On a tablet the timetable follows the agenda: name it. */}
      <p className="microlabel hidden px-gutter pb-[6px] pt-[12px] md:block lg:hidden">Timetable</p>
      <a
        href="#day-grid-end"
        className="sr-only focus:not-sr-only focus:mx-gutter-sm focus:mb-[8px] focus:inline-flex focus:rounded-control focus:border focus:border-accent-border focus:bg-surface focus:px-[12px] focus:py-[6px] focus:text-label focus:font-semibold focus:text-accent max-md:hidden sm:focus:mx-gutter"
      >
        Skip timetable
      </a>
      <div
        data-day-grid
        className="table-scroll relative max-h-[max(360px,calc(100vh-260px))] scroll-mt-[68px] scroll-pt-[calc(var(--pinned-row-1,22px)+66px)] scroll-pl-[66px] overflow-auto overscroll-x-contain max-md:hidden"
      >
        <GridBelowAppHeader />
        <FocusClearOfPinned />
        <PinnedRowOffset />
        <table className="w-full table-fixed border-separate border-spacing-0" style={tableStyle}>
          <colgroup>
            <col style={{ width: TIME_COL }} />
            {doctors.map((c) => (
              <col key={c.id} />
            ))}
          </colgroup>

          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 h-[22px] border-b border-r border-line bg-surface-3" />
              {groups.map((g, i) => (
                <th
                  key={g.department}
                  colSpan={g.span}
                  scope="colgroup"
                  title={g.department}
                  className={cn(
                    "microlabel sticky top-0 z-20 h-[22px] border-b border-line bg-surface-3 px-[10px] text-left text-ink-2",
                    i > 0 && "border-l border-l-line-2"
                  )}
                >
                  <span className="sticky left-[72px] inline-block max-w-full truncate align-bottom">{g.department}</span>
                </th>
              ))}
            </tr>
            <tr>
              <th className="microlabel sticky left-0 top-[var(--pinned-row-1,22px)] z-30 h-[56px] border-b border-r border-line-2 border-r-line bg-surface px-[8px] text-right align-middle">
                Time
              </th>
              {columns.map(({ c, bookable, head }) => {
                const n = perConsultant.get(c.id) ?? 0;
                const pct = Math.min(100, Math.round((n / SLOT_TIMES.length) * 100));
                return (
                  <th
                    key={c.id}
                    scope="col"
                    title={`${c.name} · ${c.department}${canBook && !bookable ? " · Not taking new bookings" : ""}`}
                    className={cn(
                      "sticky top-[var(--pinned-row-1,22px)] z-20 h-[56px] overflow-hidden border-b border-line-2 bg-surface px-[10px] text-left align-middle",
                      head
                    )}
                  >
                    <span className="line-clamp-2 break-words text-[12.5px] font-semibold leading-[15px] tracking-[-0.01em] text-ink">
                      {c.name}
                    </span>
                    <span className="tnum mt-[1px] block text-[11px] leading-[14px] text-ink-3">
                      {n} booked · {SLOT_TIMES.length - n} free
                    </span>
                    {/* The day's fill, as a hairline under the name (the words above say it). */}
                    <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px]">
                      <span className="block h-full bg-accent/50" style={{ width: `${pct}%` }} />
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {SESSIONS.map((session, s) => {
              const first = session.slots[0];
              const end = session.slots[session.slots.length - 1];
              const lastSession = s === SESSIONS.length - 1;
              const firstHour = Number(first.slice(0, 2));
              return (
                <Fragment key={session.name}>
                  <tr data-session={session.name}>
                    <td
                      colSpan={doctors.length + 1}
                      className={cn("h-[30px] border-b border-line bg-surface-2 p-0 align-middle", s > 0 && "border-t")}
                    >
                      <span className="sticky left-0 inline-flex items-baseline gap-x-[10px] whitespace-nowrap px-[10px]">
                        <span className="text-label font-semibold text-ink">{session.name}</span>
                        <span className="tnum text-label text-ink-2">
                          {slotLabel(first)} to {slotLabel(end)}
                        </span>
                        <span className="tnum text-micro text-ink-3">
                          {perSession[s]} of {session.slots.length * doctors.length} booked
                        </span>
                      </span>
                    </td>
                  </tr>
                  {session.slots.map((slot, i) => {
                    const onTheHour = slot.endsWith(":00");
                    // Every other hour on a light grey band; a rule between
                    // the hours and a fainter one between the quarters (the
                    // session band above the first slot draws its own).
                    const band = (Number(slot.slice(0, 2)) - firstHour) % 2 === 1;
                    const rule = i === 0 ? "" : onTheHour ? "border-t border-t-line" : "border-t border-t-line/60";
                    const lastOfDay = lastSession && i === session.slots.length - 1;
                    const row = cn(band && "bg-surface-3", rule, lastOfDay && "pb-[4px]");
                    const time = slotLabel(slot);
                    return (
                      <tr key={slot} data-slot={slot} className="group/row">
                        <th
                          scope="row"
                          className={cn(
                            "tnum sticky left-0 z-10 h-[49px] whitespace-nowrap border-r border-line px-[8px] text-right align-middle text-[11px]",
                            "group-hover/row:text-accent",
                            band ? "bg-surface-3" : "bg-surface",
                            onTheHour ? "font-semibold text-ink-2" : "font-medium text-ink-3",
                            rule
                          )}
                        >
                          {onTheHour ? time : slot.slice(2)}
                        </th>
                        {columns.map(({ c, bookable, cell }) => {
                          const booking = cells.get(`${c.id}|${slot}`);
                          return (
                            <td key={c.id} className={cn(cell, row)}>
                              <SlotCell
                                booking={booking}
                                consultantId={c.id}
                                consultantName={c.name}
                                slot={slot}
                                time={time}
                                iso={iso}
                                canBook={bookable}
                                highlight={booking !== undefined && booking.id === justBookedId}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <span id="day-grid-end" tabIndex={-1} className="sr-only max-md:hidden">
        End of timetable
      </span>
    </DashCard>
  );
}

/**
 * A cell is an open slot or a booked one. An open slot the role can book is a
 * link that carries the consultant, the day and the time straight into the
 * booking form, so the clerk only has to name the patient; it is empty until
 * the pointer or the keyboard reaches it, then says "Book". A booked slot
 * links to its appointment.
 */
export function SlotCell({
  booking,
  consultantId,
  consultantName,
  slot,
  time = slotLabel(slot),
  iso,
  canBook,
  highlight,
}: {
  booking?: Booking;
  consultantId: number;
  consultantName: string;
  slot: string;
  /** The slot's label ("9:15 am"), when the caller already has it. */
  time?: string;
  iso: string;
  /** Roles that cannot book see a free slot as free, not as a booking link. */
  canBook: boolean;
  highlight?: boolean;
}) {
  if (!booking && !canBook) {
    return (
      <span title={`${time} with ${consultantName} is free`} className={FREE_SPAN}>
        <span className="sr-only">
          {time} with {consultantName} is free
        </span>
      </span>
    );
  }
  if (!booking) {
    return (
      <Link
        href={withParams("/appointments/new", { date: iso, consultantId, slot })}
        title={`Book ${time} with ${consultantName}`}
        className={FREE_LINK}
      >
        <span aria-hidden className={FREE_HINT}>
          <Plus size={12} strokeWidth={2.5} />
          Book
        </span>
        <span className="sr-only">
          Book {time} with {consultantName}
        </span>
      </Link>
    );
  }

  const key = (booking.status in CARD ? booking.status : "booked") as AppointmentStatus;
  const card = CARD[key];
  const { label, Icon } = apptStatusMeta(booking.status);
  return (
    <Link
      href={`/appointments/${booking.id}`}
      title={`${booking.patientName} (${booking.uhid}) · ${time} · ${label} · ${booking.reason ?? "No reason recorded"}`}
      className={cn(card.shell, highlight && "outline outline-2 outline-offset-1 outline-accent")}
    >
      <span aria-hidden className={card.rail} />
      <span className="line-clamp-2 break-words text-[11.5px] font-semibold leading-[13px] tracking-[-0.01em] text-ink">
        {booking.patientName}
        <span className="sr-only">
          {", "}
          {time}, {label}
          {". "}
        </span>
      </span>
      <span className="mt-[1px] flex min-w-0 items-center gap-[4px] text-[11.5px] leading-[14px] text-ink-2">
        <Icon aria-hidden size={12} strokeWidth={2.25} className={cn("shrink-0", card.icon)} />
        {/* The status word has the line first and is never cut; the reason
            takes what is left and truncates (its full text is in the title). */}
        <span aria-hidden data-status-word className={cn("shrink-0 whitespace-nowrap font-semibold", card.icon)}>
          {label}
        </span>
        <span aria-hidden className="shrink-0 text-ink-3">
          ·
        </span>
        <span className="min-w-0 truncate">{booking.reason ?? "Reason not recorded"}</span>
      </span>
    </Link>
  );
}

/** The day's cancelled bookings, under the grid: their slots are free again. */
export function CancelledPanel({ cancelled, doctors }: { cancelled: CancelledRow[]; doctors: Consultant[] }) {
  const names = new Map(doctors.map((c) => [c.id, c.name]));
  return (
    <DashCard className="mt-[20px]">
      <CardHeader
        title={`Cancelled · ${cancelled.length}`}
        note="These slots are free to book again"
      />
      <Table density="compact">
          <THead>
            <tr>
              <TH className="w-[90px]">Slot</TH>
              <TH>Patient</TH>
              <TH>Consultant</TH>
              <TH>Reason</TH>
              <TH className="w-[130px]">Status</TH>
            </tr>
          </THead>
          <TBody>
            {cancelled.map((r) => (
              <TR key={r.id}>
                <TD className="tnum whitespace-nowrap text-ink-2">{fmtTime(r.slotAt)}</TD>
                <TD>
                  <Link
                    href={`/appointments/${r.id}`}
                    className="font-medium text-ink underline-offset-2 hover:text-accent hover:underline"
                  >
                    {r.patientName}
                  </Link>
                </TD>
                <TD className="text-ink-2">{names.get(r.consultantId)}</TD>
                <TD className="text-ink-3">{r.cancelReason ?? "Not recorded"}</TD>
                <TD>
                  <ApptStatus status={r.status} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
    </DashCard>
  );
}
