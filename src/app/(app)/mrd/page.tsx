import Link from "next/link";
import { BookOpenText, FileCheck2, FileSearch, FileWarning, Files } from "lucide-react";
import { fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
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
          <Table aria-label="Coding worklist">
            <THead>
              <tr>
                <TH className="min-w-[200px]">Patient</TH>
                <TH className="min-w-[150px]">Consultant</TH>
                <TH className="w-[1%]">Closed</TH>
                <TH numeric className="w-[1%]">
                  Stay
                </TH>
                <TH className="min-w-[180px]">Diagnosis</TH>
                <TH className="w-[1%]">Case Sheet</TH>
                <TH className="w-[1%]" srLabel="Actions" />
              </tr>
            </THead>
            <TBody>
              {worklist.map((r) => (
                <TR key={r.encounterId}>
                  <TD className="py-[10px]">
                    {/* One identity cell (UI-06): the visit type beside the name, the UHID and age/sex under it. */}
                    <PatientCell
                      name={r.patientName}
                      uhid={r.uhid}
                      age={r.age}
                      sex={r.sex}
                      trailing={<Badge tone="neutral">{r.encounterType.toUpperCase()}</Badge>}
                    />
                  </TD>
                  <TD className="py-[10px] text-label text-ink-2">
                    {r.consultantName}
                    <span className="block text-[12px] leading-[16px] text-ink-3">{r.department}</span>
                  </TD>
                  <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDate(r.closedAt)}</TD>
                  <TD numeric className="whitespace-nowrap text-label text-ink-2">
                    {r.stayDays > 0 ? `${r.stayDays} d` : "–"}
                  </TD>
                  <TD className="max-w-[300px] py-[10px] text-label text-ink-2">
                    {/* UI-39: two lines, then the full diagnosis in a tooltip (the coder triages on it). */}
                    <span data-diagnosis className="line-clamp-2 whitespace-normal" title={r.diagnosis ?? undefined}>
                      {r.diagnosis ?? "–"}
                    </span>
                  </TD>
                  <TD>
                    <CaseSheetMark sheet={r.sheet} />
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/mrd/${r.encounterId}`}
                      aria-label={`${codes ? "Code" : "View"} ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({ size: "sm", variant: "secondary" })}
                    >
                      {codes ? "Code" : "View"}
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
