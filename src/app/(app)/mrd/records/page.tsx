import Link from "next/link";
import { FileCheck2, FileSearch, FileWarning, Files, Layers } from "lucide-react";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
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
          // Chapter names are long: on a phone the chips stay on one line and the row scrolls sideways
          // inside itself (with room for the focus ring), never the page.
          className="mb-[12px] max-sm:-mx-[4px] max-sm:overflow-x-auto max-sm:p-[4px] max-sm:[&_ul]:flex-nowrap"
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
                  Show all chapters
                </Link>
              ) : (
                <Link href="/mrd" className={buttonVariants({ variant: "secondary" })}>
                  Go to Coding Worklist
                </Link>
              )
            }
          />
        ) : (
          <Table aria-label="Case records">
            <THead>
              <tr>
                <TH className="min-w-[220px]">Patient</TH>
                <TH numeric className="w-[1%]">
                  Stay
                </TH>
                <TH className="min-w-[240px]">Primary Diagnosis</TH>
                <TH className="min-w-[96px]">Secondary</TH>
                <TH className="w-[1%]">Case Sheet</TH>
                <TH className="w-[1%]" srLabel="Action" />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.encounterId}>
                  <TD className="py-[10px]">
                    {/* One identity cell (UI-06): the visit type beside the name; UHID, age/sex and department under it. */}
                    <PatientCell
                      name={r.patientName}
                      uhid={r.uhid}
                      age={r.age}
                      sex={r.sex}
                      department={r.department}
                      trailing={<Badge tone="neutral">{r.encounterType.toUpperCase()}</Badge>}
                    />
                  </TD>
                  <TD numeric className="whitespace-nowrap text-label text-ink-2">
                    {r.stayDays > 0 ? `${r.stayDays} d` : "–"}
                  </TD>
                  <TD className="py-[10px]">
                    {r.primary ? (
                      <span className="flex min-w-0 items-start gap-[6px]">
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
                  </TD>
                  <TD className="py-[10px] text-label text-ink-3">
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
                  </TD>
                  <TD>
                    <CaseSheetMark sheet={r.sheet} />
                  </TD>
                  <TD className="text-right">
                    {/* UI-39: a record opens its coded case, read-only (coding happens once). */}
                    <Link
                      href={`/mrd/${r.encounterId}`}
                      aria-label={`View ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({ size: "sm", variant: "secondary" })}
                    >
                      View
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
