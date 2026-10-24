import Link from "next/link";
import { ChevronRight, Scissors } from "lucide-react";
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
  parseDateValue,
  surgeryStatusLabel,
  type SurgeryStatus,
} from "@/lib/surgery";
import { cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientCell } from "@/components/patient-cell";
import { STACK_860 } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { TextLink } from "@/components/ui/card";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { TONE_FILL } from "@/components/ui/tone";
import type { PatientOrder, SurgeryEventRow, SurgeryRow } from "./queries";

/**
 * The surgery area's shared pieces: the case status pill, the case list (the
 * surgery list and the patient record's Surgeries tab), a case's status history
 * and the orders a decision linked. Presentation only, on the design-system
 * tokens and the shared set (Badge, Table, PatientCell, Panel, EmptyState).
 */

/**
 * A case's status with its label and tone, the same shape as every other
 * status pill (a dot before the word). Also drawn by the dashboard's Theatre
 * panel (released), so its look stays exactly as it is.
 */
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
      <span className={tone === "warn" ? "block font-medium text-warn tnum" : "block font-medium text-ink tnum"}>{main}</span>
      {sub && <span className="mt-[2px] block text-caption text-ink-3 tnum">{sub}</span>}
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
          {notClosed ? <span className="font-medium text-warn"> · started, not closed</span> : null}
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
 * says so. The patient is one identity cell (UI-06: the name links to the
 * record, the UHID and age / sex under it); Open is the row's one action.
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
  // The surgery list (with the patient column) is a 900px table. Without the patient column (the patient
  // record's Surgeries tab, full width) it is a table from 860px of card, a 1024 window giving it about 900px,
  // and stacked records below (STACK_860), so the status and Open never go behind a sideways scroll.
  const stack = !showPatient;
  const S = STACK_860;
  /** A body cell: the shared TD on the list; on the record, a cell that stacks (with its caption, when labelled). */
  const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
    stack ? cn(S.cell, o.label && S.labelled, o.full && S.full, o.end && S.end, className) : cn(TD_LOOK, className);
  const nowrap = stack ? "@min-[860px]:whitespace-nowrap" : "whitespace-nowrap";
  // Two-line cells sit on 10px of padding in the table (wave 4); a stacked record sets its own rhythm.
  const roomy = stack ? "@min-[860px]:py-[10px]" : "py-[10px]";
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
            {canOpen && <TH role={stack ? "columnheader" : undefined} className="w-[88px]" srLabel="Open" />}
          </tr>
        </THead>
        <TBody role={stack ? "rowgroup" : undefined} className={stack ? S.body : undefined}>
          {rows.map((r) => (
            <TR key={r.id} role={stack ? "row" : undefined} className={stack ? S.row : undefined}>
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "When" : undefined}
                className={cell(cn(nowrap, roomy), { label: true })}
              >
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
                    <span className="mt-[2px] block text-caption text-ink-3">Preferred</span>
                  </>
                ) : (
                  "–"
                ))}
              </td>
              {showPatient && (
                <TD className="py-[10px]">
                  <PatientCell
                    name={r.patientName}
                    href={`/patients/${r.patientId}`}
                    uhid={r.uhid}
                    age={r.age}
                    sex={r.sex}
                    className="whitespace-nowrap"
                  />
                </TD>
              )}
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "Procedure" : undefined}
                className={cell(cn(stack ? undefined : "max-w-[300px]", roomy), { label: true, full: true })}
              >
                <span className={cn("block font-medium text-ink", stack && "@min-[860px]:max-w-[300px]")}>{r.procedureName}</span>
                {showReason && r.status === CANCELLED && r.statusReason && (
                  <span className="mt-[2px] block truncate text-caption text-ink-3" title={r.statusReason}>
                    Cancelled{r.statusAt ? ` ${fmtDateTime(r.statusAt)}` : ""}: {r.statusReason}
                  </span>
                )}
              </td>
              <td
                role={stack ? "cell" : undefined}
                data-label={stack ? "Surgeon" : undefined}
                className={cell(cn(nowrap, roomy, "text-ink-2"), { label: true })}
              >
                {r.surgeonName}
                <span className="mt-[2px] block text-caption text-ink-3">{r.specialty}</span>
              </td>
              <td role={stack ? "cell" : undefined} data-label={stack ? "Status" : undefined} className={cell(undefined, { label: true })}>
                <SurgeryBadge status={r.status} />
              </td>
              {canOpen && (
                <td role={stack ? "cell" : undefined} className={cell(stack ? undefined : "text-right", { end: true })}>
                  <Link
                    href={`/surgeries/${r.id}`}
                    className={cn(
                      "inline-flex min-h-[32px] items-center gap-[2px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]",
                      // The text lines up with the cell's edge: the right edge in the table, the left in a stacked record.
                      stack ? "-ml-[8px] @min-[860px]:ml-0 @min-[860px]:-mr-[8px]" : "-mr-[8px]"
                    )}
                    aria-label={`Open surgery: ${r.procedureName}`}
                  >
                    Open
                    <ChevronRight size={14} strokeWidth={2} aria-hidden />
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
      note={rows.length > 0 ? "Newest first" : undefined}
      bodyClassName="p-0"
      actions={rows.length > 0 ? planAction : undefined}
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
    <ul className="divide-y divide-line overflow-clip rounded-control border border-line bg-surface">
      {orders.map((o) => (
        <li key={`${o.kind}-${o.orderId}`} className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-[12px] py-[8px]">
          <span className="min-w-0 flex-1">
            <span className="block text-body-sm font-medium text-ink">{o.name}</span>
            <span className="block text-caption text-ink-3">
              {o.kind === "lab" ? "Laboratory" : "Radiology"} · ordered {fmtDate(o.orderedAt)}
            </span>
          </span>
          <Badge tone={o.tone} dot>
            {o.stage}
          </Badge>
          {o.correction && <Badge tone={o.kind === "lab" ? "warn" : "done"}>{o.correction}</Badge>}
          {o.reportHref && canOpenReports && (
            <TextLink href={o.reportHref} className="text-label">
              View report
            </TextLink>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A case's status history, oldest first, as a timeline: each move (from, to)
 * or reschedule with when and who, then the reason or the decision's notes and
 * what the decision kept (review-on day, investigations, linked orders). The
 * dot takes the new status's tone and is decorative; the pill says it in words.
 * A reschedule (the status stays the same) reads "Rescheduled", once per move.
 */
export function SurgeryTimeline({
  events,
  ordersOf,
}: {
  events: SurgeryEventRow[];
  /** The orders a decision linked, read against the patient's current orders. */
  ordersOf: (e: SurgeryEventRow) => PatientOrder[];
}) {
  return (
    <ol className="px-gutter-sm py-[16px] sm:px-gutter">
      {events.map((e, i) => {
        const moved = e.fromStatus !== e.toStatus;
        const tone = moved ? (SURGERY_TONE[e.toStatus as SurgeryStatus] ?? "neutral") : "info";
        const linked = ordersOf(e);
        return (
          <li key={e.id} className="relative pb-[18px] pl-[26px] last:pb-0">
            {i < events.length - 1 && (
              <span aria-hidden className="absolute -bottom-[3px] left-[4.5px] top-[19px] w-px bg-line" />
            )}
            <span
              aria-hidden
              className={cn("absolute left-0 top-[6px] h-[10px] w-[10px] rounded-full ring-[3px] ring-surface", TONE_FILL[tone])}
            />
            <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
              {moved ? (
                <span className="inline-flex flex-wrap items-center gap-[6px]">
                  {e.fromStatus && <span className="text-label text-ink-3">{surgeryStatusLabel(e.fromStatus)} to</span>}
                  <SurgeryBadge status={e.toStatus} />
                </span>
              ) : (
                <Badge tone="info" dot>
                  Rescheduled
                </Badge>
              )}
              <span className="text-label text-ink-3 tnum sm:ml-auto sm:text-right">
                {fmtDateTime(e.at)} · {e.userName ?? "Unknown user"}
              </span>
            </div>
            {e.reason && <p className="mt-[6px] whitespace-pre-line break-words text-body-sm text-ink-2">{e.reason}</p>}
            {e.detail?.reviewOn && (
              <p className="mt-[4px] text-caption text-ink-3 tnum">Review on {fmtDate(parseDateValue(e.detail.reviewOn))}</p>
            )}
            {e.detail?.investigationsRequired && (
              <p className="mt-[4px] whitespace-pre-line break-words text-caption text-ink-3">
                Investigations required: {e.detail.investigationsRequired}
              </p>
            )}
            {linked.length > 0 && (
              <p className="mt-[4px] break-words text-caption text-ink-3">Linked: {linked.map((o) => o.name).join(", ")}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
