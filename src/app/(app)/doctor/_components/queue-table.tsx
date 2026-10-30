import { ClipboardList } from "lucide-react";
import Link from "next/link";
import type { Vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus, type VisitClosure } from "@/lib/constants";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { fromEarlierDay } from "@/lib/casualty";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { VitalsInline } from "../_lib/vitals";
import { QueueRowActions, QueueStatusBadge, QueueTriageBadge } from "./queue-badges";
import { CELL, LABELLED, ROW, TABLE_MODE, TH } from "./queue-table-classes";
import { YouMarker } from "@/components/you-marker";
import { OpenConsultationLink } from "@/components/open-consultation-link";

/** One visit on the queue, with what the page already read for it. */
export type QueueRow = {
  id: number;
  startedAt: Date;
  status: string;
  department: string;
  name: string;
  uhid: string;
  age: number;
  sex: string;
  consultantName: string;
  level: string | null;
  /** Latest vitals on the visit (latestByEncounter), if any. */
  vitals: Vitals | undefined;
  /** Closures this role may record on the visit (closuresOffered). */
  offered: VisitClosure[];
  /** The signed-in doctor is the visit's consultant: the row says "You" (D-42). */
  mine?: boolean;
};

/**
 * The queue itself, in the order the page sorted it, or the empty state.
 * Presentation only: rows arrive sorted and filtered.
 *
 * One structure at every width (./queue-table-classes.ts): a real table with a
 * header pinned under the app header when the card is wide enough for the
 * eight columns, and the same rows laid out as compact patient rows (name,
 * priority and status first, the action always in reach) when it is not.
 * The switch measures the card (`@container`), so it follows the sidebar.
 *
 * Test hooks to keep: one `table tbody tr` (role row) per visit containing the
 * UHID, department and status text; the patient name is the row's FIRST link
 * and points at /doctor/consult/<id>; the triage `[data-acuity]` and
 * `[data-close-visit]` elements live inside the row.
 *
 * D-36 (owner decision A): for the doctor, a visit's name before Consulted
 * does what Open Consultation does (marks it In Consultation, then opens it;
 * @/components/open-consultation-link); otherwise it only opens the visit.
 */
export function QueueTable({ rows, now, consults }: { rows: QueueRow[]; now: Date; consults: boolean }) {
  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState
          variant="compact"
          className="py-[24px]"
          icon={<ClipboardList strokeWidth={1.75} />}
          title="No OPD patients booked for today"
          message="Visits booked by the front desk land here the moment they are created, with the nurse's vitals alongside so you can read them before opening the note."
          action={
            <Link href="/doctor/inpatients" className={buttonVariants({ variant: "primary", size: "md" })}>
              Go to Inpatients
            </Link>
          }
        />
      </Card>
    );
  }

  return (
    <Card className="@container">
      <table
        role="table"
        aria-label="OPD queue"
        className={cn("block w-full border-separate border-spacing-0 text-body", TABLE_MODE.table)}
      >
        <thead role="rowgroup" className={cn("hidden", TABLE_MODE.thead)}>
          <tr role="row">
            <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
              Time
            </th>
            <th role="columnheader" scope="col" className={TH}>
              Patient
            </th>
            <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
              Age/Sex
            </th>
            <th role="columnheader" scope="col" className={TH}>
              Department
            </th>
            <th role="columnheader" scope="col" className={TH}>
              Consultant
            </th>
            <th role="columnheader" scope="col" className={TH}>
              Vitals
            </th>
            <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
              Status
            </th>
            <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className={cn("block divide-y divide-line", TABLE_MODE.tbody)}>
          {rows.map((r) => {
            const done =
              ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) >=
              ENCOUNTER_STATUS_ORDER.indexOf("consulted");
            const earlier = fromEarlierDay(r.startedAt, now);
            return (
              <tr key={r.id} role="row" className={ROW}>
                {/* Time: the booked time, and the date when the visit was carried from an earlier day. */}
                <td role="cell" data-label="Time" className={cn(CELL, LABELLED, "tnum whitespace-nowrap")}>
                  <span className="block font-medium text-ink">{fmtTime(r.startedAt)}</span>
                  {earlier && (
                    <span className="mt-[2px] block text-[12px] font-medium leading-[16px] text-warn">
                      {fmtDate(r.startedAt)}
                    </span>
                  )}
                </td>

                {/* Patient: name (the row's first link), UHID, then the casualty triage. */}
                <td
                  role="cell"
                  className={cn(
                    CELL,
                    "order-first col-span-2 pr-[136px]",
                    "@min-[640px]:col-span-3 @min-[640px]:row-start-1 @min-[640px]:pr-0"
                  )}
                >
                  <div className="min-w-0 @min-[1040px]:min-w-[150px]">
                    <OpenConsultationLink
                      encounterId={r.id}
                      marksInConsultation={consults && !done}
                      className="rounded-[4px] text-[15px] font-semibold leading-[20px] text-ink underline-offset-2 transition-colors hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none @min-[1040px]:text-body"
                    >
                      {r.name}
                    </OpenConsultationLink>
                    <span className="mt-[1px] block font-mono text-[12px] leading-[16px] tnum text-ink-3">
                      {r.uhid}
                    </span>
                    <QueueTriageBadge level={r.level} />
                  </div>
                </td>

                <td role="cell" data-label="Age/Sex" className={cn(CELL, LABELLED, "tnum whitespace-nowrap text-ink-2")}>
                  {ageSex(r.age, r.sex)}
                </td>

                <td role="cell" data-label="Department" className={cn(CELL, LABELLED, "text-ink-2")}>
                  <span className="block break-words @min-[1040px]:min-w-[150px] @min-[1040px]:text-[13px] @min-[1090px]:min-w-[162px]">
                    {r.department}
                  </span>
                </td>

                <td role="cell" data-label="Consultant" className={cn(CELL, LABELLED, "text-ink-2")}>
                  <span className="block break-words @min-[1040px]:min-w-[144px] @min-[1040px]:text-[13px]">
                    {r.consultantName}
                    {/* In the table the marker sits under the name, never beside it: beside it, it widened the
                        Consultant column, which the table took from Patient and Vitals, so their lines wrapped
                        and the rows grew. Under the name it adds no width, and the name's line (20px), 1px and
                        the 16px marker are no taller than the patient's name and UHID beside it (37px). */}
                    {r.mine && (
                      <YouMarker className="@min-[1040px]:ml-0 @min-[1040px]:mt-px @min-[1040px]:flex @min-[1040px]:h-[16px] @min-[1040px]:w-fit" />
                    )}
                  </span>
                </td>

                <td
                  role="cell"
                  data-label="Vitals"
                  className={cn(CELL, LABELLED, "col-span-2 @min-[640px]:col-span-4")}
                >
                  {/* In the table a reading may wrap inside itself, so a long vitals line never widens the table past its card. */}
                  <div className="@min-[1040px]:max-w-[200px] @min-[1040px]:[&_.whitespace-nowrap]:whitespace-normal">
                    <VitalsInline v={r.vitals} />
                  </div>
                </td>

                {/* Status: top right of a compact row, its own column in the table. */}
                <td
                  role="cell"
                  className={cn(
                    CELL,
                    "absolute right-[16px] top-[14px] whitespace-nowrap",
                    "@min-[640px]:static @min-[640px]:col-start-4 @min-[640px]:row-start-1 @min-[640px]:justify-self-start @min-[640px]:self-start"
                  )}
                >
                  <QueueStatusBadge status={r.status} />
                </td>

                {/* Actions: full width on a phone, a fixed column beside the details otherwise. */}
                <td
                  role="cell"
                  className={cn(
                    CELL,
                    "col-span-2",
                    "@min-[640px]:col-span-1 @min-[640px]:col-start-5 @min-[640px]:row-span-3 @min-[640px]:row-start-1 @min-[640px]:self-center"
                  )}
                >
                  <div className="w-full @min-[1040px]:w-min">
                    <QueueRowActions encounterId={r.id} done={done} consults={consults} offered={r.offered} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
