import Link from "next/link";
import { Scissors } from "lucide-react";
import {
  CANCELLED,
  COMPLETED,
  DEFERRED,
  FIT,
  INVESTIGATIONS,
  NOT_FIT,
  SCHEDULED,
  SURGERY_TONE,
  durationLabel,
  surgeryStatusLabel,
  type SurgeryStatus,
} from "@/lib/surgery";
import { ageSex, cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { STACK_860 } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { PatientOrder, SurgeryRow } from "./queries";

/** A case's status with its label and tone, the same shape as every other badge. */
export function SurgeryBadge({ status }: { status: string }) {
  return (
    <Badge tone={SURGERY_TONE[status as SurgeryStatus] ?? "neutral"} dot>
      {surgeryStatusLabel(status)}
    </Badge>
  );
}

/** Two lines: what matters about when, for the row's status, and the date behind it. */
function When({ row, now }: { row: SurgeryRow; now: Date }) {
  const line = (main: React.ReactNode, sub?: React.ReactNode, tone?: "warn") => (
    <>
      <span className={tone === "warn" ? "block font-medium text-warn tnum" : "block font-medium tnum"}>{main}</span>
      {sub && <span className="block text-[12px] text-ink-3 tnum">{sub}</span>}
    </>
  );
  switch (row.status) {
    case SCHEDULED:
    case COMPLETED: {
      const at = row.scheduledAt;
      if (!at) return line("Not scheduled");
      const notClosed = row.status === SCHEDULED && at.getTime() < now.getTime();
      return line(
        fmtDate(at),
        <>
          {fmtTime(at)}
          {row.durationMinutes ? ` · ${durationLabel(row.durationMinutes)}` : null}
          {notClosed ? <span className="text-warn"> · started, not closed</span> : null}
        </>
      );
    }
    case DEFERRED:
      return line(row.reviewOn ? `Review on ${fmtDate(row.reviewOn)}` : "Deferred", row.decisionAt ? `Deferred ${fmtDate(row.decisionAt)}` : undefined);
    case INVESTIGATIONS:
      return line("Investigations", row.decisionAt ? `Asked for ${fmtDate(row.decisionAt)}` : undefined);
    case FIT:
      return line(
        row.tentativeDate ? `Tentative ${fmtDate(row.tentativeDate)}` : "No date yet",
        row.decisionAt ? `Fit since ${fmtDate(row.decisionAt)}` : undefined
      );
    case NOT_FIT:
      return line("Not fit", row.decisionAt ? fmtDate(row.decisionAt) : undefined);
    case CANCELLED:
      return line("Cancelled", row.statusAt ? fmtDate(row.statusAt) : undefined);
    default:
      return line(
        row.tentativeDate ? `Tentative ${fmtDate(row.tentativeDate)}` : "No date yet",
        `Planned ${fmtDate(row.createdAt)}`
      );
  }
}

/**
 * The case list used by the surgery list and the patient record. Columns:
 * when, theatre, patient, procedure, surgeon, status. `showPatient` is off on
 * the patient's own record. A theatre that is only preferred, not reserved,
 * says so.
 */
export function SurgeriesTable({
  rows,
  showPatient = true,
  canOpen,
  showReason = false,
  now = new Date(),
}: {
  rows: SurgeryRow[];
  showPatient?: boolean;
  /** Only roles that can open the case record get the link. */
  canOpen: boolean;
  /** Closed lists say why a case was cancelled. */
  showReason?: boolean;
  now?: Date;
}) {
  // The surgery list (with the patient column) is unchanged: a 900px table. Without the patient column (the
  // patient record's Surgeries tab, full width) it is a table from 860px of card, a 1024 window giving it about
  // 900px, and stacked records below (STACK_860), so the status and Open never go behind a sideways scroll.
  const stack = !showPatient;
  const S = STACK_860;
  /** A body cell: the shared TD on the list; on the record, a cell that stacks (with its caption, when labelled). */
  const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
    stack ? cn(S.cell, o.label && S.labelled, o.full && S.full, o.end && S.end, className) : cn(TD_LOOK, className);
  const nowrap = stack ? "@min-[860px]:whitespace-nowrap" : "whitespace-nowrap";
  const table = (
      <Table
        role={stack ? "table" : undefined}
        className={stack ? S.table : "min-w-[900px]"}
      >
        <THead role={stack ? "rowgroup" : undefined} className={stack ? S.head : undefined}>
          <tr role={stack ? "row" : undefined}>
            <TH role={stack ? "columnheader" : undefined} className="w-[170px]">
              When
            </TH>
            <TH role={stack ? "columnheader" : undefined} className="w-[120px]">
              Theatre
            </TH>
            {showPatient && <TH>Patient</TH>}
            <TH role={stack ? "columnheader" : undefined}>Procedure</TH>
            <TH role={stack ? "columnheader" : undefined}>Surgeon</TH>
            <TH role={stack ? "columnheader" : undefined} className="w-[160px]">
              Status
            </TH>
            {canOpen && <TH role={stack ? "columnheader" : undefined} className="w-[72px]" srLabel="Open" />}
          </tr>
        </THead>
        <TBody role={stack ? "rowgroup" : undefined} className={stack ? S.body : undefined}>
          {rows.map((r) => (
            <TR key={r.id} role={stack ? "row" : undefined} className={stack ? S.row : undefined}>
              <td role={stack ? "cell" : undefined} data-label={stack ? "When" : undefined} className={cell(nowrap, { label: true })}>
                <When row={r} now={now} />
              </td>
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "Theatre" : undefined}
                className={cell(cn(nowrap, "text-ink-2"), { label: true })}
              >
                {r.theatre ?? (r.preferredTheatre ? (
                  <>
                    {r.preferredTheatre}
                    <span className="block text-[12px] text-ink-3">Preferred</span>
                  </>
                ) : (
                  "–"
                ))}
              </td>
              {showPatient && (
                <TD>
                  <Link href={`/patients/${r.patientId}`} className="block whitespace-nowrap font-semibold text-ink hover:text-accent">
                    {r.patientName}
                  </Link>
                  <span className="block font-mono text-[11.5px] text-ink-3 tnum">
                    {r.uhid} · {ageSex(r.age, r.sex)}
                  </span>
                </TD>
              )}
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "Procedure" : undefined}
                className={cell(stack ? undefined : "max-w-[300px]", { label: true, full: true })}
              >
                <span className={cn("block font-medium text-ink", stack && "@min-[860px]:max-w-[300px]")}>{r.procedureName}</span>
                {showReason && r.status === CANCELLED && r.statusReason && (
                  <span className="block truncate text-[12px] text-ink-3" title={r.statusReason}>
                    Cancelled{r.statusAt ? ` ${fmtDateTime(r.statusAt)}` : ""}: {r.statusReason}
                  </span>
                )}
              </td>
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "Surgeon" : undefined}
                className={cell(cn(nowrap, "text-ink-2"), { label: true })}
              >
                {r.surgeonName}
                <span className="block text-[12px] text-ink-3">{r.specialty}</span>
              </td>
              <td role={stack ? "cell" : undefined} data-label={stack ? "Status" : undefined} className={cell(undefined, { label: true })}>
                <SurgeryBadge status={r.status} />
              </td>
              {canOpen && (
                <td role={stack ? "cell" : undefined} className={cell(stack ? undefined : "text-right", { end: true })}>
                  <Link
                    href={`/surgeries/${r.id}`}
                    className="text-[13px] font-medium text-accent hover:underline"
                    aria-label={`Open surgery: ${r.procedureName}`}
                  >
                    Open
                  </Link>
                </td>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
  );
  return stack ? <div className="@container">{table}</div> : table;
}

/** The shared TD's own look (default density), for the list's cells written as plain <td>. */
const TD_LOOK = "h-[48px] px-[12px] align-middle text-ink first:pl-gutter last:pr-gutter";

/** The Surgeries tab of a patient record: every case, newest first. */
export function PatientSurgeries({
  patientName,
  rows,
  canOpen,
  planAction,
  otListAction,
}: {
  patientName: string;
  rows: SurgeryRow[];
  canOpen: boolean;
  /** "Plan Surgery", for the roles that can plan one (and only while a specialty performs surgery). */
  planAction: React.ReactNode;
  /** The surgery list, for roles that can open it but not plan. */
  otListAction: React.ReactNode;
}) {
  return (
    <Panel
      title="Surgeries"
      bodyClassName="p-0"
      actions={rows.length > 0 ? planAction ?? <span className="text-[12.5px] text-ink-3">Newest first</span> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Scissors strokeWidth={1.5} />}
          title="No surgeries on record"
          message={`Surgery cases planned for ${patientName} appear here with their review, theatre, time and status.`}
          action={planAction ?? otListAction}
        />
      ) : (
        <SurgeriesTable rows={rows} showPatient={false} canOpen={canOpen} showReason />
      )}
    </Panel>
  );
}

/** Existing orders linked to an investigations decision, each with where it stands now. */
export function LinkedOrders({ orders, canOpenReports }: { orders: PatientOrder[]; canOpenReports: boolean }) {
  return (
    <ul className="divide-y divide-line rounded-[8px] border border-line">
      {orders.map((o) => (
        <li key={`${o.kind}-${o.orderId}`} className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-[12px] py-[8px]">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-ink">{o.name}</span>
            <span className="block text-[12px] text-ink-3">
              {o.kind === "lab" ? "Laboratory" : "Radiology"} · ordered {fmtDate(o.orderedAt)}
            </span>
          </span>
          <Badge tone={o.tone} dot>
            {o.stage}
          </Badge>
          {o.correction && <Badge tone={o.kind === "lab" ? "warn" : "done"}>{o.correction}</Badge>}
          {o.reportHref && canOpenReports && (
            <Link href={o.reportHref} className="text-[12.5px] font-medium text-accent hover:underline">
              View report
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
