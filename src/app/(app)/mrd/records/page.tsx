import Link from "next/link";
import { FileCheck2, FileSearch, FileWarning, Files, Layers } from "lucide-react";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/filter-chips";
import { PatientCell } from "@/components/patient-cell";
import { getCaseRecords, recordChapters } from "../_lib/data";
import { Code, DiagnosisTypeBadge, CaseSheetMark } from "../_lib/ui";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table on a tablet and every laptop (from 660px of card, STACK_660), stacked records on a phone. The name and
 * the diagnosis wrap under lower floors. In a card under 860px the visit type may go under a long name, the
 * primary diagnosis's title under its Primary mark and code, and a case sheet part's words take two lines, so the
 * list needs at most about 660px there: it fits a 768 tablet's card (about 703px with a scrollbar) and the 1024
 * window's with the labelled rail kept open (about 679px).
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";

/**
 * The coded register. Every episode medical records has already coded,
 * filterable by ICD-10 chapter: how a records room is actually browsed.
 *
 * The register's figures on the shared figure card; the chapter filter as the
 * shared filter chips (plain GET links, so Back and a shared URL keep the
 * chapter); one identity cell per row (PatientCell, UI-06: the visit type
 * beside the name, the UHID, age/sex and department under it). No page
 * breadcrumb: the app header's is the one trail (#21). The heading links the
 * Coding Worklist, where the old breadcrumb led, the way each of the wave's
 * sibling lists links the other (Billable Encounters and Bill History,
 * Pre-Authorisation and Claims), with the menu's icon for it.
 *
 * UI-39: each row opens its coded case read-only ("View <name>, <UHID>" to
 * /mrd/<encounterId>), the secondary codes are listed rather than counted,
 * the primary title wraps to two lines, and the case-sheet mark says each
 * part's state in words with an icon.
 */
export default async function CaseRecordsPage({
  searchParams,
}: {
  searchParams: Promise<{ chapter?: string }>;
}) {
  await requirePageAccess();
  const { chapter } = await searchParams;
  const all = await getCaseRecords();
  const chapters = recordChapters(all);
  const rows = chapter ? all.filter((r) => r.codes.some((c) => c.chapter === chapter)) : all;
  const incomplete = all.filter((r) => !r.sheet.complete).length;

  const figures: FigureCardItem[] = [
    { label: "Coded Records", value: all.length, icon: FileCheck2 },
    {
      label: "Incomplete Sheets",
      value: incomplete,
      icon: FileWarning,
      // Work still to do: amber, never red (mrd/_lib/ui.tsx).
      tone: incomplete > 0 ? "warn" : "default",
    },
    { label: "Chapters Represented", value: chapters.length, icon: Layers },
  ];

  return (
    <>
      <PageHeader
        title="Case Records"
        subtitle={`${all.length} coded episode${all.length === 1 ? "" : "s"}`}
        actions={
          <Link href="/mrd" className={buttonVariants({ variant: "secondary" })}>
            <FileSearch size={14} strokeWidth={2} aria-hidden />
            Coding Worklist
          </Link>
        }
      />

      <FigureCard label="Case records summary" figures={figures} size="md" />

      {chapters.length > 0 && (
        <FilterChips
          label="ICD-10 chapters"
          pendingIndicator
          // Chapter names are long: on a phone the chips wrap onto further rows and a long name onto a second
          // line inside its chip, so every chapter is in view and none hides behind a sideways scroll.
          className="mb-[12px] max-sm:[&_a]:h-auto! max-sm:[&_a]:min-h-[36px] max-sm:[&_a]:whitespace-normal max-sm:[&_a]:py-[6px]"
          items={[
            { href: "/mrd/records", label: "All chapters", current: !chapter, count: all.length },
            ...chapters.map((c) => ({
              href: `/mrd/records?chapter=${encodeURIComponent(c.chapter)}`,
              label: c.chapter,
              current: chapter === c.chapter,
              count: c.records,
            })),
          ]}
        />
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Files strokeWidth={1.75} />}
            title="No case records"
            message="Nothing has been coded yet under this filter."
            action={
              chapter ? (
                <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
                  Show All Chapters
                </Link>
              ) : (
                <Link href="/mrd" className={buttonVariants({ variant: "secondary" })}>
                  Go to Coding Worklist
                </Link>
              )
            }
          />
        ) : (
          // A table on a tablet and wider, stacked records on a phone (STACK_660): the codes, the case sheet and
          // View never go behind a sideways scroll.
          <div className="@container">
          <Table role="table" aria-label="Case records" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="min-w-[140px]">
                  Patient
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Stay
                </TH>
                <TH role="columnheader" className="min-w-[160px]">
                  Primary Diagnosis
                </TH>
                <TH role="columnheader" className="min-w-[96px]">
                  Secondary
                </TH>
                <TH role="columnheader" className="w-[1%]">
                  Case Sheet
                </TH>
                <TH role="columnheader" className="w-[1%]" srLabel="Action" />
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => (
                <TR key={r.encounterId} role="row" className={S.row}>
                  <td role="cell" className={cell(ROOMY, { full: true })}>
                    {/* One identity cell (UI-06): the visit type beside the name; UHID, age/sex and department under it. */}
                    <PatientCell
                      name={r.patientName}
                      uhid={r.uhid}
                      age={r.age}
                      sex={r.sex}
                      department={r.department}
                      trailing={<Badge tone="neutral">{r.encounterType.toUpperCase()}</Badge>}
                      wrapTrailing
                    />
                  </td>
                  <td role="cell" data-label="Stay" className={cell("tnum tabular-nums whitespace-nowrap text-label text-ink-2 @min-[660px]:text-right", { label: true })}>
                    {r.stayDays > 0 ? `${r.stayDays} d` : "–"}
                  </td>
                  <td role="cell" data-label="Primary Diagnosis" className={cell(ROOMY, { label: true, full: true })}>
                    {r.primary ? (
                      <span className="flex min-w-0 flex-wrap items-start gap-[6px] @min-[860px]:flex-nowrap">
                        <DiagnosisTypeBadge type="primary" />
                        <Code>{r.primary.code}</Code>
                        {/* UI-39: the title wraps to two lines, then its tooltip. */}
                        <span
                          data-diagnosis
                          className="line-clamp-2 min-w-0 max-w-[320px] whitespace-normal text-label text-ink-2"
                          title={r.primary.title}
                        >
                          {r.primary.title}
                        </span>
                      </span>
                    ) : (
                      "–"
                    )}
                  </td>
                  <td role="cell" data-label="Secondary" className={cell(cn(ROOMY, "text-label text-ink-3"), { label: true })}>
                    {/* UI-39: the secondary codes themselves, not a "+N" count; each title in its tooltip. */}
                    {r.secondaries.length > 0 ? (
                      <ul data-secondary-codes className="flex max-w-[200px] flex-wrap gap-[4px]">
                        {r.secondaries.map((c) => (
                          <li key={c.id}>
                            <Code title={c.title}>
                              {c.code}
                              <span className="sr-only">, {c.title}</span>
                            </Code>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      "–"
                    )}
                  </td>
                  <td role="cell" data-label="Case Sheet" className={cell(undefined, { label: true })}>
                    <CaseSheetMark sheet={r.sheet} />
                  </td>
                  <td role="cell" className={cell(undefined, { end: true })}>
                    {/* UI-39: a record opens its coded case, read-only (coding happens once). */}
                    <Link
                      href={`/mrd/${r.encounterId}`}
                      aria-label={`View ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({ size: "sm", variant: "secondary" })}
                    >
                      View
                    </Link>
                  </td>
                </TR>
              ))}
            </TBody>
          </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
