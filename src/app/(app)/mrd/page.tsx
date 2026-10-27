import Link from "next/link";
import { BookOpenText, FileCheck2, FileSearch, FileWarning, Files } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_680, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PatientCell } from "@/components/patient-cell";
import { getCodingWorklist, getCaseRecords, mrdPosition } from "./_lib/data";
import { CaseSheetMark } from "./_lib/ui";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * A table on a tablet and every laptop (from 680px of card, STACK_680), stacked records on a phone. The name,
 * the consultant and the diagnosis wrap under lower floors, so the worklist fits a 768 tablet's card (about
 * 718px) and a 1024 window's (about 900px).
 */
const S = STACK_680;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[680px]:py-[10px]";

/**
 * The coding backlog: finished episodes with no ICD-10 code against them yet,
 * oldest discharge first. This is the desk's entire job: work the list to zero.
 *
 * Laid out as the released worklists are (#20-#22): the desk's figures on the
 * shared figure card, then the worklist with one identity cell per row
 * (PatientCell, UI-06: the name, the visit type beside it, the UHID and age/sex
 * under it), so the case sheet and the row's action stay in view at 1024px.
 * UI-39: the diagnosis wraps to two lines (its tooltip holds the rest) and the
 * case-sheet mark says each part's state in words with an icon.
 *
 * Test hooks: each row's "Code <name>, <UHID>" (or "View ...") link to
 * /mrd/<encounterId>.
 */
export default async function MrdWorklistPage() {
  const user = await requirePageAccess();
  // Coding is medical records': anyone else (the administrator, D-09) views the case.
  const codes = canAct(user.role, "codeEncounter");
  const now = new Date();
  const worklist = await getCodingWorklist(now);
  const records = await getCaseRecords(undefined, now);
  const pos = await mrdPosition(worklist, records);

  if (pos.masterSize === 0) {
    // Masters is the administrator's: the medical records desk is told whom to ask, not given a link it cannot open.
    const canOpenMaster = canAccess(user.role, "/masters/icd");
    return (
      <>
        <PageHeader title="Coding Worklist" subtitle="Medical Records" />
        <Panel bodyClassName="p-0">
          <EmptyState
            icon={<FileSearch strokeWidth={1.75} />}
            title="No ICD-10 master loaded"
            message={
              canOpenMaster
                ? "Coding needs a code list to search against. Load the ICD-10 master from Masters before this worklist can be worked."
                : "Coding needs a code list to search against. Ask the administrator to load the ICD-10 master in Masters; this worklist can be worked once it is there."
            }
            action={
              canOpenMaster ? (
                <Link href="/masters/icd" className={buttonVariants({ variant: "secondary" })}>
                  Go to ICD-10 Master
                </Link>
              ) : undefined
            }
          />
        </Panel>
      </>
    );
  }

  const figures: FigureCardItem[] = [
    { label: "To Code", value: pos.toCode, icon: FileSearch },
    {
      label: "Incomplete Sheets",
      value: pos.incompleteSheets,
      icon: FileWarning,
      // Work still to do: amber, never red (mrd/_lib/ui.tsx).
      tone: pos.incompleteSheets > 0 ? "warn" : "default",
    },
    { label: "Coded Records", value: pos.codedRecords, icon: FileCheck2 },
    { label: "ICD-10 Master", value: `${pos.masterSize} codes`, icon: BookOpenText },
  ];

  return (
    <>
      <PageHeader
        title="Coding Worklist"
        subtitle={`${worklist.length} episode${worklist.length === 1 ? "" : "s"} awaiting a code`}
        actions={
          <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
            <Files size={14} strokeWidth={2} aria-hidden />
            Case Records
          </Link>
        }
      />

      <FigureCard label="Coding summary" figures={figures} size="md" />

      <Panel bodyClassName="p-0">
        {worklist.length === 0 ? (
          <EmptyState
            icon={<FileSearch strokeWidth={1.75} />}
            title="Nothing waiting to be coded"
            message="Every discharged and billed episode already carries a diagnosis code."
            action={
              <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
                View Case Records
              </Link>
            }
          />
        ) : (
          // A table on a tablet and wider, stacked records on a phone (STACK_680): the case sheet and Code never
          // go behind a sideways scroll.
          <div className="@container">
            <Table role="table" aria-label="Coding worklist" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="min-w-[100px]">
                    Consultant
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Closed
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Stay
                  </TH>
                  <TH role="columnheader" className="min-w-[120px]">
                    Diagnosis
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Case Sheet
                  </TH>
                  <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {worklist.map((r) => (
                  <TR key={r.encounterId} role="row" className={S.row}>
                    <td role="cell" className={cell(ROOMY, { full: true })}>
                      {/* One identity cell (UI-06): the visit type beside the name, the UHID and age/sex under it. */}
                      <PatientCell
                        name={r.patientName}
                        uhid={r.uhid}
                        age={r.age}
                        sex={r.sex}
                        trailing={<Badge tone="neutral">{r.encounterType.toUpperCase()}</Badge>}
                      />
                    </td>
                    <td role="cell" data-label="Consultant" className={cell(cn(ROOMY, "text-label text-ink-2"), { label: true })}>
                      {r.consultantName}
                      <span className="block text-caption text-ink-3">{r.department}</span>
                    </td>
                    <td role="cell" data-label="Closed" className={cell("whitespace-nowrap text-label tnum text-ink-2", { label: true })}>
                      {fmtDate(r.closedAt)}
                    </td>
                    <td
                      role="cell"
                      data-label="Stay"
                      className={cell("tnum tabular-nums whitespace-nowrap text-label text-ink-2 @min-[680px]:text-right", { label: true })}
                    >
                      {r.stayDays > 0 ? `${r.stayDays} d` : "–"}
                    </td>
                    <td
                      role="cell"
                      data-label="Diagnosis"
                      className={cell(cn(ROOMY, "text-label text-ink-2 @min-[680px]:max-w-[300px]"), { label: true, full: true })}
                    >
                      {/* UI-39: two lines, then the full diagnosis in a tooltip (the coder triages on it). */}
                      <span data-diagnosis className="line-clamp-2 whitespace-normal" title={r.diagnosis ?? undefined}>
                        {r.diagnosis ?? "–"}
                      </span>
                    </td>
                    <td role="cell" data-label="Case Sheet" className={cell(undefined, { label: true })}>
                      <CaseSheetMark sheet={r.sheet} />
                    </td>
                    <td role="cell" className={cell(undefined, { end: true })}>
                      <Link
                        href={`/mrd/${r.encounterId}`}
                        aria-label={`${codes ? "Code" : "View"} ${r.patientName}, ${r.uhid}`}
                        className={buttonVariants({ size: "sm", variant: "secondary" })}
                      >
                        {codes ? "Code" : "View"}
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
