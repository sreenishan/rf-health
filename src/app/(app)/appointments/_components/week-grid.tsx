import Link from "next/link";
import { CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { cn, fmtDate } from "@/lib/utils";
import { isSameDay, isoDate, withParams } from "../_lib/scheduling";
import { CardHeader, DashCard, Progress, TONE_FILL, type ProgressSegment } from "./ui";

export type WeekCell = { total: number; confirmed: number; arrived: number; seen: number; noShow: number };

export const emptyWeekCell = (): WeekCell => ({ total: 0, confirmed: 0, arrived: 0, seen: 0, noShow: 0 });

/**
 * Seven days from the chosen date: consultants down (grouped under their
 * department), days across. Each cell is how many of that clinic's slots are
 * held, with a thin bar split by status against the day's capacity, and links
 * into that day's grid. All counts come from page.tsx; this file only draws.
 *
 * In a card of 875px or more it is a timetable in its own scroll
 * box: the day header row and the consultant column stay pinned, and the seven
 * days fit the box beside its own (classic, 15px) vertical scrollbar with 12px
 * to spare, so nothing scrolls sideways. In a narrower card (a phone, a 768
 * tablet, a 1024 laptop with the labelled rail kept open: a 679px card) the
 * same figures read as a day-by-day agenda (one disclosure per day, today
 * open), not seven squeezed columns. The switch is a container query on the
 * card, not a viewport breakpoint, so the rail's state is allowed for.
 *
 * With a department chosen (`department`, from `?dept=`) the rows and the day
 * totals are that department's consultants', the card's note names it, and
 * every link into a day keeps it. The chips (`filter`) sit under the header.
 */

/*
 * The 875: the timetable's narrowest width, 848px (a 164px consultant column
 * and seven day columns of about 98px, the same day columns as before), plus
 * 15 for the box's vertical scrollbar and 12 to spare, written out in the
 * classes below as @min-[875px]. At 1024 with the rail in icons the card is
 * 883px, so the timetable still shows there.
 */

/* Class strings built once, not per cell (the timetable draws doctors x 7). */
const CELL_LINK =
  "group/cell flex h-full min-h-[68px] flex-col justify-between gap-[6px] rounded-control border px-[10px] py-[8px] outline-offset-[-2px] hover:border-accent-border hover:bg-surface motion-safe:transition-colors active:bg-accent-soft pointer-coarse:min-h-[76px]";
const CELL_FILLED = "border-line bg-surface";
const CELL_EMPTY = "border-transparent bg-surface-3";
const STICKY_COL =
  "sticky left-0 z-10 border-r border-line bg-surface px-[14px] text-left align-middle";
const DAY_HEAD_LINK =
  "flex flex-col rounded-control px-[8px] py-[6px] text-left outline-offset-[-2px] hover:bg-surface hover:text-accent active:bg-accent-soft motion-safe:transition-colors";

/** Status segments for one clinic's day, in the order a visit moves. */
function segments(c: WeekCell): ProgressSegment[] {
  const waiting = Math.max(0, c.total - c.confirmed - c.arrived - c.seen - c.noShow);
  return [
    { value: c.seen, tone: "ok", label: "seen" },
    { value: c.arrived, tone: "info", label: "arrived" },
    { value: c.confirmed, tone: "done", label: "confirmed" },
    { value: waiting, tone: "neutral", label: "booked" },
    { value: c.noShow, tone: "warn", label: "no-show" },
  ];
}

/** "2 confirmed · 3 attended · 1 no-show", each part in its tone with its word. */
function Breakdown({ cell, className }: { cell: WeekCell; className?: string }) {
  const attended = cell.arrived + cell.seen;
  if (cell.confirmed === 0 && attended === 0 && cell.noShow === 0) return null;
  return (
    <span className={cn("flex flex-wrap gap-x-[8px] gap-y-[2px] text-micro leading-[14px]", className)}>
      {cell.confirmed > 0 && <span className="whitespace-nowrap text-done tnum">{cell.confirmed} confirmed</span>}
      {attended > 0 && <span className="whitespace-nowrap text-ok tnum">{attended} attended</span>}
      {cell.noShow > 0 && <span className="whitespace-nowrap text-warn tnum">{cell.noShow} no-show</span>}
    </span>
  );
}

/** The bar's key, once per card: a dot and a word for each status. */
const LEGEND: { label: string; fill: string }[] = [
  { label: "Seen", fill: TONE_FILL.ok },
  { label: "Arrived", fill: TONE_FILL.info },
  { label: "Confirmed", fill: TONE_FILL.done },
  { label: "Booked", fill: TONE_FILL.neutral },
  { label: "No-show", fill: TONE_FILL.warn },
];

function Legend({ className }: { className?: string }) {
  return (
    <ul
      aria-label="Bar key"
      className={cn("flex flex-wrap items-center gap-x-[12px] gap-y-[4px] text-micro text-ink-3", className)}
    >
      {LEGEND.map((l) => (
        <li key={l.label} className="inline-flex items-center gap-[5px] whitespace-nowrap">
          <span aria-hidden className={cn("h-[6px] w-[10px] rounded-full", l.fill)} />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

export function WeekGrid({
  days,
  today,
  range,
  doctors,
  grid,
  dayTotals,
  perDay,
  department,
  filter,
}: {
  days: Date[];
  today: Date;
  /** "1 Oct 2026 to 7 Oct 2026". */
  range: string;
  doctors: Consultant[];
  /** `${consultantId}|${isoDate}` to that clinic's counts. */
  grid: Map<string, WeekCell>;
  dayTotals: Map<string, WeekCell & { cancelled: number }>;
  /** Slots in one consultant's day. */
  perDay: number;
  /** The department the rows are narrowed to (`?dept=`), named in the card's note; undefined for every department. */
  department?: string;
  /** The department chips, under the card's header (the page leaves them out when there is one department). */
  filter?: React.ReactNode;
}) {
  // Everything per day is worked out once and reused by both layouts.
  const cols = days.map((d) => {
    const iso = isoDate(d);
    return {
      iso,
      d,
      href: withParams("/appointments", { date: iso, dept: department }),
      isToday: isSameDay(d, today),
      weekday: d.toLocaleDateString("en-IN", { weekday: "short" }),
      long: d.toLocaleDateString("en-IN", { weekday: "long" }),
      short: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      label: fmtDate(d),
      totals: dayTotals.get(iso)!,
    };
  });

  // Doctors arrive sorted by department (page.tsx), so a department is a run.
  const departments: { department: string; doctors: Consultant[] }[] = [];
  for (const c of doctors) {
    const last = departments.at(-1);
    if (last && last.department === c.department) last.doctors.push(c);
    else departments.push({ department: c.department, doctors: [c] });
  }

  const dayCapacity = doctors.length * perDay;
  const cellAt = (c: Consultant, iso: string) => grid.get(`${c.id}|${iso}`) ?? emptyWeekCell();

  return (
    <DashCard aria-label={`Week of ${range}`} className="@container">
      {/* The key sits in the header from 640px. On a phone it has its own row
          under the header: in the header's action slot (which never shrinks)
          its one line is wider than a 390 phone's card by a few px. */}
      <CardHeader
        title={range}
        leading={<CalendarDays size={16} strokeWidth={1.75} aria-hidden className="text-ink-3" />}
        note={department ? `${department} · Select a day to open its slot grid` : "Select a day to open its slot grid"}
        action={<Legend className="max-sm:hidden" />}
      />
      <div className="border-b border-line px-gutter-sm py-[8px] sm:hidden">
        <Legend />
      </div>
      {filter}

      {doctors.length === 0 ? (
        <p className="px-gutter-sm py-[16px] text-body text-ink-3 sm:px-gutter">No consultants are set up yet.</p>
      ) : (
        <>
          {/* ── A card of 875px and more: the timetable ──────────────────── */}
          <div
            data-week-grid
            className="table-scroll relative hidden max-h-[max(480px,calc(100dvh-220px))] overflow-auto overscroll-x-contain @min-[875px]:block"
          >
            <table className="w-full min-w-[848px] table-fixed border-separate border-spacing-0 text-body">
              <colgroup>
                <col className="w-[164px] xl:w-[236px]" />
                {cols.map((c) => (
                  <col key={c.iso} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th
                    scope="col"
                    className={cn(STICKY_COL, "top-0 z-30 border-b bg-surface-3 py-[10px] microlabel")}
                  >
                    Consultant
                  </th>
                  {cols.map((c) => (
                    <th
                      key={c.iso}
                      scope="col"
                      className={cn(
                        "sticky top-0 z-20 border-b border-line p-[4px] align-top font-normal",
                        c.isToday ? "bg-accent-soft" : "bg-surface-3"
                      )}
                    >
                      <Link
                        href={c.href}
                        aria-current={c.isToday ? "date" : undefined}
                        title={`Open ${c.long}, ${c.label}`}
                        className={DAY_HEAD_LINK}
                      >
                        <span className="flex items-center gap-[6px]">
                          <span className={cn("microlabel", c.isToday && "text-accent")}>{c.weekday}</span>
                          {c.isToday && (
                            <span className="rounded-chip bg-accent px-[5px] py-px text-[10px] font-semibold uppercase leading-[14px] tracking-[0.06em] text-white">
                              Today
                            </span>
                          )}
                        </span>
                        <span className="text-card-title font-semibold text-ink tnum">{c.short}</span>
                        {/* Two short lines, not one long one: a single line would run
                            into the next day on a laptop. */}
                        <span className="text-micro text-ink-3 tnum">
                          {c.totals.total} of {dayCapacity} booked
                        </span>
                        {c.totals.cancelled > 0 && (
                          <span className="text-micro text-ink-3 tnum">{c.totals.cancelled} cancelled</span>
                        )}
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>
              {departments.map((g) => (
                <tbody key={g.department}>
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={cols.length + 1}
                      title={g.department}
                      className="border-b border-line bg-surface-2 p-0 text-left font-normal"
                    >
                      {/* Pinned left so the department stays readable while the
                          timetable is scrolled sideways. */}
                      <span className="sticky left-0 inline-flex max-w-[100%] items-center gap-[8px] px-[14px] py-[6px]">
                        <span className="microlabel truncate text-ink-2" title={g.department}>{g.department}</span>
                        <span className="text-micro text-ink-3 tnum">
                          {g.doctors.length} {g.doctors.length === 1 ? "consultant" : "consultants"}
                        </span>
                      </span>
                    </th>
                  </tr>
                  {g.doctors.map((doc, i) => (
                    <tr key={doc.id}>
                      <th scope="row" className={cn(STICKY_COL, "border-b py-[8px] font-normal")}>
                        <span className="block truncate text-body font-semibold text-ink" title={doc.name}>
                          {doc.name}
                        </span>
                        <span className="block truncate text-micro text-ink-3" title={doc.department}>{doc.department}</span>
                      </th>
                      {cols.map((c) => {
                        const cell = cellAt(doc, c.iso);
                        return (
                          <td
                            key={c.iso}
                            className={cn("h-px border-b border-line p-[4px] align-top", c.isToday ? "bg-accent-soft/40" : i % 2 === 1 && "bg-surface-3/60")}
                          >
                            <Link
                              href={c.href}
                              aria-label={`${doc.name}, ${c.label}: ${cell.total} of ${perDay} slots booked`}
                              title={`${doc.name} · ${c.long}, ${c.label} · ${cell.total} of ${perDay} slots booked`}
                              className={cn(CELL_LINK, cell.total ? CELL_FILLED : CELL_EMPTY)}
                            >
                              <span className="flex items-baseline justify-between gap-[6px]">
                                <span
                                  className={cn(
                                    "text-[15px] font-semibold leading-[20px] tnum",
                                    cell.total ? "text-ink" : "text-ink-3"
                                  )}
                                >
                                  {cell.total}
                                </span>
                                <span className="text-micro text-ink-3 tnum">of {perDay}</span>
                              </span>
                              <Progress segments={segments(cell)} total={perDay} size="sm" />
                              <Breakdown cell={cell} />
                            </Link>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>

          {/* ── A narrower card: the same week as an agenda, one day at a time ── */}
          <ol className="divide-y divide-line @min-[875px]:hidden">
            {cols.map((c) => (
              <li key={c.iso}>
                <details open={c.isToday} className="group/day">
                  <summary
                    className={cn(
                      "flex cursor-pointer list-none items-center gap-[12px] px-gutter-sm py-[12px] outline-offset-[-2px] hover:bg-surface-3 active:bg-surface-2 [&::-webkit-details-marker]:hidden",
                      c.isToday && "bg-accent-soft/60"
                    )}
                  >
                    <span className="flex w-[44px] shrink-0 flex-col items-center rounded-control border border-line bg-surface py-[4px]">
                      <span className={cn("microlabel leading-[14px]", c.isToday && "text-accent")}>{c.weekday}</span>
                      <span className="text-section-title font-semibold text-ink tnum">{c.d.getDate()}</span>
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
                      <span className="flex flex-wrap items-baseline gap-x-[8px]">
                        <span className="text-body font-semibold text-ink">
                          {c.long}
                          {c.isToday && <span className="text-accent"> · Today</span>}
                        </span>
                        <span className="text-micro text-ink-3 tnum">
                          {c.totals.total} of {dayCapacity} booked
                          {c.totals.cancelled > 0 && ` · ${c.totals.cancelled} cancelled`}
                        </span>
                      </span>
                      <Progress segments={segments(c.totals)} total={dayCapacity} size="sm" />
                    </span>
                    <ChevronDown
                      size={16}
                      strokeWidth={2}
                      aria-hidden
                      className="shrink-0 text-ink-3 group-open/day:rotate-180 motion-safe:transition-transform"
                    />
                  </summary>
                  <div className="border-t border-line bg-surface-3/60 px-gutter-sm pb-[12px] pt-[4px]">
                    <Link
                      href={c.href}
                      className="my-[6px] inline-flex min-h-[36px] items-center gap-[4px] rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70"
                    >
                      Open the slot grid for {c.short}
                      <ChevronRight size={14} strokeWidth={2} aria-hidden />
                    </Link>
                    {departments.map((g) => (
                      <section key={g.department} className="mt-[8px]">
                        <h3 className="microlabel truncate px-[2px] pb-[4px] text-ink-2" title={g.department}>
                          {g.department}
                        </h3>
                        <ul className="overflow-clip rounded-control border border-line bg-surface">
                          {g.doctors.map((doc) => {
                            const cell = cellAt(doc, c.iso);
                            return (
                              <li key={doc.id} className="border-b border-line last:border-b-0">
                                <Link
                                  href={c.href}
                                  aria-label={`${doc.name}, ${c.label}: ${cell.total} of ${perDay} slots booked`}
                                  className="flex min-h-[52px] items-center gap-[12px] px-[12px] py-[8px] outline-offset-[-2px] hover:bg-accent-soft/50 active:bg-accent-soft"
                                >
                                  <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
                                    {/* A long name wraps rather than being cut short (no title here to read it from). */}
                                    <span className="break-words text-body font-medium text-ink">{doc.name}</span>
                                    <Breakdown cell={cell} />
                                  </span>
                                  <span className="flex w-[84px] shrink-0 flex-col items-end gap-[4px]">
                                    <span className={cn("text-label font-semibold tnum", cell.total ? "text-ink" : "text-ink-3")}>
                                      {cell.total}
                                      <span className="font-normal text-ink-3"> of {perDay}</span>
                                    </span>
                                    <Progress segments={segments(cell)} total={perDay} size="sm" />
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ol>
        </>
      )}
    </DashCard>
  );
}
