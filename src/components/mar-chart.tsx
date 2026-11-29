import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, Pill, Square } from "lucide-react";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Badge, StatusPill } from "@/components/ui/badge";
import type { StatusTone } from "@/components/ui/tone";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label, Select } from "@/components/ui/field";
import { SubmissionToken } from "@/components/submission-token";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { recordDose, stopMedication } from "@/app/actions/mar";
import { clockDate, clockTime } from "@/lib/clock";
import { frequencyLabel } from "@/lib/discharge";
import {
  DOSE_OUTCOMES,
  DOSE_STATE_LABEL,
  LINE_STATUS_LABEL,
  NOTE_MAX,
  OUTCOME_LABEL,
  OVERDUE_AFTER_MIN,
  OVERDUE_FLAG_HOURS,
  REASON_MIN,
  REASON_MAX,
  istDayKey,
  istDayStart,
  istLocalValue,
  lateRecord,
  recordable,
  shiftDayKey,
  type DoseState,
  type LineStatus,
} from "@/lib/mar";
import type { MarChart as Chart, MarChartLine } from "@/lib/mar-data";
import type { MedicationAdministration } from "@/lib/db/schema";

/**
 * The stay's Medication Chart (MAR, owner decisions 28 Nov 2026; 0032), one
 * IST day at a time, on the ward chart and the doctor's inpatient chart. Each
 * medicine ordered during the stay with its day's doses: recorded ones say
 * what happened, when and by whom; a dose not recorded yet can be recorded
 * from an hour before it is due (Record), and is Overdue an hour after.
 * Doctors also stop a medicine early with a reason. Nothing here charges or
 * moves stock.
 *
 * Test hooks: `#mar`; `li[data-mar-line="<prescription id>"]` with
 * `data-line-status`; `li[data-mar-dose="<due ISO>"]` with `data-dose-state`;
 * `form[data-record-dose]`, `form[data-stop-medication]`; `[data-mar-overdue]`.
 */

const STATE_TONE: Record<DoseState, StatusTone> = {
  given: "ok",
  held: "warn",
  refused: "warn",
  missed: "critical",
  upcoming: "neutral",
  due: "info",
  overdue: "critical",
  not_recorded: "neutral",
};

const LINE_TONE: Record<LineStatus, StatusTone> = {
  active: "ok",
  stopped: "neutral",
  completed: "done",
  discharged: "neutral",
};

const time = (d: Date) => clockTime(d, false);
/** "8:00 am", or "27 Nov, 8:00 am" off the day shown. */
function stamp(d: Date, day: string): string {
  if (istDayKey(d) === day) return time(d);
  // clockDate: "Friday, 27 Nov 2026"; the day and month.
  return `${clockDate(d).split(", ")[1].slice(0, 6)}, ${time(d)}`;
}

export function MarChart({
  chart,
  admissionId,
  chartPath,
  now,
  stayOpen,
  firstDay,
  lastDay,
  canRecord,
  canStop,
}: {
  chart: Chart;
  admissionId: number;
  chartPath: string;
  now: Date;
  stayOpen: boolean;
  /** The stay's first IST day (the admission's). */
  firstDay: string;
  /** The stay's last IST day: today while it is open, else the discharge day. */
  lastDay: string;
  canRecord: boolean;
  canStop: boolean;
}) {
  const today = istDayKey(now);
  const prev = shiftDayKey(chart.day, -1);
  const next = shiftDayKey(chart.day, 1);
  const dayHref = (d: string) => `${chartPath}?day=${d}#mar`;
  const records = canRecord && stayOpen;
  const dayStart = istDayStart(chart.day)!;

  return (
    <div id="mar" className="mt-stack scroll-mt-[80px] lg:scroll-mt-0">
      <Panel
        title="Medication Chart"
        note={
          <span className="tnum">
            {clockDate(dayStart)} · {chart.recordedCount} {chart.recordedCount === 1 ? "dose" : "doses"} recorded this stay
          </span>
        }
        actions={
          <nav aria-label="Medication chart day" className="flex flex-wrap items-center gap-[6px]">
            {chart.day > firstDay && (
              <Link href={dayHref(prev)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                <ChevronLeft size={12} aria-hidden />
                Previous Day
              </Link>
            )}
            {chart.day !== lastDay && (
              <Link href={dayHref(lastDay)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {stayOpen ? "Today" : "Discharge Day"}
              </Link>
            )}
            {chart.day < lastDay && (
              <Link href={dayHref(next)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Next Day
                <ChevronRight size={12} aria-hidden />
              </Link>
            )}
          </nav>
        }
        bodyClassName="p-0"
      >
        {stayOpen && chart.overdue.length > 0 && (
          <div data-mar-overdue role="status" className="border-b border-line bg-critical-soft px-gutter py-[12px] text-label text-critical">
            <p className="flex items-center gap-[6px] font-medium">
              <AlertTriangle size={14} aria-hidden />
              {chart.overdue.length} {chart.overdue.length === 1 ? "dose" : "doses"} overdue (more than {OVERDUE_AFTER_MIN} minutes past due, not recorded)
            </p>
            <ul className="mt-[4px] list-disc pl-[22px]">
              {chart.overdue.map((o) => (
                <li key={`${o.rx.id}-${o.dueAt.getTime()}`} className="tnum">
                  {o.rx.drugName} {o.rx.dose}, due {stamp(o.dueAt, today)}
                  {istDayKey(o.dueAt) !== chart.day && (
                    <>
                      {" "}
                      <Link href={dayHref(istDayKey(o.dueAt))} className="underline">
                        open that day
                      </Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {chart.lines.length === 0 ? (
          <EmptyState
            icon={<Pill size={28} strokeWidth={1.5} />}
            title="No medicines ordered during this stay"
            message="Medicines a doctor prescribes on the inpatient chart appear here with their due times."
          />
        ) : (
          <ul className="divide-y divide-line">
            {chart.lines.map((line) => (
              <MarLine
                key={line.rx.id}
                line={line}
                chart={chart}
                admissionId={admissionId}
                chartPath={chartPath}
                now={now}
                records={records}
                stops={canStop && stayOpen}
              />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function MarLine({
  line,
  chart,
  admissionId,
  chartPath,
  now,
  records,
  stops,
}: {
  line: MarChartLine;
  chart: Chart;
  admissionId: number;
  chartPath: string;
  now: Date;
  records: boolean;
  stops: boolean;
}) {
  const { rx, stop } = line;
  const statusLabel = line.kind === "stat" ? "Single dose" : LINE_STATUS_LABEL[line.status];
  const hidden = (
    <>
      <SubmissionToken />
      <input type="hidden" name="admissionId" value={admissionId} />
      <input type="hidden" name="prescriptionId" value={rx.id} />
      <input type="hidden" name="returnTo" value={chartPath} />
      <input type="hidden" name="day" value={chart.day} />
    </>
  );
  return (
    <li data-mar-line={rx.id} data-line-status={line.status} className="px-gutter py-[14px]">
      <div className="flex flex-wrap items-start justify-between gap-[8px]">
        <div className="min-w-0">
          <p className="break-words font-medium text-ink">
            {rx.drugName} <span className="text-ink-2">{rx.dose}</span>
          </p>
          <p className="text-label text-ink-3">
            {frequencyLabel(rx.frequency)} · {rx.duration} · ordered {stamp(rx.orderedAt, istDayKey(now))}
          </p>
          {stop && (
            <p className="mt-[2px] text-label text-ink-2">
              Stopped {stamp(stop.stoppedAt, istDayKey(now))} by {chart.names.get(stop.stoppedBy) ?? "a doctor"}: {stop.reason}
            </p>
          )}
        </div>
        <Badge tone={line.kind === "stat" ? "info" : LINE_TONE[line.status]}>{statusLabel}</Badge>
      </div>

      {line.kind === "prn" ? (
        <div className="mt-[10px]">
          <p className="text-label text-ink-3">No set times: each dose is recorded when it is given.</p>
          {line.prnGiven.length > 0 && (
            <ul className="mt-[6px] grid gap-[4px]">
              {line.prnGiven.map((r) => (
                <li key={r.id} data-mar-prn={r.id} className="text-label tnum text-ink-2">
                  <StatusPill tone="ok">Given</StatusPill> {time(r.administeredAt!)} by {chart.names.get(r.recordedBy) ?? "staff"}
                  {r.note ? ` · ${r.note}` : ""}
                </li>
              ))}
            </ul>
          )}
          {records && line.status === "active" && (
            <details className="mt-[8px]">
              <summary className="inline-flex cursor-pointer list-none items-center gap-[4px] text-label font-medium text-accent hover:underline">
                Record a Dose Given
              </summary>
              <form action={recordDose} data-record-dose="prn" className="mt-[8px] grid max-w-[520px] gap-[8px] rounded-control border border-line bg-surface-3 p-[10px]">
                <NoImplicitSubmit />
                {hidden}
                <input type="hidden" name="dueAt" value="" />
                <input type="hidden" name="outcome" value="given" />
                <div>
                  <Label htmlFor={`prn-${rx.id}-at`}>Time given</Label>
                  <Input id={`prn-${rx.id}-at`} type="datetime-local" name="administeredAt" defaultValue={istLocalValue(now)} required className="h-[30px] text-label" />
                </div>
                <div>
                  <Label htmlFor={`prn-${rx.id}-note`}>Note (optional)</Label>
                  <Input id={`prn-${rx.id}-note`} name="note" maxLength={NOTE_MAX} autoComplete="off" className="h-[30px] text-label" />
                </div>
                <SubmitButton size="sm">Record Dose</SubmitButton>
              </form>
            </details>
          )}
        </div>
      ) : line.doses.length === 0 ? (
        <p className="mt-[8px] text-label text-ink-3">No doses due this day.</p>
      ) : (
        <ul className="mt-[10px] grid gap-[6px]">
          {line.doses.map((d) => (
            <li
              key={d.dueAt.getTime()}
              data-mar-dose={d.dueAt.toISOString()}
              data-dose-state={d.state}
              className="rounded-control border border-line px-[10px] py-[8px]"
            >
              <div className="flex flex-wrap items-center gap-[8px] text-label">
                <span className="min-w-[72px] shrink-0 font-medium tnum text-ink">{stamp(d.dueAt, chart.day)}</span>
                <StatusPill tone={STATE_TONE[d.state]}>{DOSE_STATE_LABEL[d.state]}</StatusPill>
                {d.record && <RecordLine record={d.record} names={chart.names} day={chart.day} />}
              </div>
              {records && !d.record && recordable(d.state) && (
                <details className="mt-[6px]">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-[4px] text-label font-medium text-accent hover:underline">
                    Record
                  </summary>
                  <form action={recordDose} data-record-dose={d.dueAt.toISOString()} className="mt-[8px] grid max-w-[520px] gap-[8px] rounded-control border border-line bg-surface-3 p-[10px]">
                    <NoImplicitSubmit />
                    {hidden}
                    <input type="hidden" name="dueAt" value={d.dueAt.toISOString()} />
                    <div>
                      <Label htmlFor={`dose-${rx.id}-${d.dueAt.getTime()}-outcome`}>What happened</Label>
                      <Select id={`dose-${rx.id}-${d.dueAt.getTime()}-outcome`} name="outcome" defaultValue="given" required className="h-[30px] text-label">
                        {DOSE_OUTCOMES.map((o) => (
                          <option key={o} value={o}>
                            {OUTCOME_LABEL[o]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor={`dose-${rx.id}-${d.dueAt.getTime()}-at`}>Time given (if given)</Label>
                      <Input
                        id={`dose-${rx.id}-${d.dueAt.getTime()}-at`}
                        type="datetime-local"
                        name="administeredAt"
                        // Now for a dose due now; typed by hand for an older one, so a late
                        // record is never stamped with today's time by default.
                        defaultValue={d.state === "due" ? istLocalValue(now) : undefined}
                        className="h-[30px] text-label"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`dose-${rx.id}-${d.dueAt.getTime()}-reason`}>Reason (if held, refused or missed)</Label>
                      <Input id={`dose-${rx.id}-${d.dueAt.getTime()}-reason`} name="reason" maxLength={REASON_MAX} autoComplete="off" className="h-[30px] text-label" />
                    </div>
                    <div>
                      <Label htmlFor={`dose-${rx.id}-${d.dueAt.getTime()}-note`}>
                        {lateRecord(d.dueAt, now) ? `Note (required: why it is recorded more than ${OVERDUE_FLAG_HOURS} hours late)` : "Note (optional)"}
                      </Label>
                      <Input
                        id={`dose-${rx.id}-${d.dueAt.getTime()}-note`}
                        name="note"
                        maxLength={NOTE_MAX}
                        required={lateRecord(d.dueAt, now)}
                        minLength={lateRecord(d.dueAt, now) ? REASON_MIN : undefined}
                        autoComplete="off"
                        className="h-[30px] text-label"
                      />
                    </div>
                    <SubmitButton size="sm">Record Dose</SubmitButton>
                  </form>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      {stops && line.status === "active" && line.kind !== "stat" && !stop && (
        <details className="mt-[10px]">
          <summary className="inline-flex cursor-pointer list-none items-center gap-[4px] text-label font-medium text-critical hover:underline">
            <Square size={11} strokeWidth={2.5} aria-hidden />
            Stop Medicine
          </summary>
          <form action={stopMedication} data-stop-medication={rx.id} className="mt-[8px] grid max-w-[520px] gap-[8px] rounded-control border border-line bg-surface-3 p-[10px]">
            <NoImplicitSubmit />
            {hidden}
            <div>
              <Label htmlFor={`stop-${rx.id}-reason`}>Why is it stopped?</Label>
              <Input id={`stop-${rx.id}-reason`} name="reason" required minLength={3} maxLength={REASON_MAX} autoComplete="off" className="h-[30px] text-label" />
            </div>
            <p className="text-caption text-ink-3">Doses due after now leave the chart. Doses already recorded stay.</p>
            <SubmitButton variant="danger" size="sm">
              Stop Medicine
            </SubmitButton>
          </form>
        </details>
      )}
    </li>
  );
}

function RecordLine({ record, names, day }: { record: MedicationAdministration; names: Map<number, string>; day: string }) {
  const by = names.get(record.recordedBy) ?? "staff";
  return (
    <span className="min-w-0 break-words text-ink-2 tnum">
      {record.outcome === "given" ? `at ${stamp(record.administeredAt!, day)}` : record.reason} · {by}
      {record.note ? ` · ${record.note}` : ""}
    </span>
  );
}
