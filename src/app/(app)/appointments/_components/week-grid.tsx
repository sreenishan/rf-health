import Link from "next/link";
import { CalendarDays } from "lucide-react";
import type { Consultant } from "@/lib/db";
import { cn, fmtDate } from "@/lib/utils";
import { Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { isSameDay, isoDate, withParams } from "../_lib/scheduling";
import { FillMeter } from "../_lib/scheduling-ui";

export type WeekCell = { total: number; confirmed: number; arrived: number; seen: number; noShow: number };

export const emptyWeekCell = (): WeekCell => ({ total: 0, confirmed: 0, arrived: 0, seen: 0, noShow: 0 });

/**
 * Seven days from the chosen date: consultants down, days across. Each cell is
 * how many of that clinic's slots are held, with a fill meter against the day's
 * capacity, and links into that day's grid. All counts come from page.tsx.
 */
export function WeekGrid({
  days,
  today,
  range,
  doctors,
  grid,
  dayTotals,
  perDay,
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
}) {
  return (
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
                const cell = grid.get(`${c.id}|${isoDate(d)}`) ?? emptyWeekCell();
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
  );
}
