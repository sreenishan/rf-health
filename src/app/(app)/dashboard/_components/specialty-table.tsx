import { Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { OpdSlice } from "../../reports/_lib/report-data";
import { RankBar } from "../../reports/_lib/report-ui";
import { QuietLine, SectionTitle, TextLink } from "./ui";

/**
 * Activity by specialty: OPD visits in the period beside the period before
 * (the tally Reports & MIS prints as "By department"), and who is in a bed now
 * under each specialty (the bed board's occupants). Rows follow the
 * specialty master's order. On a wide screen it sits in the narrower right
 * stack, so the bar column gives way there to keep specialty names on one line.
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
    <Panel
      bodyClassName="p-0"
      title={<SectionTitle title="Activity by specialty" note={dates} />}
    >
      {names.length === 0 ? (
        <QuietLine>No OPD visits or inpatients in this period.</QuietLine>
      ) : (
        <Table density="compact" className="min-w-0">
          <caption className="sr-only">
            OPD visits by specialty for {dates} with the previous period, and inpatients in a bed now
          </caption>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>Specialty</TH>
              <TH numeric className="w-[60px] max-sm:whitespace-normal sm:w-[150px] xl:w-[118px] 2xl:w-[150px]">
                OPD visits
              </TH>
              <TH numeric className="w-[64px] max-sm:whitespace-normal sm:w-[80px]">
                Previous
              </TH>
              <TH numeric className="w-[76px] max-sm:whitespace-normal sm:w-[96px]">
                In beds now
              </TH>
            </TR>
          </THead>
          <TBody>
            {names.map((name) => {
              const n = now.get(name) ?? 0;
              return (
                <TR key={name}>
                  <TD className="break-words font-medium">{name}</TD>
                  <TD numeric>
                    <span className="flex items-center justify-end gap-[10px]">
                      <span aria-hidden className="hidden w-[72px] sm:block xl:w-[44px] 2xl:w-[72px]">
                        <RankBar value={n} max={max} />
                      </span>
                      <span className="min-w-[24px] font-semibold tnum">{n}</span>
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
          <tfoot className="border-t-2 border-ink">
            <TR className="hover:bg-transparent">
              <TD className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink">Total</TD>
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
      <p className="flex flex-wrap gap-x-[10px] gap-y-[4px] border-t border-line px-[20px] py-[10px] text-[12.5px] text-ink-3">
        {quiet.length > 0 && (
          <span>
            No activity: {quiet.slice(0, 6).join(" · ")}
            {quiet.length > 6 && ` and ${quiet.length - 6} more`}
          </span>
        )}
        <TextLink href={reports}>OPD by department in Reports &amp; MIS</TextLink>
      </p>
    </Panel>
  );
}
