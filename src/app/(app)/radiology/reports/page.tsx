import Link from "next/link";
import { FileCheck, Files, Printer, ScanLine } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits } from "@/components/nowrap-units";
import { FigureCard } from "@/components/figure-card";
import { ListSearch, ListSearchEmpty } from "@/components/list-search";
import { PatientCell } from "@/components/patient-cell";
import { addendaFor, reportedRows } from "../_lib/queries";
import { ClampedText, StudyCell } from "../_lib/ui";
import { requirePageAccess } from "@/lib/auth";
import { listMatches, listQuery } from "@/lib/list-search";

export const dynamic = "force-dynamic";

/**
 * A table on a tablet and every laptop (from 660px of card, STACK_660), stacked records on a phone. The names,
 * the study (on a 100px floor) and the impression wrap, and the report time keeps its date and its time as units,
 * so the list needs at most about 620px: it fits a 768 tablet's card (about 703px with a scrollbar) and the 1024
 * window's with the labelled rail kept open (about 679px).
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";

/**
 * Reported studies — every study a radiologist has signed, newest first. The
 * impression is carried in the list because it is the line a ward round wants;
 * the full report is one click away on the letterhead. A report with addenda
 * (GAP-008) says how many, beside its study.
 *
 * Presentation (Wave 5): the figures are the wave's one figure card
 * (src/components/figure-card.tsx), the per-modality counts one cell of it; each row names the
 * patient in one identity cell (UI-06), shows the impression on up to two
 * lines with the whole of it in its tooltip and the addendum badge in the
 * Study cell (UI-16), and folds the radiologist under the time it was signed.
 * The addendum badge takes the warn tone of the lab's "Amended" badge, which
 * means the same (UI-24, decision D24 line 9).
 *
 * UI-37: a search over the list, a plain GET filter (`?q=`; the shared
 * ListSearch bar and src/lib/list-search.ts, as on Released Reports and the
 * dispensing worklist): it narrows the studies already read by the patient's
 * name, UHID, study or modality. The figures always count the whole archive.
 */
export default async function ReportedStudiesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePageAccess();
  const query = listQuery((await searchParams).q);
  const now = new Date();
  const rows = await reportedRows();
  const addenda = await addendaFor(rows.map((r) => r.order.id));
  const today = rows.filter((r) => r.report && sameDay(r.report.reportedAt, now)).length;

  const shown = query
    ? rows.filter((r) => listMatches([r.patient.name, r.patient.uhid, r.order.studyName, r.order.modality], query))
    : rows;

  const byModality = new Map<string, number>();
  for (const r of rows) {
    byModality.set(r.order.modality, (byModality.get(r.order.modality) ?? 0) + 1);
  }

  return (
    <>
      <PageHeader
        title="Reported Studies"
        subtitle={`Imaging department · ${fmtDate(now)}`}
        actions={
          <Link href="/radiology" className={buttonVariants({ variant: "secondary" })}>
            <ScanLine size={14} strokeWidth={2} aria-hidden />
            Worklist
          </Link>
        }
      />

      {/* ── Figures: reported today, on file, and the count per modality (the
          wave's one figure card; the modalities under the two counts on a
          phone). */}
      {rows.length > 0 && (
        <FigureCard
          label="Reported studies summary"
          figures={[
            { label: "Reported Today", value: today, icon: FileCheck },
            { label: "Reports on File", value: rows.length, icon: Files },
            {
              label: "By Modality",
              icon: ScanLine,
              content: (
                <dl className="mt-[8px] flex flex-wrap gap-x-[24px] gap-y-[10px]">
                  {[...byModality.entries()].map(([m, n]) => (
                    <div key={m} className="flex min-w-0 flex-col">
                      <dt className="text-label text-ink-3">{m}</dt>
                      <dd>
                        <FigureValue value={n.toLocaleString("en-IN")} size="sm" />
                      </dd>
                    </div>
                  ))}
                </dl>
              ),
            },
          ]}
        />
      )}

      <Panel title="Signed Reports" note="newest first" bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<FileCheck strokeWidth={1.75} />}
            title="No study has been reported yet"
            message="A study appears here once a radiologist signs its report. Performed studies waiting to be read are on the worklist."
            action={
              <Link href="/radiology" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Go to the Worklist
              </Link>
            }
          />
        ) : (
          <>
            {/* UI-37: a plain GET filter over the list (no server action, so no NoImplicitSubmit: Enter searches). */}
            <ListSearch
              action="/radiology/reports"
              label="Search reported studies"
              placeholder="Patient, UHID, study or modality"
              query={query}
              shown={shown.length}
              total={rows.length}
              noun={["study", "studies"]}
            />

            {shown.length === 0 ? (
              <ListSearchEmpty
                action="/radiology/reports"
                title={`No reported study matches “${query}”`}
                message="Search by the patient's name, UHID, study or modality."
              />
            ) : (
              // A table on a tablet and wider, stacked records on a phone (STACK_660): the Addendum badge and the
              // Report link never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" aria-label="Reported studies" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <tr role="row">
                      <TH role="columnheader">Patient</TH>
                      {/* The two-line impression keeps at least 128px, taken from Study's share. */}
                      <TH role="columnheader" className="w-[20%] min-w-[100px]">
                        Study
                      </TH>
                      <TH role="columnheader" className="min-w-[128px]">
                        Impression
                      </TH>
                      <TH role="columnheader" className="w-[150px]">
                        Reported
                      </TH>
                      <TH role="columnheader" className="w-[112px]" srLabel="Print" />
                    </tr>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {shown.map((r) => {
                      const added = addenda.get(r.order.id)?.length ?? 0;
                      return (
                        <TR key={r.order.id} role="row" className={S.row}>
                          <td role="cell" className={cell(ROOMY, { full: true })}>
                            <PatientCell
                              name={r.patient.name}
                              href={`/radiology/report/${r.order.id}`}
                              uhid={r.patient.uhid}
                              age={r.patient.age}
                              sex={r.patient.sex}
                            />
                          </td>
                          <td role="cell" data-label="Study" className={cell(ROOMY, { label: true })}>
                            <StudyCell name={r.order.studyName} modality={r.order.modality}>
                              {added > 0 && (
                                <Badge tone="warn">{added === 1 ? "Addendum" : `${added} addenda`}</Badge>
                              )}
                            </StudyCell>
                          </td>
                          <td role="cell" data-label="Impression" className={cell(cn(ROOMY, "text-label text-ink"), { label: true })}>
                            <ClampedText text={r.report?.impression} />
                          </td>
                          <td role="cell" data-label="Reported" className={cell(ROOMY, { label: true })}>
                            <div className="tnum text-label text-ink-2">
                              <DateTimeUnits at={r.report?.reportedAt} />
                            </div>
                            <div className="mt-[2px] text-caption text-ink-3">
                              {r.reportedBy?.name ?? "–"}
                            </div>
                          </td>
                          <td role="cell" className={cell(undefined, { end: true })}>
                            <Link
                              href={`/print/radiology-report/${r.order.id}`}
                              aria-label={`Report ${r.order.studyName}, ${r.patient.name}, ${r.patient.uhid}`}
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                            >
                              <Printer size={13} strokeWidth={2} aria-hidden className="text-ink-3" />
                              Report
                            </Link>
                          </td>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
