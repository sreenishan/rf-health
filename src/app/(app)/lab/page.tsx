import Link from "next/link";
import { FlaskConical, ScanLine, TestTube } from "lucide-react";
import { collectSample } from "@/app/actions/diagnostics";
import { SPECIMENS, type EncounterStatus } from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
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
 */

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <Stat
      label={label}
      value={
        <span className="block text-[24px] font-semibold leading-none tracking-[-0.02em]">
          {value}
        </span>
      }
    />
  );
}

const Divider = () => <span aria-hidden className="h-8 w-px shrink-0 bg-line" />;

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
  const awaitingValidation = rows.filter((r) => r.stage === "resulted");
  const released = rows.filter((r) => r.stage === "validated");
  const imaging = await imagingAwaitingCount();
  // Collection is the laboratory's; anyone else (the administrator, D-09)
  // reads the bench with no Collect control.
  const collects = canAct(user.role, "collectSample");

  const overdue = pending.filter(
    (r) => now.getTime() - r.order.orderedAt.getTime() > STALE_MINUTES * 60_000
  ).length;

  return (
    <>
      <PageHeader
        title="Pending Samples"
        subtitle={`Laboratory · ${fmtDate(now)}`}
        actions={
          <Link href="/lab/results" className={buttonVariants({ variant: "secondary" })}>
            <FlaskConical size={14} strokeWidth={2} />
            Result Entry
          </Link>
        }
      />

      <ReadOnlyNotice show={!collects} />

      <StatStrip className="py-3">
        <Figure label="Awaiting Collection" value={pending.length} />
        <Divider />
        <Figure label="Collected, No Result" value={collected.length} />
        <Figure label="Awaiting Validation" value={awaitingValidation.length} />
        <Figure label="Released" value={released.length} />
        {overdue > 0 && (
          <>
            <Divider />
            <Stat
              label={`Waiting Over ${STALE_MINUTES / 60} Hours`}
              tone="critical"
              value={
                <span className="block text-[24px] font-semibold leading-none tracking-[-0.02em]">
                  {overdue}
                </span>
              }
            />
          </>
        )}
      </StatStrip>

      <Panel
        title="Awaiting Collection"
        actions={
          pending.length > 0 ? (
            <span className="text-[11px] text-ink-3">longest wait first</span>
          ) : undefined
        }
        bodyClassName="p-0"
      >
        {pending.length === 0 ? (
          <EmptyState
            icon={<TestTube size={26} strokeWidth={1.5} />}
            title="Every sample has been collected"
            message="No investigation is waiting for a phlebotomist. Results for the samples already on the bench are entered from the result entry screen."
            action={
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH className="w-[68px] whitespace-nowrap">Age / Sex</TH>
                <TH className="w-[264px]">Investigation</TH>
                <TH className="w-[168px]">Consultant</TH>
                <TH className="w-[78px]">Ordered</TH>
                <TH className="w-[92px]">Waiting</TH>
                {collects && <TH className="w-[300px]">Collect Sample</TH>}
              </TR>
            </THead>
            <TBody>
              {pending.map((r) => {
                const waitMins = Math.floor(
                  (now.getTime() - r.order.orderedAt.getTime()) / 60_000
                );
                const stale = waitMins > STALE_MINUTES;
                return (
                  <TR key={r.order.id}>
                    <TD className="whitespace-nowrap">
                      <Link
                        href={`/patients/${r.patient.id}`}
                        className="font-semibold tracking-[-0.005em] text-ink hover:text-accent hover:underline"
                      >
                        {r.patient.name}
                      </Link>
                      <span className="block font-mono text-[11.5px] font-normal tnum text-ink-3">{r.patient.uhid}</span>
                    </TD>
                    <TD className="tnum text-[12px] text-ink-2">
                      {ageSex(r.patient.age, r.patient.sex)}
                    </TD>
                    <TD className="text-ink">
                      {r.order.testName}
                      {visitClosed(r.encounter) && (
                        <Badge tone="done" className="mt-1 flex w-fit px-1.5 py-0 text-[11px]">
                          Visit closed
                        </Badge>
                      )}
                    </TD>
                    <TD className="text-[12px] text-ink-2">{r.consultant.name}</TD>
                    <TD className="tnum text-[12px] text-ink-2">{fmtTime(r.order.orderedAt)}</TD>
                    <TD
                      className={
                        stale
                          ? "tnum text-[12px] font-semibold text-critical"
                          : "tnum text-[12px] text-ink-2"
                      }
                    >
                      {waitedFor(r.order.orderedAt, now)}
                      {stale && (
                        <Badge tone="critical" className="mt-1 flex w-fit px-1.5 py-0 text-[11px]">
                          Overdue
                        </Badge>
                      )}
                    </TD>
                    {collects && (
                      <TD>
                        <form action={collectSample} className="flex items-center gap-1.5">
                          <input type="hidden" name="labOrderId" value={r.order.id} />
                          <input type="hidden" name="returnTo" value="/lab" />
                          <label className="sr-only" htmlFor={`specimen-${r.order.id}`}>
                            Specimen for {r.order.testName}
                          </label>
                          <Select
                            id={`specimen-${r.order.id}`}
                            name="specimen"
                            defaultValue={templateFor(r.order.testName).specimen}
                            className="h-[32px] pointer-coarse:h-[36px] w-[188px] text-[12px]"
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
        <Panel className="mt-3" bodyClassName="px-[20px] py-[14px]">
          <p className="flex items-center gap-2 text-[12px] text-ink-2">
            <ScanLine size={14} strokeWidth={2} className="shrink-0 text-ink-3" />
            {imaging} imaging stud{imaging === 1 ? "y is" : "ies are"} waiting at Radiology.
            Imaging ordered from a consultation goes to the radiology worklist, not this bench:
            chest films, ultrasound and ECG carry no specimen and are performed and reported by
            Radiology.
            {canAccess(user.role, "/radiology") && (
              <Link href="/radiology" className="font-medium text-accent hover:underline">
                Open the radiology worklist
              </Link>
            )}
          </p>
        </Panel>
      )}
    </>
  );
}
