import { ClipboardList } from "lucide-react";
import Link from "next/link";
import type { Vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus, type VisitClosure } from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { fromEarlierDay } from "@/lib/casualty";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { VitalsInline } from "../_lib/vitals";
import { QueueRowActions, QueueStatusBadge, QueueTriageBadge } from "./queue-badges";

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
};

/**
 * The queue itself, in the order the page sorted it, or the empty state.
 * Presentation only: rows arrive sorted and filtered.
 *
 * Test hooks to keep: one `table tbody tr` (role row) per visit containing the
 * UHID, department and status text; the patient name is the row's FIRST link
 * and points at /doctor/consult/<id>; the triage `[data-acuity]` and
 * `[data-close-visit]` elements live inside the row.
 */
export function QueueTable({ rows, now, consults }: { rows: QueueRow[]; now: Date; consults: boolean }) {
  return (
    <Panel bodyClassName="p-0">
      {rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={30} strokeWidth={1.5} />}
          title="No OPD patients booked for today"
          message="Visits booked by the front desk land here the moment they are created, with the nurse's vitals alongside so you can read them before opening the note."
          action={
            <Link href="/doctor/inpatients" className={buttonVariants({ variant: "primary", size: "md" })}>
              Go to my inpatients
            </Link>
          }
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH className="w-[60px]">Time</TH>
              <TH className="w-[196px]">Patient</TH>
              <TH className="w-[56px]">Age/Sex</TH>
              <TH className="w-[146px]">Department</TH>
              <TH className="w-[134px]">Consultant</TH>
              <TH className="w-[264px]">Vitals</TH>
              <TH className="w-[114px]">Status</TH>
              <TH className="w-[128px]" />
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => {
              const done =
                ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) >=
                ENCOUNTER_STATUS_ORDER.indexOf("consulted");
              return (
                <TR key={r.id}>
                  <TD className="tnum whitespace-nowrap text-ink-2">
                    {fmtTime(r.startedAt)}
                    {fromEarlierDay(r.startedAt, now) && (
                      <span className="block text-[11px] font-medium text-warn">{fmtDate(r.startedAt)}</span>
                    )}
                  </TD>
                  <TD>
                    <Link
                      href={`/doctor/consult/${r.id}`}
                      className="font-medium text-ink hover:text-accent hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="ml-2 text-[11px] tnum text-ink-3">{r.uhid}</span>
                    <QueueTriageBadge level={r.level} />
                  </TD>
                  <TD className="tnum whitespace-nowrap text-ink-2">{ageSex(r.age, r.sex)}</TD>
                  <TD className="text-ink-2">{r.department}</TD>
                  <TD className="text-ink-2">{r.consultantName}</TD>
                  <TD className="py-1">
                    <VitalsInline v={r.vitals} />
                  </TD>
                  <TD>
                    <QueueStatusBadge status={r.status} />
                  </TD>
                  <TD>
                    <QueueRowActions encounterId={r.id} done={done} consults={consults} offered={r.offered} />
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}
