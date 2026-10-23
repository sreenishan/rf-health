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
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { templateFor, waitedFor } from "./_lib/analytes";
import { awaitingCollection, imagingAwaitingCount, labRows, STALE_MINUTES } from "./_lib/queries";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";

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
 */

const STATUS_BILLED: EncounterStatus = "billed";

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
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <Table aria-label="Samples awaiting collection">
            <THead>
              <tr>
                <TH className="min-w-[200px]">Patient</TH>
                <TH className="min-w-[200px]">Investigation</TH>
                <TH>Consultant</TH>
                <TH className="w-[1%]">Ordered</TH>
                <TH className="w-[1%]">Waiting</TH>
                {collects && <TH className="w-[1%]">Collect Sample</TH>}
              </tr>
            </THead>
            <TBody>
              {pending.map((r) => {
                const waitMins = Math.floor(
                  (now.getTime() - r.order.orderedAt.getTime()) / 60_000
                );
                const stale = waitMins > STALE_MINUTES;
                return (
                  <TR key={r.order.id}>
                    <TD className="py-[10px]">
                      {/* One identity cell (UI-06): the name opens the record; the UHID and age / sex under it. */}
                      <PatientCell
                        name={r.patient.name}
                        href={`/patients/${r.patient.id}`}
                        uhid={r.patient.uhid}
                        age={r.patient.age}
                        sex={r.patient.sex}
                      />
                    </TD>
                    <TD className="py-[10px]">
                      <span className="block font-medium text-ink">{r.order.testName}</span>
                      {visitClosed(r.encounter) && (
                        <StatusPill tone="done" className="mt-[6px] flex w-fit">
                          Visit closed
                        </StatusPill>
                      )}
                    </TD>
                    <TD className="text-label text-ink-2">{r.consultant.name}</TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtTime(r.order.orderedAt)}</TD>
                    <TD
                      className={cn(
                        "whitespace-nowrap py-[10px] text-label tnum",
                        stale ? "font-semibold text-critical" : "text-ink-2"
                      )}
                    >
                      {waitedFor(r.order.orderedAt, now)}
                      {stale && (
                        <StatusPill tone="critical" className="mt-[6px] flex w-fit">
                          Overdue
                        </StatusPill>
                      )}
                    </TD>
                    {collects && (
                      <TD className="py-[8px]">
                        <form action={collectSample} className="flex items-center gap-[8px]">
                          <input type="hidden" name="labOrderId" value={r.order.id} />
                          <input type="hidden" name="returnTo" value="/lab" />
                          <label className="sr-only" htmlFor={`specimen-${r.order.id}`}>
                            Specimen for {r.order.testName}
                          </label>
                          <Select
                            id={`specimen-${r.order.id}`}
                            name="specimen"
                            defaultValue={templateFor(r.order.testName).specimen}
                            className="h-[30px] w-[176px] text-label pointer-coarse:h-[40px]"
                          >
                            {SPECIMENS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </Select>
                          <SubmitButton size="sm">
                            Collect
                          </SubmitButton>
                        </form>
                      </TD>
                    )}
                  </TR>
                );
              })}
            </TBody>
          </Table>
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
