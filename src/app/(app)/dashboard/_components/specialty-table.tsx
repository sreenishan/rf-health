import { Stethoscope } from "lucide-react";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { OpdSlice } from "../../reports/_lib/report-data";
import { RankBar } from "../../reports/_lib/report-ui";
import { CardHeader, DashCard, DashEmpty, TextLink } from "./ui";

/**
 * Activity by specialty: OPD visits in the period beside the period before
 * (the tally Reports & MIS prints as "By department"), and who is in a bed now
 * under each specialty (the bed board's occupants). Rows follow the
 * specialty master's order.
 *
 * The card is its own size container (`@container/spec`): it sits in a
 * narrower stack on wide screens, so the bar beside OPD visits shows only
 * when the card itself has room, keeping specialty names on one line.
 */
export function SpecialtyTable({
  departments,
  prevDepartments,
  opdTotal,
  prevOpdTotal,
  inBeds,
  occupied,
  activeSpecialties,
  rank,
  dates,
  reports,
}: {
  departments: OpdSlice[];
  prevDepartments: OpdSlice[];
  opdTotal: number;
  prevOpdTotal: number;
  /** Occupied beds by the occupant's department. */
  inBeds: Map<string, number>;
  /** The bed board's occupied count (the sum of `inBeds`). */
  occupied: number;
  activeSpecialties: string[];
  rank: (name: string) => number;
  dates: string;
  reports: string;
}) {
  const now = new Map(departments.map((d) => [d.label, d.count]));
  const before = new Map(prevDepartments.map((d) => [d.label, d.count]));
  const names = [...new Set([...now.keys(), ...before.keys(), ...inBeds.keys()])].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b)
  );
  const max = departments.reduce((m, d) => Math.max(m, d.count), 0);
  const quiet = activeSpecialties.filter((s) => !names.includes(s));

  return (
    <DashCard aria-labelledby="specialty-title" className="@container/spec">
      <CardHeader id="specialty-title" title="Activity by specialty" note={dates} />
      {names.length === 0 ? (
        <DashEmpty icon={<Stethoscope aria-hidden />} title="No OPD visits or inpatients in this period." />
      ) : (
        <Table density="compact" className="min-w-0">
          <caption className="sr-only">
            OPD visits by specialty for {dates} with the previous period, and inpatients in a bed now
          </caption>
          <THead className="bg-surface-2">
            <TR className="hover:bg-transparent">
              <TH className="max-sm:whitespace-normal">Specialty</TH>
              <TH numeric className="w-[64px] max-sm:whitespace-normal @xl/spec:w-[150px]">
                OPD visits
              </TH>
              <TH numeric className="w-[72px] max-sm:whitespace-normal @xl/spec:w-[88px]">
                Previous
              </TH>
              <TH numeric className="w-[76px] max-sm:whitespace-normal @xl/spec:w-[100px]">
                In beds now
              </TH>
            </TR>
          </THead>
          <TBody>
            {names.map((name) => {
              const n = now.get(name) ?? 0;
              return (
                <TR key={name}>
                  <TD className="break-words font-medium leading-[18px] max-sm:whitespace-normal">{name}</TD>
                  <TD numeric>
                    <span className="flex items-center justify-end gap-[10px]">
                      <span aria-hidden className="hidden w-[72px] @xl/spec:block">
                        <RankBar value={n} max={max} className="h-[4px] rounded-full [&>span]:rounded-full" />
                      </span>
                      <span className={`min-w-[24px] font-semibold tnum ${n === 0 ? "text-ink-3" : "text-ink"}`}>{n}</span>
                    </span>
                  </TD>
                  <TD numeric className="text-ink-2">
                    {before.get(name) ?? 0}
                  </TD>
                  <TD numeric className="text-ink-2">
                    {inBeds.get(name) ?? 0}
                  </TD>
                </TR>
              );
            })}
          </TBody>
          <tfoot className="border-t border-line-2 bg-surface-2">
            <TR className="hover:bg-transparent">
              <TH scope="row" className="h-[40px] border-b-0 text-ink group-data-[density=compact]/table:h-[40px]">
                Total
              </TH>
              <TD numeric className="font-semibold">
                {opdTotal}
              </TD>
              <TD numeric className="font-semibold">
                {prevOpdTotal}
              </TD>
              <TD numeric className="font-semibold">
                {occupied}
              </TD>
            </TR>
          </tfoot>
        </Table>
      )}
      <p className="flex flex-wrap items-center gap-x-[12px] gap-y-[4px] border-t border-line px-gutter-sm py-[10px] text-label text-ink-3 sm:px-gutter">
        {quiet.length > 0 && (
          <span className="min-w-0">
            No activity: {quiet.slice(0, 6).join(" · ")}
            {quiet.length > 6 && ` and ${quiet.length - 6} more`}
          </span>
        )}
        <TextLink href={reports}>OPD by department in Reports &amp; MIS</TextLink>
      </p>
    </DashCard>
  );
}
