import Link from "next/link";
import { FileSearch } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { StatValue } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { ClinicalMix } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { HeaderFigure, ShareBar, SubHead } from "../_lib/report-ui";

/**
 * Clinical mix: what the hospital actually treated, by ICD-10 code.
 *
 * This panel depends on medical records having coded the encounter, which
 * happens after discharge. So it leads with coding coverage: how many of the
 * closed encounters in this period carry a code at all. Without that figure a
 * short list of diagnoses reads as "we treated four things" when it means
 * "four of forty encounters have been coded".
 */
const TOP_N = 8;

/**
 * On a phone a diagnosis wraps between its words in place of the shared table's one-line sideways scroll (D22),
 * as the footfall tables do: the code, the count and the share bar stay in view.
 */
const PHONE_WRAP = "max-sm:[&_td]:whitespace-normal";

export function ClinicalMixPanel({ mix, range }: { mix: ClinicalMix; range: DateRange }) {
  const uncoded = Math.max(0, mix.codeable - mix.coded);
  const coverage = mix.codeable === 0 ? 0 : Math.round((mix.coded / mix.codeable) * 100);
  const shown = mix.diagnoses.slice(0, TOP_N);
  const rest = mix.diagnoses.length - shown.length;
  const max = mix.diagnoses.reduce((m, d) => Math.max(m, d.count), 0);

  return (
    <Panel
      className="col-span-12 min-[1760px]:col-span-5"
      bodyClassName="p-0"
      title="Clinical Mix"
      note="ICD-10 coding of encounters in period"
      actions={mix.diagnoses.length > 0 ? <HeaderFigure value={mix.diagnoses.length} label="Codes" /> : null}
    >
      {/* ── Coverage first: the denominator the list below sits on ───────── */}
      <div className="grid grid-cols-2 gap-x-[16px] border-b border-line px-gutter-sm py-[14px]">
        <StatValue
          label="Encounters Coded"
          value={mix.coded}
          size="md"
          note={`of ${mix.codeable} closed in period`}
          aside={
            <Progress
              total={mix.codeable}
              segments={[
                { value: mix.coded, tone: "ok", label: "coded" },
                { value: uncoded, tone: "warn", label: "uncoded" },
              ]}
              className="w-[72px] shrink-0"
            />
          }
        />
        <StatValue
          label="Coverage"
          value={coverage}
          unit="%"
          size="md"
          tone={mix.codeable === 0 ? "quiet" : coverage >= 90 ? "ok" : "warn"}
          note={uncoded > 0 ? `${uncoded} awaiting coding` : "nothing pending"}
        />
      </div>

      {mix.diagnoses.length === 0 ? (
        <EmptyState
          icon={<FileSearch />}
          title="No coded diagnosis in this period"
          message={
            mix.codeMasterSize === 0
              ? "The ICD-10 master is empty, so no encounter can be coded yet. Load the codes in masters, then medical records can code the closed encounters."
              : `${mix.codeable} encounter${mix.codeable === 1 ? " is" : "s are"} closed and eligible for coding between these dates, and none carries a code yet.`
          }
          action={
            <>
              {mix.codeMasterSize === 0 && (
                <Link href="/masters/icd" className={buttonVariants({ variant: "secondary", size: "md" })}>
                  ICD-10 Master
                </Link>
              )}
              <Link href="/mrd" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Coding Worklist
              </Link>
            </>
          }
        />
      ) : (
        <>
          <SubHead title="Top diagnoses" right={`${mix.diagnoses.reduce((n, d) => n + d.count, 0)} codings`} />
          <Table density="compact" className={PHONE_WRAP}>
            <caption className="sr-only">Most frequent ICD-10 diagnoses for encounters in {range.label}</caption>
            <THead>
              <TR>
                <TH className="w-[76px]">Code</TH>
                <TH>Diagnosis</TH>
                <TH numeric className="w-[48px]">
                  n
                </TH>
                <TH className="w-[84px]">Share</TH>
              </TR>
            </THead>
            <TBody>
              {shown.map((d) => (
                <TR key={d.code}>
                  <TD className="text-label font-medium text-ink-2 tnum">{d.code}</TD>
                  <TD className="break-words">
                    {d.title}
                    {d.primary > 0 && (
                      <Badge tone="neutral" className="ml-[6px]">
                        {d.primary} primary
                      </Badge>
                    )}
                  </TD>
                  <TD numeric className="font-semibold">
                    {d.count}
                  </TD>
                  <TD>
                    <ShareBar value={d.count} max={max} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {rest > 0 && (
            <p className="border-t border-line px-gutter-sm py-[8px] text-caption text-ink-3">
              + {rest} further {rest === 1 ? "code" : "codes"} recorded once or twice
            </p>
          )}

          {mix.chapters.length > 0 && (
            <>
              <SubHead title="By chapter" right={`${mix.chapters.length}`} className="border-t" />
              <ul className="flex flex-wrap gap-[6px] px-gutter-sm py-[12px]">
                {mix.chapters.map((c) => (
                  <li
                    key={c.label}
                    className="inline-flex items-center gap-[6px] rounded-chip border border-line bg-surface-3 px-[8px] py-[3px] text-label text-ink-2"
                  >
                    {c.label}
                    <span className="font-semibold text-ink tnum">{c.count}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
