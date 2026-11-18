import Link from "next/link";
import { CalendarDays, CalendarOff, Inbox, Send } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { applyLeave } from "@/app/actions/leave";
import { fmtDateTime } from "@/lib/utils";
import {
  LEAVE_STATUS_LABEL,
  LEAVE_STATUS_TONE,
  LEAVE_TEXT_MAX,
  fmtBalance,
  fmtDays,
  fmtLeaveDates,
  routeLabel,
} from "@/lib/leave";
import type { BalanceLine, LeaveRow } from "@/lib/leave-data";

/**
 * The pieces the leave screens share (hospital feedback step 5d): the views
 * of My Leave, a list of requests, the balances and the application form.
 * Presentation only; each page reads its rows and decides what the login may
 * see before passing them in.
 */

const S = STACK_652;
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/** My Leave's views: own leave, the requests awaiting this login's decision (managers and approvers only), the team calendar. */
export function LeaveTabs({
  current,
  approver,
  awaiting,
}: {
  current: "mine" | "approvals" | "calendar";
  approver: boolean;
  awaiting: number;
}) {
  return (
    <TabNav
      label="Leave views"
      pendingIndicator
      items={[
        { href: "/leave", label: "My Leave", icon: CalendarOff, current: current === "mine" },
        ...(approver
          ? [
              {
                href: "/leave/approvals",
                label: "Awaiting My Approval",
                icon: Inbox,
                current: current === "approvals",
                count: awaiting > 0 ? awaiting : null,
              },
            ]
          : []),
        { href: "/leave/calendar", label: "Team Calendar", icon: CalendarDays, current: current === "calendar" },
      ]}
    />
  );
}

/** The flags a request carries beside its dates: retrospective. */
function Flags({ r }: { r: Pick<LeaveRow, "retrospective"> }) {
  if (!r.retrospective) return null;
  return (
    <Badge tone="info" className="ml-[6px] align-middle">
      Retrospective
    </Badge>
  );
}

/**
 * A list of leave requests. `showStaff` adds whose leave it is (approvers'
 * and Staff Leave's lists); `showRoute` says who decides a pending one.
 */
export function LeaveTable({
  rows,
  showStaff = false,
  showRoute = false,
  label,
}: {
  rows: LeaveRow[];
  showStaff?: boolean;
  showRoute?: boolean;
  /** The table's accessible name. */
  label: string;
}) {
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <TR role="row">
            {showStaff && <TH role="columnheader">Staff</TH>}
            <TH role="columnheader">Leave</TH>
            <TH role="columnheader">Applied</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
          </TR>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((r) => (
            <TR key={r.id} role="row" className={S.row}>
              {showStaff && (
                <td role="cell" className={stackCell(S, { full: true })}>
                  <span className="block font-medium text-ink">{r.staffName}</span>
                  <span className="block text-caption text-ink-3">
                    {r.employeeNo} · {r.department}
                  </span>
                </td>
              )}
              <td role="cell" data-label={showStaff ? "Leave" : undefined} className={stackCell(S, showStaff ? { label: true } : { full: true })}>
                <span className="block font-medium text-ink">
                  {fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)}
                  <Flags r={r} />
                </span>
                <span className="block text-caption text-ink-3">
                  {r.typeName} · {fmtDays(r.days)}
                </span>
                <span className="block break-words text-caption text-ink-3">{r.reason}</span>
              </td>
              <td role="cell" data-label="Applied" className={stackCell(S, { label: true }, "text-ink-2")}>
                {fmtDateTime(r.appliedAt)}
                {r.appliedBy !== r.staffUserId && r.appliedByName && (
                  <span className="block text-caption text-ink-3">by {r.appliedByName}</span>
                )}
              </td>
              <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                <Badge tone={LEAVE_STATUS_TONE[r.status]} dot>
                  {LEAVE_STATUS_LABEL[r.status]}
                </Badge>
                {r.status === "pending" && showRoute && (
                  <span className="mt-[4px] block text-caption text-ink-3">Decides: {routeLabel(r.route)}</span>
                )}
                {(r.status === "approved" || r.status === "rejected") && r.decidedByName && (
                  <span className="mt-[4px] block text-caption text-ink-3">by {r.decidedByName}</span>
                )}
                {r.status === "cancelled" && r.cancelledByName && (
                  <span className="mt-[4px] block text-caption text-ink-3">by {r.cancelledByName}</span>
                )}
              </td>
              <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                <Link
                  href={`/leave/${r.id}`}
                  aria-label={`Open the leave of ${r.staffName}, ${fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)}`}
                  className={ROW_ACTION}
                >
                  Open
                </Link>
              </td>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

/** One staff member's balances for a year, one tile per leave type. */
export function BalanceTiles({ lines, year }: { lines: BalanceLine[]; year: number }) {
  return (
    <ul className="grid grid-cols-1 gap-[12px] sm:grid-cols-2 xl:grid-cols-4" aria-label={`Leave balances, ${year}`}>
      {lines.map((b) => {
        const left = b.allotted === null ? null : b.allotted - b.used;
        return (
          <li key={b.leaveTypeId} className="rounded-control border border-line bg-surface-2 px-[14px] py-[12px]">
            <p className="text-label font-medium text-ink-2">{b.typeName}</p>
            {left === null ? (
              <>
                <p className="mt-[4px] text-[20px] font-semibold leading-[26px] text-ink-3">No balance</p>
                <p className="text-caption text-ink-3">Unpaid. Use it for leave beyond a balance.</p>
              </>
            ) : (
              <>
                <p className="mt-[4px] text-[20px] font-semibold leading-[26px] text-ink tnum">
                  {fmtBalance(left)}
                  <span className="ml-[4px] text-body-sm font-normal text-ink-3">left of {fmtBalance(b.allotted ?? 0)}</span>
                </p>
                <p className="text-caption text-ink-3">
                  {fmtBalance(b.used)} used
                  {b.pending > 0 && ` · ${fmtBalance(b.pending)} awaiting approval`}
                </p>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The plain-words rule for counting days, shown under every application form. */
export const DAY_COUNT_NOTE =
  "Days are calendar days, from the first to the last day inclusive: weekends and holidays are counted. A half day counts as 0.5 and is for a single day only. Dates before today are allowed and are marked retrospective.";

/**
 * Apply for leave. For the signed-in staff member, or (with `staffChoices`)
 * on behalf of a staff member without a login. `values` refills the choices
 * and dates after a refusal (never the reason).
 */
export function ApplyForm({
  types,
  values,
  staffChoices,
}: {
  types: { id: number; name: string; tracksBalance: boolean }[];
  values: { leaveTypeId?: string; from?: string; to?: string; halfDay?: string; staffId?: string };
  staffChoices?: { id: number; name: string; employeeNo: string; department: string }[];
}) {
  if (types.length === 0) {
    return <p className="text-body-sm text-ink-3">No leave type is active yet. The administrator adds them in Masters, Leave Types.</p>;
  }
  return (
    <form action={applyLeave}>
      <NoImplicitSubmit />
      <SubmissionToken />
      <FieldGrid>
        {staffChoices && (
          <Field label="Staff Member" required span={12} hint="Staff without a login. Anyone with a login applies on My Leave.">
            <Select name="staffId" required defaultValue={values.staffId ?? ""}>
              <option value="" disabled>
                Choose a staff member…
              </option>
              {staffChoices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.employeeNo}, {s.department})
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Leave Type" required span={12}>
          <Select name="leaveTypeId" required defaultValue={values.leaveTypeId ?? ""}>
            <option value="" disabled>
              Choose a type…
            </option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.tracksBalance ? "" : " (unpaid)"}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From" required span={6}>
          <Input type="date" name="from" required defaultValue={values.from ?? ""} />
        </Field>
        <Field label="To" span={6} hint="Leave empty for a single day.">
          <Input type="date" name="to" defaultValue={values.to ?? ""} />
        </Field>
        <div className="col-span-12">
          <label className="flex min-h-[36px] cursor-pointer items-center gap-[8px] text-body text-ink">
            <input type="checkbox" name="halfDay" value="1" defaultChecked={values.halfDay === "1"} className="h-[16px] w-[16px] accent-accent" />
            Half day
          </label>
          <p className="mt-[2px] text-caption text-ink-3">A single day only: From and To the same day, or To left empty.</p>
        </div>
        <Field label="Reason" required span={12}>
          <Textarea name="reason" required maxLength={LEAVE_TEXT_MAX} rows={3} />
        </Field>
      </FieldGrid>
      <p className="mt-[12px] text-caption text-ink-3">{DAY_COUNT_NOTE}</p>
      <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
        <SubmitButton>
          <Send size={15} strokeWidth={2} aria-hidden />
          Apply for Leave
        </SubmitButton>
      </div>
    </form>
  );
}
