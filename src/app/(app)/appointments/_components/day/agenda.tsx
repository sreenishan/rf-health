import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { SLOT_TIMES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { SESSIONS, slotLabel, withParams } from "../../_lib/scheduling";
import { TONE_TEXT, apptStatusMeta } from "../ui";
import type { Booking } from "../day-grid";

/**
 * The day on a phone or a tablet (below 1024px): one row per consultant,
 * grouped under their department, that opens to the consultant's bookings in
 * time order and, for the roles that book, every free slot as a time chip,
 * by clinic session. This is the day on a narrow screen, where a dozen
 * columns cannot be read side by side: on a phone the timetable is not drawn
 * at all, on a tablet it follows at its readable column width.
 *
 * Server-rendered and cheap: one pass over the day's bookings (the same cell
 * lookup the grid reads) to sort them by consultant, and, for a consultant
 * who takes bookings, one walk down the slot times for the free ones. The
 * rows are native <details>, so they open with the keyboard and need no
 * script. Every link is one the grid already offers: a booking's detail page,
 * and a free slot's booking form with the same date, consultant and slot.
 */
/** A free slot's time chip: a real link, 36px tall (40px on a touch screen). */
const CHIP =
  "tnum inline-flex h-[36px] min-w-[76px] items-center justify-center rounded-control border border-accent-border bg-surface px-[10px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 motion-safe:transition-colors motion-safe:duration-150 pointer-coarse:h-[40px]";

export function DayAgenda({
  iso,
  doctors,
  groups,
  cells,
  perConsultant,
  offered,
  canBook,
  justBookedId,
}: {
  iso: string;
  doctors: Consultant[];
  groups: { department: string; span: number }[];
  cells: Map<string, Booking>;
  perConsultant: Map<number, number>;
  offered: Set<string>;
  canBook: boolean;
  justBookedId: number;
}) {
  // One pass over the day's bookings: consultant id to their slots, in time order.
  const byDoctor = new Map<number, { slot: string; booking: Booking }[]>();
  for (const [key, booking] of cells) {
    const bar = key.indexOf("|");
    const id = Number(key.slice(0, bar));
    const list = byDoctor.get(id);
    const entry = { slot: key.slice(bar + 1), booking };
    if (list) list.push(entry);
    else byDoctor.set(id, [entry]);
  }
  for (const list of byDoctor.values()) list.sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));

  let at = 0;
  const sections = groups.map((g) => {
    const members = doctors.slice(at, at + g.span);
    at += g.span;
    return { department: g.department, members };
  });

  return (
    <section aria-labelledby="day-agenda-title" className="border-b border-line lg:hidden">
      <h3 id="day-agenda-title" className="microlabel px-gutter-sm pb-[6px] pt-[12px] sm:px-gutter">
        By consultant
      </h3>
      {sections.map((s) => (
        <div key={s.department}>
          <p
            title={s.department}
            className="truncate border-y border-line bg-surface-3 px-gutter-sm py-[4px] text-micro font-semibold text-ink-2 sm:px-gutter"
          >
            {s.department}
          </p>
          <ul className="divide-y divide-line">
            {s.members.map((c) => {
              const list = byDoctor.get(c.id) ?? [];
              const n = perConsultant.get(c.id) ?? 0;
              const bookable = canBook && offered.has(c.department);
              // Free slots by session, from one walk down the slot times.
              const free = bookable
                ? SESSIONS.map((session) => ({
                    name: session.name,
                    slots: session.slots.filter((slot) => !cells.has(`${c.id}|${slot}`)),
                  })).filter((g) => g.slots.length > 0)
                : [];
              return (
                <li key={c.id}>
                  <details className="group/doc">
                    <summary
                      className={cn(
                        "focus-inset flex min-h-[48px] cursor-pointer list-none items-center gap-[10px] px-gutter-sm py-[8px] sm:px-gutter",
                        "hover:bg-surface-3 active:bg-surface-2 [&::-webkit-details-marker]:hidden"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        {/* A long name wraps rather than being cut short (no title here to read it from), as in the Week agenda. */}
                        <span className="block break-words text-body font-semibold text-ink">{c.name}</span>
                        <span className="tnum block text-label text-ink-3">
                          {n} booked · {SLOT_TIMES.length - n} free
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden
                        size={16}
                        strokeWidth={2}
                        className="shrink-0 text-ink-3 motion-safe:transition-transform group-open/doc:rotate-180"
                      />
                    </summary>
                    <div className="pb-[10px]">
                      {list.length === 0 ? (
                        <p className="px-gutter-sm py-[6px] text-label text-ink-3 sm:px-gutter">No appointments on this day.</p>
                      ) : (
                        <ol className="flex flex-col">
                          {list.map(({ slot, booking }) => {
                            const meta = apptStatusMeta(booking.status);
                            const Icon = meta.Icon;
                            return (
                              <li key={booking.id}>
                                <Link
                                  href={`/appointments/${booking.id}`}
                                  className={cn(
                                    "focus-inset flex min-h-[44px] items-center gap-[12px] px-gutter-sm py-[6px] hover:bg-surface-3 active:bg-surface-2 sm:px-gutter",
                                    booking.id === justBookedId && "bg-accent-soft"
                                  )}
                                >
                                  <span className="tnum w-[64px] shrink-0 text-label font-medium text-ink-2">{slotLabel(slot)}</span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block break-words text-label font-semibold text-ink">{booking.patientName}</span>
                                    <span className="block break-words text-micro text-ink-3">
                                      {booking.reason ?? "Reason not recorded"}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-[4px] whitespace-nowrap text-micro font-semibold",
                                      TONE_TEXT[meta.tone]
                                    )}
                                  >
                                    <Icon aria-hidden size={13} strokeWidth={2.25} />
                                    <span data-status-word>{meta.label}</span>
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {free.length > 0 && (
                        <div className="flex flex-col gap-[8px] px-gutter-sm pt-[8px] sm:px-gutter">
                          <p className="microlabel">Book a free slot</p>
                          {free.map((g) => (
                            <div key={g.name}>
                              <p className="mb-[4px] text-micro font-semibold text-ink-2">{g.name}</p>
                              <ul className="flex flex-wrap gap-[6px]">
                                {g.slots.map((slot) => {
                                  const time = slotLabel(slot);
                                  return (
                                    <li key={slot}>
                                      <Link
                                        href={withParams("/appointments/new", { date: iso, consultantId: c.id, slot })}
                                        title={`Book ${time} with ${c.name}`}
                                        className={CHIP}
                                      >
                                        <span className="sr-only">Book </span>
                                        {time}
                                        <span className="sr-only"> with {c.name}</span>
                                      </Link>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
