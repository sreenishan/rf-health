import { Fragment } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { APPOINTMENT_STATUS, SLOT_TIMES } from "@/lib/constants";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FocusClearOfPinned } from "@/components/focus-clear-of-pinned";
import { PinnedRowOffset } from "@/components/pinned-row-offset";
import { SESSIONS, slotLabel, withParams, type AppointmentStatus } from "../_lib/scheduling";
import { AppointmentBadge } from "../_lib/scheduling-ui";
import { SLOT_TILE, STATUS_TILE } from "./ui";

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
 * Server-rendered: everything here is computed once by page.tsx (the cell
 * lookup, per-consultant counts and department groups), so a cell is a
 * straight Map read, never a scan of the day's bookings.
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
}) {
  return (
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
  );
}

/**
 * A cell is either an open slot or a booked one. Both are links — an open slot
 * carries the consultant, the day and the time straight into the booking form,
 * so the clerk only has to name the patient.
 */
export function SlotCell({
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

/** The day's cancelled bookings, under the grid: their slots are free again. */
export function CancelledPanel({ cancelled, doctors }: { cancelled: CancelledRow[]; doctors: Consultant[] }) {
  return (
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
  );
}
