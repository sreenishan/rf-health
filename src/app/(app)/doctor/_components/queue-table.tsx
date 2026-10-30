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
import { SECOND, STATUS_SLOT, TH_PAIR } from "@/components/queue-table-classes";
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
 * header pinned under the app header from 660px of card (a 768 tablet and the
 * 1024 window with the rail kept open too), and the same rows laid out as
 * stacked patient rows (name, priority and status first, the action always in
 * reach) on a phone. The switch measures the card (`@container`), so it follows
 * the sidebar. Five columns (Batch 8, D8 remainder): the age and sex follow the
 * UHID (UI-06), the consultant sits under the department ("Department /
 * Consultant") and the status above the action ("Status / Action").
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
            <th role="columnheader" scope="col" className={cn(TH, TH_PAIR)}>
              <span className="whitespace-nowrap">Department /</span> Consultant
            </th>
            <th role="columnheader" scope="col" className={TH}>
              Vitals
            </th>
            <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
              Status / Action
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

                {/* Patient: name (the row's first link), UHID and age/sex (UI-06), then the casualty triage. */}
                <td role="cell" className={cn(CELL, "order-first col-span-2 pr-[136px]")}>
                  <div className="min-w-0 @min-[1040px]:min-w-[150px]">
                    <OpenConsultationLink
                      encounterId={r.id}
                      marksInConsultation={consults && !done}
                      className="rounded-[4px] text-[15px] font-semibold leading-[20px] text-ink underline-offset-2 transition-colors hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none @min-[660px]:text-body"
                    >
                      {r.name}
                    </OpenConsultationLink>
                    {/* The dot ends the UHID's line when the age and sex go under it, never starts the next. */}
                    <span className="mt-[1px] block text-[12px] leading-[16px] text-ink-3">
                      <span className="font-mono tnum">{r.uhid}</span>
                      <span aria-hidden className="mx-[5px]">
                        ·
                      </span>
                      <wbr />
                      <span className="tnum whitespace-nowrap">{ageSex(r.age, r.sex)}</span>
                    </span>
                    <QueueTriageBadge level={r.level} />
                  </div>
                </td>

                {/* Department / Consultant: one cell, the consultant on the second line. */}
                <td role="cell" data-label="Department / Consultant" className={cn(CELL, LABELLED, "text-ink-2")}>
                  <span className="block break-words @min-[660px]:text-[13px] @min-[1040px]:min-w-[150px] @min-[1090px]:min-w-[162px]">
                    {r.department}
                  </span>
                  <span className={SECOND}>
                    {r.consultantName}
                    {/* In the table the marker sits under the name, never beside it, so it adds no width to the
                        column; the name's line, 1px and the 16px marker stay no taller than the patient cell. */}
                    {r.mine && (
                      <YouMarker className="@min-[660px]:ml-0 @min-[660px]:mt-px @min-[660px]:flex @min-[660px]:h-[16px] @min-[660px]:w-fit" />
                    )}
                  </span>
                </td>

                <td
                  role="cell"
                  data-label="Vitals"
                  className={cn(CELL, LABELLED, "col-span-2")}
                >
                  {/* In the table a reading may wrap inside itself, so a long vitals line never widens the table past its card. */}
                  <div className="@min-[660px]:max-w-[200px] @min-[660px]:[&_.whitespace-nowrap]:whitespace-normal">
                    <VitalsInline v={r.vitals} />
                  </div>
                </td>

                {/* Status / Action: the status top right of a stacked row, above the action in the table; the
                    action full width on a phone. */}
                <td role="cell" className={cn(CELL, "col-span-2")}>
                  <span className={STATUS_SLOT}>
                    <QueueStatusBadge status={r.status} />
                  </span>
                  <div className="w-full @min-[660px]:w-min">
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
