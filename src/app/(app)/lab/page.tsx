import Link from "next/link";
import { AlertTriangle, ClipboardCheck, FileCheck, FlaskConical, ScanLine, TestTube } from "lucide-react";
import { collectSample } from "@/app/actions/diagnostics";
import { SPECIMENS, type EncounterStatus } from "@/lib/constants";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { templateFor, waitedFor } from "./_lib/analytes";
import { awaitingCollection, imagingAwaitingCount, labRows, STALE_MINUTES } from "./_lib/queries";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { orderLocations } from "@/lib/order-location";
import { orderedByText } from "@/lib/investigation-stage";
import { consultantsOfRecord } from "@/lib/stay-movements";

export const dynamic = "force-dynamic";

/**
 * The phlebotomy bench.
 *
 * Everything a consultant has asked for and nobody has yet drawn, oldest at the
 * top, because the only question at this bench is what has been waiting longest.
 * Collection happens in the row itself — specimen, then collect — since walking
 * a technician to a detail screen to record one fact would cost more than it
 * tells them.
 *
 * What is waiting is decided by the order alone. A visit that has since been
 * billed or ended still owes the patient the investigation the consultant
 * asked for, so its order stays here, marked "Visit closed", and is collected
 * like any other (collectSample does not look at the visit's state). The one
 * exception is a visit closed without a consultation (Entered in Error, Left
 * Without Being Seen): its orders not yet drawn leave the bench
 * (`awaitingCollection`); one already collected stays on Result Entry.
 *
 * Laid out as the released worklists are (#20-#22): the bench's figures on the
 * shared figure card, then the worklist with one identity cell per row
 * (PatientCell, UI-06: name, UHID and age / sex), so the specimen and Collect
 * stay in reach. Test hooks: one row per order holding the UHID, the test name,
 * "Visit closed" where it applies and the Collect form (`labOrderId`).
 *
 * Hospital feedback round 1 (1.2a, 1.2b): each row says where the patient is
 * (`[data-order-location]`: ward and bed, OPD or Casualty), who asked
 * (`[data-ordered-by]`: "Ordered by Dr X", else the consultant as of the
 * order's time, never the visit's consultant now) and the order's date as well
 * as its time (`[data-ordered-at]`).
 */

const STATUS_BILLED: EncounterStatus = "billed";

/**
 * A table from 660px of card (STACK_660: a 768 tablet, every laptop, and the 1024 window with the labelled rail
 * kept open, about 679px with a scrollbar), stacked records on a phone: the specimen, Collect, the wait and its
 * Overdue pill never go behind a sideways scroll. The names wrap, the investigation and the consultant wrap on
 * 100px and 72px floors (a word longer than the column, "Electrochemiluminescence", breaks inside it), the
 * order's time and the wait share a cell ("Ordered / Waiting"), and in a card under 860px Collect drops under the
 * specimen, so the list needs at most about 663px there (the 172px specimen select shows "Whole blood (EDTA)"
 * whole; measured 16px spare in the 679px card); from 860px Collect stays beside the specimen.
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table (8px for the Collect form); a stacked record sets its own. */
const ROOMY = "@min-[660px]:py-[10px]";
const TIGHT = "@min-[660px]:py-[8px]";

/** Billed, or ended (discharged): no new orders land on it, but its own still get collected. */
function visitClosed(enc: { status: string; endedAt: Date | null }): boolean {
  return enc.status === STATUS_BILLED || !!enc.endedAt;
}

export default async function PendingSamplesPage() {
  const user = await requirePageAccess();
  const rows = await labRows();
  const now = new Date();

  // Every order not yet drawn, whatever has happened to its visit since,
  // unless the visit was closed without a consultation.
  const pending = rows.filter(awaitingCollection);
  const [locations, consultantAt] = await Promise.all([
    orderLocations(pending.map((r) => r.encounter)),
    consultantsOfRecord(pending.map((r) => r.encounter)),
  ]);
  const collected = rows.filter((r) => r.stage === "collected");
  const awaitingRelease = rows.filter((r) => r.stage === "resulted");
  const released = rows.filter((r) => r.stage === "validated");
  const imaging = await imagingAwaitingCount();
  // Collection is the laboratory's; anyone else (the administrator, D-09)
  // reads the bench with no Collect control.
  const collects = canAct(user.role, "collectSample");

  const overdue = pending.filter(
    (r) => now.getTime() - r.order.orderedAt.getTime() > STALE_MINUTES * 60_000
  ).length;

  const figures: FigureCardItem[] = [
    { label: "Awaiting Collection", value: pending.length, icon: TestTube },
    { label: "Collected, No Result", value: collected.length, icon: FlaskConical },
    { label: "Awaiting Release", value: awaitingRelease.length, icon: ClipboardCheck },
    { label: "Released", value: released.length, icon: FileCheck },
  ];
  if (overdue > 0) {
    figures.push({
      label: `Waiting Over ${STALE_MINUTES / 60} Hours`,
      value: overdue,
      icon: AlertTriangle,
      tone: "critical",
    });
  }

  return (
    <>
      <PageHeader
        title="Pending Samples"
        subtitle={`Laboratory · ${fmtDate(now)}`}
        actions={
          <Link href="/lab/results" className={buttonVariants({ variant: "secondary" })}>
            <FlaskConical size={14} strokeWidth={2} aria-hidden />
            Result Entry
          </Link>
        }
      />

      <ReadOnlyNotice show={!collects} />

      <FigureCard label="Bench summary" figures={figures} />

      <Panel
        title="Awaiting Collection"
        note={pending.length > 0 ? "longest wait first" : undefined}
        bodyClassName="p-0"
      >
        {pending.length === 0 ? (
          <EmptyState
            icon={<TestTube strokeWidth={1.75} />}
            title="Every sample has been collected"
            message="No investigation is waiting for a phlebotomist. Results for the samples already on the bench are entered from the result entry screen."
            action={
              <Link href="/lab/results" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          // A table where the card is wide enough (STACK), stacked records below it: the specimen and Collect
          // never go behind a sideways scroll. The card's body measures itself (@container).
          <div className="@container">
            <Table role="table" aria-label="Samples awaiting collection" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="min-w-[100px]">
                    Investigation
                  </TH>
                  <TH role="columnheader" className="min-w-[72px]">
                    Doctor
                  </TH>
                  <TH role="columnheader" className="w-[1%] whitespace-normal">
                    <span className="whitespace-nowrap">Ordered /</span> Waiting
                  </TH>
                  {collects && (
                    <TH role="columnheader" className="w-[1%]">
                      Collect Sample
                    </TH>
                  )}
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {pending.map((r) => {
                  const waitMins = Math.floor(
                    (now.getTime() - r.order.orderedAt.getTime()) / 60_000
                  );
                  const stale = waitMins > STALE_MINUTES;
                  return (
                    <TR key={r.order.id} role="row" className={S.row}>
                      <td role="cell" className={cell(ROOMY, { full: true })}>
                        {/* One identity cell (UI-06): the name opens the record; the UHID and age / sex under it. */}
                        <PatientCell
                          name={r.patient.name}
                          href={`/patients/${r.patient.id}`}
                          uhid={r.patient.uhid}
                          age={r.patient.age}
                          sex={r.patient.sex}
                          meta={<span data-order-location>{locations.get(r.encounter.id)}</span>}
                        />
                      </td>
                      <td role="cell" data-label="Investigation" className={cell(ROOMY, { label: true, full: true })}>
                        <span className="block font-medium text-ink wrap-anywhere">{r.order.testName}</span>
                        {visitClosed(r.encounter) && (
                          <StatusPill tone="done" className="mt-[6px] flex w-fit">
                            Visit closed
                          </StatusPill>
                        )}
                      </td>
                      <td role="cell" data-label="Doctor" className={cell("text-label text-ink-2 wrap-anywhere", { label: true })}>
                        <span data-ordered-by>
                          {orderedByText(r.orderedByName, (consultantAt(r.encounter, r.order.orderedAt) ?? r.consultant).name)}
                        </span>
                      </td>
                      {/* The order's time, and the wait since it under it (they had a column each). */}
                      <td
                        role="cell"
                        data-label="Ordered / Waiting"
                        className={cell(cn("whitespace-nowrap text-label tnum text-ink-2", ROOMY), { label: true })}
                      >
                        <span data-ordered-at className="block">
                          {fmtDate(r.order.orderedAt)}
                          <span className="block">{fmtTime(r.order.orderedAt)}</span>
                        </span>
                        <span className={cn("mt-[2px] block", stale ? "font-semibold text-critical" : "text-ink-2")}>
                          {waitedFor(r.order.orderedAt, now)}
                        </span>
                        {stale && (
                          <StatusPill tone="critical" className="mt-[6px] flex w-fit">
                            Overdue
                          </StatusPill>
                        )}
                      </td>
                      {collects && (
                        <td role="cell" className={cell(TIGHT, { full: true })}>
                          {/* Collect beside the specimen from 860px of card; under it in a narrower card. */}
                          <form action={collectSample} className="flex flex-wrap items-center gap-[8px] @min-[860px]:flex-nowrap">
                            <input type="hidden" name="labOrderId" value={r.order.id} />
                            <input type="hidden" name="returnTo" value="/lab" />
                            <label className="sr-only" htmlFor={`specimen-${r.order.id}`}>
                              Specimen for {r.order.testName}, {r.patient.name}
                            </label>
                            <Select
                              id={`specimen-${r.order.id}`}
                              name="specimen"
                              defaultValue={templateFor(r.order.testName).specimen}
                              className="h-[30px] w-[172px] min-w-0 shrink text-label pointer-coarse:h-[40px]"
                            >
                              {SPECIMENS.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </Select>
                            {/* Named for its row, as the coding worklist's Code is: the visible word first. */}
                            <SubmitButton
                              size="sm"
                              aria-label={`Collect ${r.order.testName}, ${r.patient.name}, ${r.patient.uhid}`}
                            >
                              Collect
                            </SubmitButton>
                          </form>
                        </td>
                      )}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>

      {imaging > 0 && (
        <Card as="div" className="mt-stack flex items-start gap-[12px] px-gutter-sm py-[14px] sm:px-gutter">
          <span
            aria-hidden
            className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-3"
          >
            <ScanLine size={16} strokeWidth={2} />
          </span>
          <div className="min-w-0 text-label">
            <p className="font-medium text-ink">
              {imaging} imaging stud{imaging === 1 ? "y is" : "ies are"} waiting at Radiology.
            </p>
            <p className="mt-[2px] text-ink-3">
              Imaging ordered from a consultation goes to the radiology worklist, not this bench:
              chest films, ultrasound and ECG carry no specimen and are performed and reported by
              Radiology.
            </p>
            {canAccess(user.role, "/radiology") && (
              <CardLink href="/radiology" className="-ml-[8px] mt-[4px]">
                Open the radiology worklist
              </CardLink>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
