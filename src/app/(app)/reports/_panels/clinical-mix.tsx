import Link from "next/link";
import { FileSearch } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { ClinicalMix } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { Figure, Meter, PanelTitle, RankBar, SubHead } from "../_lib/report-ui";

/**
 * Clinical mix — what the hospital actually treated, by ICD-10 code.
 *
 * This panel depends on medical records having coded the encounter, which
 * happens after discharge. So it leads with coding coverage: how many of the
 * closed encounters in this period carry a code at all. Without that figure a
 * short list of diagnoses reads as "we treated four things" when it means
 * "four of forty encounters have been coded".
 */
const TOP_N = 8;

export function ClinicalMixPanel({ mix, range }: { mix: ClinicalMix; range: DateRange }) {
  const uncoded = Math.max(0, mix.codeable - mix.coded);
  const coverage = mix.codeable === 0 ? 0 : Math.round((mix.coded / mix.codeable) * 100);
  const shown = mix.diagnoses.slice(0, TOP_N);
  const rest = mix.diagnoses.length - shown.length;
  const max = mix.diagnoses.reduce((m, d) => Math.max(m, d.count), 0);

  return (
    <Panel
      className="col-span-12 2xl:col-span-5"
      bodyClassName="p-0"
      title={<PanelTitle title="Clinical Mix" note="ICD-10 coding of encounters in period" />}
      actions={
        mix.diagnoses.length > 0 ? (
          <span className="flex items-baseline gap-2">
            <span className="tnum text-[13px] font-semibold text-ink">{mix.diagnoses.length}</span>
            <span className="microlabel">Codes</span>
          </span>
        ) : null
      }
    >
      {/* ── Coverage first: the denominator the list below sits on ───────── */}
      <div className="flex items-center gap-6 border-b border-line px-[20px] py-2.5">
        <Figure
          label="Encounters Coded"
          value={mix.coded}
          size="md"
          note={`of ${mix.codeable} closed in period`}
          after={
            <Meter
              total={mix.codeable}
              segments={[
                { value: mix.coded, className: "bg-ok", label: "coded" },
                { value: uncoded, className: "bg-warn", label: "uncoded" },
              ]}
              className="w-[72px]"
            />
          }
        />
        <Figure
          label="Coverage"
          value={coverage}
          unit="%"
          size="md"
          tone={mix.codeable === 0 ? "muted" : coverage >= 90 ? "ok" : "warn"}
          note={uncoded > 0 ? `${uncoded} awaiting coding` : "nothing pending"}
        />
      </div>

      {mix.diagnoses.length === 0 ? (
        <EmptyState
          icon={<FileSearch size={26} strokeWidth={1.5} />}
          title="No coded diagnosis in this period"
          message={
            mix.codeMasterSize === 0
              ? "The ICD-10 master is empty, so no encounter can be coded yet. Load the codes in masters, then medical records can code the closed encounters."
              : `${mix.codeable} encounter${mix.codeable === 1 ? " is" : "s are"} closed and eligible for coding between these dates, and none carries a code yet.`
          }
          action={
            <div className="flex items-center gap-2">
              {mix.codeMasterSize === 0 && (
                <Link
                  href="/masters/icd"
                  className={buttonVariants({ variant: "secondary", size: "md" })}
                >
                  ICD-10 master
                </Link>
              )}
              <Link href="/mrd" className={buttonVariants({ size: "md" })}>
                Coding worklist
              </Link>
            </div>
          }
        />
      ) : (
        <>
          <SubHead
            title="Top diagnoses"
            right={`${mix.diagnoses.reduce((n, d) => n + d.count, 0)} codings`}
          />
          <Table density="compact">
            <caption className="sr-only">
              Most frequent ICD-10 diagnoses for encounters in {range.label}
            </caption>
            <THead>
              <TR>
                <TH className="w-[64px]">Code</TH>
                <TH>Diagnosis</TH>
                <TH numeric className="w-[38px]">
                  n
                </TH>
                <TH className="w-[56px] pr-2.5">Share</TH>
              </TR>
            </THead>
            <TBody>
              {shown.map((d) => (
                <TR key={d.code}>
                  <TD className="tnum text-[12px] font-medium text-ink-2">{d.code}</TD>
                  <TD className="truncate">
                    {d.title}
                    {d.primary > 0 && (
                      <Badge tone="neutral" className="ml-1.5 px-1.5 py-[2px] text-[10px]">
                        {d.primary} primary
                      </Badge>
                    )}
                  </TD>
                  <TD numeric className="font-semibold">
                    {d.count}
                  </TD>
                  <TD className="pr-2.5">
                    <RankBar value={d.count} max={max} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {rest > 0 && (
            <p className="border-t border-line px-[20px] py-1.5 text-[11px] text-ink-3">
              + {rest} further {rest === 1 ? "code" : "codes"} recorded once or twice
            </p>
          )}

          {mix.chapters.length > 0 && (
            <>
              <SubHead title="By chapter" right={`${mix.chapters.length}`} className="border-t" />
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-2.5 py-2">
                {mix.chapters.map((c) => (
                  <span key={c.label} className="text-[11.5px] text-ink-2">
                    {c.label}
                    <span className="tnum ml-1.5 font-semibold text-ink">{c.count}</span>
                  </span>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
