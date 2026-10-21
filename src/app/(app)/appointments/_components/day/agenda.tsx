import Link from "next/link";
import { ChevronDown, Plus } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { SLOT_TIMES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { slotLabel, withParams } from "../../_lib/scheduling";
import { TONE_TEXT, apptStatusMeta } from "../ui";
import type { Booking } from "../day-grid";

/**
 * The day on a phone or a tablet (below 1024px): one row per consultant,
 * grouped under their department, that opens to the consultant's bookings in
 * time order and a link to their first free slot. The timetable is still
 * drawn under it (the front desk can scroll it sideways); this is the
 * practical way in on a narrow screen, where a dozen columns cannot be read
 * side by side.
 *
 * Server-rendered and cheap: one pass over the day's bookings (the same cell
 * lookup the grid reads) to sort them by consultant, and, for a consultant
 * who takes bookings, a walk down the slot times to the first free one. The
 * rows are native <details>, so they open with the keyboard and need no
 * script. Every link is one the grid already offers: a booking's detail page,
 * and a free slot's booking form with the same date, consultant and slot.
 */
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
              let free: string | undefined;
              if (bookable) free = SLOT_TIMES.find((slot) => !cells.has(`${c.id}|${slot}`));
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
                        <span className="block truncate text-body font-semibold text-ink">{c.name}</span>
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
                                    <span className="block truncate text-label font-semibold text-ink">{booking.patientName}</span>
                                    <span className="block truncate text-micro text-ink-3">
                                      {booking.reason ?? "Reason not recorded"}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-[4px] text-micro font-semibold",
                                      TONE_TEXT[meta.tone]
                                    )}
                                  >
                                    <Icon aria-hidden size={13} strokeWidth={2.25} />
                                    {meta.label}
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {free && (
                        <div className="px-gutter-sm pt-[6px] sm:px-gutter">
                          <Link
                            href={withParams("/appointments/new", { date: iso, consultantId: c.id, slot: free })}
                            className="inline-flex min-h-[36px] items-center gap-[6px] rounded-control border border-accent-border bg-surface px-[12px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70"
                          >
                            <Plus aria-hidden size={14} strokeWidth={2.25} />
                            Book {slotLabel(free)}, the first free slot
                          </Link>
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
