import * as React from "react";
import { CalendarClock, CalendarDays, Hourglass, Siren, TriangleAlert } from "lucide-react";
import { TRIAGE_LEVELS, type VisitClosure } from "@/lib/constants";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FIGURE_SIZE, FIGURE_TONE, FigureValue, StatCell } from "@/components/ui/stat";
import { TONE_FILL } from "@/components/ui/tone";
import { PatientCell } from "@/components/patient-cell";
import { CloseVisitControl } from "@/components/visit-closure";
import { acuityMeta, waitLabel } from "../../appointments/_lib/scheduling";
import type { CasualtyRow } from "../_lib/board";

/**
 * The casualty screens' presentation, on the shared design-system set (Card,
 * StatCell, FigureValue, StatusPill, StatusBadge, PatientCell). Presentation
 * only: the page reads, counts, orders and filters; nothing here decides who is
 * on the board or in which order.
 */

/* ── Heading ──────────────────────────────────────────────────────────────── */

/** One fact under a page title: words, or the day (shown with the calendar icon). */
export type HeadingFact = string | { date: string };

/**
 * The facts under a casualty page's title, one per item on one muted line that
 * wraps on a phone (the OPD Queue's heading, #22). The day carries the calendar
 * icon; a separator shows only between items on one line, so a wrapped line
 * never starts with one.
 */
export function HeadingFacts({ facts }: { facts: HeadingFact[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
      {facts.map((fact, i) => {
        const text = typeof fact === "string" ? fact : fact.date;
        return (
          <li key={`${i}-${text}`} className="inline-flex min-w-0 items-center gap-[10px] tnum">
            {i > 0 && (
              <span aria-hidden className="hidden text-line-2 sm:inline">
                ·
              </span>
            )}
            {typeof fact === "string" ? (
              <span className="min-w-0">{text}</span>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-[6px] font-medium text-ink-2">
                <CalendarDays size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
                {text}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ── The red alert ────────────────────────────────────────────────────────── */

/**
 * Red cases still waiting: the one thing on the board that must never be
 * missed. A solid critical edge (2px) on the critical ground, the warning
 * icon, and the words; no motion.
 */
export function RedWaitingAlert({ count, longest }: { count: number; longest: number }) {
  return (
    <div
      data-red-waiting
      className="mb-[20px] flex flex-col gap-[6px] rounded-card border-2 border-critical bg-critical-soft px-[16px] py-[12px] sm:flex-row sm:items-center sm:justify-between sm:gap-[16px]"
    >
      <p className="flex min-w-0 items-start gap-[10px] text-body font-semibold text-critical">
        <TriangleAlert size={18} strokeWidth={2.25} aria-hidden className="mt-[1px] shrink-0" />
        <span className="min-w-0 tnum">
          {count === 1 ? "1 red case waiting" : `${count} red cases waiting`} · longest {waitLabel(longest)} since
          arrival
        </span>
      </p>
      <p className="pl-[28px] text-label text-critical sm:pl-0 sm:text-right">
        Immediate acuity: take through to resuscitation before any amber or green case.
      </p>
    </div>
  );
}

/* ── Summary ──────────────────────────────────────────────────────────────── */

/** One cell of the summary card: the cells share a row and wrap two to a row on a phone. */
const SUMMARY_CELL = "min-w-[140px] flex-1 basis-[140px]";

/** A small dot in the acuity's tone, in place of an icon (decorative: the label names the acuity). */
function ToneDot({ tone }: { tone: (typeof TRIAGE_LEVELS)[number]["tone"] }) {
  return <span className={cn("mr-[3px] mt-[3px] block h-[9px] w-[9px] rounded-full", TONE_FILL[tone])} />;
}

/**
 * The board's figures as one card of cells with hairline separators (the OPD
 * Queue's summary, #22): arrivals today, those from earlier days (only when
 * there are any), one count per acuity and how many await a doctor. A count
 * takes its tone only when it is above zero; the label always says it. Test
 * hook: each label is a `.microlabel` whose parent holds the value.
 */
export function BoardSummary({
  arrivedToday,
  carried,
  counts,
  awaitingDoctor,
}: {
  arrivedToday: number;
  carried: number;
  counts: Map<string, number>;
  awaitingDoctor: number;
}) {
  return (
    <section aria-label="Casualty summary" className="mb-[20px]">
      <Card as="div">
        <ul className="flex flex-wrap gap-px bg-line">
          <StatCell label="Arrivals Today" icon={<Siren strokeWidth={2} />} className={SUMMARY_CELL}>
            <FigureValue value={arrivedToday} className="mt-[6px]" />
          </StatCell>
          {carried > 0 && (
            <StatCell
              label="From Earlier Days"
              icon={<CalendarClock strokeWidth={2} />}
              iconClassName="text-warn"
              className={SUMMARY_CELL}
            >
              <FigureValue value={carried} tone="warn" className="mt-[6px]" />
            </StatCell>
          )}
          {TRIAGE_LEVELS.map((l) => {
            const n = counts.get(l.value) ?? 0;
            return (
              <StatCell key={l.value} label={l.label} icon={<ToneDot tone={l.tone} />} className={SUMMARY_CELL}>
                <FigureValue value={n} tone={n > 0 ? l.tone : "quiet"} className="mt-[6px]" />
              </StatCell>
            );
          })}
          <StatCell
            label="Awaiting Doctor"
            icon={<Hourglass strokeWidth={2} />}
            iconClassName={awaitingDoctor > 0 ? "text-warn" : undefined}
            className={SUMMARY_CELL}
          >
            <FigureValue value={awaitingDoctor} tone={awaitingDoctor > 0 ? "warn" : "quiet"} className="mt-[6px]" />
          </StatCell>
        </ul>
      </Card>
    </section>
  );
}

/* ── The board ────────────────────────────────────────────────────────────── */

/*
 * One responsive structure, as on the OPD Queue (#22): a single <table> with
 * one <tr> per arrival at every width (tests find arrivals by role row), laid
 * out by the card's own width (`@container`):
 *  - from 1080px: a real table, its light header row pinned under the app
 *    header (61px), thin separators, every cell vertically centred;
 *  - 640 to 1079px: each row a compact grid: patient and acuity on the first
 *    line, the wait, arrival and consultant as labelled facts, the complaint
 *    under them, the stage in a column on the right;
 *  - under 640px (phone): a stacked row: patient with the acuity top right,
 *    the wait and arrival side by side, then the complaint, the consultant and
 *    the stage, nothing scrolled sideways.
 * Explicit ARIA roles keep the table semantics when CSS changes the display.
 */

const TABLE = "block w-full border-separate border-spacing-0 text-body @min-[1080px]:table";
const THEAD = "hidden @min-[1080px]:table-header-group";
const TBODY = "block divide-y divide-line @min-[1080px]:table-row-group @min-[1080px]:divide-y-0";

const ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "cursor-pointer transition-colors duration-150 motion-reduce:transition-none",
  "@min-[640px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.95fr)] @min-[640px]:gap-y-[8px] @min-[640px]:px-[20px]",
  "@min-[1080px]:table-row @min-[1080px]:p-0",
].join(" ");

const CELL = [
  "block min-w-0",
  "@min-[1080px]:table-cell @min-[1080px]:px-[8px] @min-[1080px]:py-[12px] @min-[1080px]:align-middle @min-[1080px]:border-t @min-[1080px]:border-line",
  "@min-[1080px]:first:pl-[20px] @min-[1080px]:last:pr-[20px]",
  // The header's own line sits under the first row: no double rule.
  "[tr:first-child>&]:border-t-0",
].join(" ");

/** A caption above a fact in the compact layouts, from the cell's `data-label` (CSS text: never in the row's text). */
const LABELLED = [
  "before:mb-[2px] before:block before:text-micro before:font-semibold before:uppercase before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[1080px]:before:content-none",
].join(" ");

const TH = [
  "sticky top-[61px] z-10 h-[40px] bg-surface-3 px-[8px] text-left align-middle",
  "text-micro font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3",
  "shadow-[inset_0_-1px_0_var(--color-line)] first:pl-[20px] last:pr-[20px]",
].join(" ");

/** Pills on a board row share one height, as on the OPD Queue. */
const PILL = "h-[22px] px-[8px] py-0 leading-none";

/** The Close visit trigger as a quiet text chip that tints on hover (the OPD Queue's row action). */
const CLOSE_TRIGGER = cn(
  "[&>summary]:h-[24px] [&>summary]:rounded-control [&>summary]:px-[8px] [&>summary]:text-caption",
  "[&>summary]:transition-colors [&>summary]:motion-reduce:transition-none",
  "[&>summary]:hover:bg-critical-soft [&>summary]:hover:text-critical",
  "[&>summary]:focus-visible:outline-2 [&>summary]:focus-visible:outline-offset-2 [&>summary]:focus-visible:outline-accent",
  "-ml-[8px] open:basis-full open:[&>summary]:bg-surface-3 open:[&>summary]:text-ink-2"
);

/**
 * The arrivals, in the order the page sorted them (acuity, then arrival), or
 * the empty state. Every arrival's acuity is named in full ("Red: immediate",
 * D-41) and a case still waiting says so in words beside its wait ("Waiting"
 * over "12 min"); a red case still waiting is also marked by the row's critical
 * ground, its rail and the wait in the critical tone. The patient's name opens
 * the record (the whole row is its link); Close visit stays clickable above it.
 *
 * Test hooks to keep: one role row per arrival holding the UHID, the acuity
 * words and the status word; `[data-acuity]`, `[data-carried-over]` and the
 * `[data-close-visit]` control inside the row.
 */
export function BoardTable({
  rows,
  title,
  waiting,
  justArrivedId,
  offeredFor,
  empty,
}: {
  rows: CasualtyRow[];
  title: string;
  /** How many on the board are still to be seen. */
  waiting: number;
  /** The arrival the page was sent back to (`?arrived=`), outlined. */
  justArrivedId: number;
  /** The closures this role may record on the row's visit. */
  offeredFor: (r: CasualtyRow) => VisitClosure[];
  /** The empty state's message and action. */
  empty: { message: string; action: React.ReactNode };
}) {
  return (
    <Card className="@container">
      <CardHeader
        title={title}
        note={rows.length > 0 ? "Sorted by acuity, then time of arrival" : undefined}
        action={
          rows.length > 0 ? (
            <span className="text-label text-ink-3 tnum">
              {waiting} still to be seen · {rows.length - waiting} with a doctor
            </span>
          ) : undefined
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={<Siren strokeWidth={1.75} />}
          title="No casualty arrivals today"
          message={empty.message}
          action={empty.action}
        />
      ) : (
        <table role="table" aria-label="Casualty board" className={TABLE}>
          <thead role="rowgroup" className={THEAD}>
            <tr role="row">
              <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                Acuity
              </th>
              <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                Since Arrival
              </th>
              <th role="columnheader" scope="col" className={cn(TH, "w-[22%]")}>
                Patient
              </th>
              <th role="columnheader" scope="col" className={TH}>
                Presenting Complaint
              </th>
              <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                Arrival
              </th>
              <th role="columnheader" scope="col" className={cn(TH, "w-[15%]")}>
                Consultant
              </th>
              <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                Stage
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup" className={TBODY}>
            {rows.map((r) => (
              <BoardRow key={r.id} r={r} justArrived={r.id === justArrivedId} offered={offeredFor(r)} />
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function BoardRow({ r, justArrived, offered }: { r: CasualtyRow; justArrived: boolean; offered: VisitClosure[] }) {
  const meta = acuityMeta(r.level);
  // The one state the board must never let anyone miss.
  const critical = r.level === "red" && r.waiting;
  return (
    <tr
      role="row"
      className={cn(
        ROW,
        critical
          ? "bg-critical-soft hover:bg-critical-soft focus-within:bg-critical-soft"
          : "hover:bg-surface-3 focus-within:bg-surface-3",
        justArrived && "outline outline-2 -outline-offset-2 outline-accent"
      )}
    >
      {/* Acuity: top right of a compact row, the first column of the table. */}
      <td
        role="cell"
        className={cn(
          CELL,
          "absolute right-[16px] top-[14px] whitespace-nowrap",
          "@min-[640px]:static @min-[640px]:col-start-3 @min-[640px]:row-start-1 @min-[640px]:justify-self-start"
        )}
      >
        <span data-acuity={meta.value} className="inline-flex">
          <StatusPill tone={meta.tone} className={PILL}>
            {meta.label}
          </StatusPill>
        </span>
      </td>

      {/* Since arrival: a case still waiting says so in words (D-41). */}
      <td
        role="cell"
        data-label="Since Arrival"
        className={cn(
          CELL,
          LABELLED,
          "col-start-1 row-start-2 whitespace-nowrap",
          "@min-[640px]:col-start-1 @min-[640px]:row-start-2"
        )}
      >
        {r.waiting ? (
          <span data-waiting className="block">
            <span className={cn("block text-label font-medium", critical ? "text-critical" : "text-ink-2")}>
              Waiting
            </span>{" "}
            <span
              className={cn(
                "block font-semibold tnum",
                // A red case still waiting: one step up the figure scale, in the critical tone.
                critical ? cn(FIGURE_SIZE.xs, FIGURE_TONE.critical) : FIGURE_TONE.default
              )}
            >
              {waitLabel(r.minutes)}
            </span>
          </span>
        ) : (
          <span className="block font-semibold tnum text-ink-3">{waitLabel(r.minutes)}</span>
        )}
      </td>

      {/* Patient: the name opens the record; the rail down the row's left edge repeats the acuity's tone. */}
      <td
        role="cell"
        className={cn(
          CELL,
          "order-first col-span-2 row-start-1 pr-[150px]",
          "@min-[640px]:col-span-2 @min-[640px]:col-start-1 @min-[640px]:row-start-1 @min-[640px]:pr-0"
        )}
      >
        <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", TONE_FILL[meta.tone])} />
        <PatientCell
          name={r.patientName}
          href={`/patients/${r.patientId}`}
          uhid={r.uhid}
          age={r.age}
          sex={r.sex}
          stretch
          className={cn("@min-[1080px]:min-w-[170px]", critical && "[&_a]:text-critical")}
        />
      </td>

      <td
        role="cell"
        data-label="Presenting Complaint"
        title={r.complaint}
        className={cn(
          CELL,
          LABELLED,
          "col-span-2 row-start-3",
          "@min-[640px]:col-span-3 @min-[640px]:col-start-1 @min-[640px]:row-start-3",
          // In the table it takes the room left over, on one line, the whole of it in the tooltip.
          "@min-[1080px]:max-w-0 @min-[1080px]:truncate"
        )}
      >
        <span className="block break-words text-ink-2 @min-[1080px]:inline">{r.complaint}</span>
      </td>

      <td
        role="cell"
        data-label="Arrival"
        className={cn(
          CELL,
          LABELLED,
          "col-start-2 row-start-2 whitespace-nowrap",
          "@min-[640px]:col-start-2 @min-[640px]:row-start-2"
        )}
      >
        <span className="block text-ink-2">{r.arrivalMode ?? "Walk-in"}</span>
        <span className="block text-label tnum text-ink-3">{fmtTime(r.arrivedAt)}</span>
        {r.carriedOver && (
          <span data-carried-over className="block text-label font-medium tnum text-warn">
            {fmtDate(r.arrivedAt)}
          </span>
        )}
      </td>

      <td
        role="cell"
        data-label="Consultant"
        className={cn(
          CELL,
          LABELLED,
          "col-span-2 row-start-4",
          "@min-[640px]:col-span-1 @min-[640px]:col-start-3 @min-[640px]:row-start-2"
        )}
      >
        <span className="block break-words text-ink-2 @min-[1080px]:min-w-[140px]">{r.consultantName}</span>
      </td>

      {/* Stage: the visit's status, and Close visit for the roles that may close it. */}
      <td
        role="cell"
        data-label="Stage"
        className={cn(
          CELL,
          LABELLED,
          "col-span-2 row-start-5",
          "@min-[640px]:col-span-1 @min-[640px]:col-start-4 @min-[640px]:row-span-3 @min-[640px]:row-start-1 @min-[640px]:before:content-none"
        )}
      >
        <div className="flex flex-wrap items-center gap-x-[12px] gap-y-[6px] @min-[640px]:flex-col @min-[640px]:items-start @min-[640px]:gap-y-[4px]">
          <StatusBadge status={r.encounterStatus} className={PILL} />
          <CloseVisitControl
            encounterId={r.encounterId}
            offered={offered}
            returnTo="/emergency"
            className={CLOSE_TRIGGER}
          />
        </div>
      </td>
    </tr>
  );
}
