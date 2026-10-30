/**
 * The OPD queue's one responsive structure, as class lists: the one copy for
 * every queue table (the doctor's OPD Queue #22, whose local
 * `doctor/_components/queue-table-classes.ts` is a named re-export of this
 * file, the nurse's OPD queue and the casualty board; Ward Patients takes the
 * column header). Every class is written out in full so Tailwind's source
 * scan finds it.
 *
 * The queue is always a single <table> with one <tr> per visit (tests find
 * visits by `table tbody tr` and role row, so there is never a second copy of
 * a row). The card measures itself (`@container` on the Card):
 *
 *  - from 660px: a real table (Batch 8, D8 remainder: a table on a 768 tablet,
 *    about 703px of card, and on the 1024 window with the labelled rail kept
 *    open, 679px, both with a classic scrollbar). Light header row pinned under
 *    the app header (61px: the 60px header row and its hairline), thin row
 *    separators, no vertical rules, every cell vertically centred. To fit, two
 *    related facts share a cell under an "A / B" heading, the second on its own
 *    line in the secondary style (SECOND): "Department / Consultant" on the OPD
 *    queues, "Acuity / Since Arrival" and "Arrival / Consultant" on the board,
 *    and the status sits above the row's action ("Status / Action", STATUS_SLOT).
 *    The age and sex follow the UHID in the patient cell (UI-06). Each queue
 *    needs about 530 to 620px there with long names, so a 660px card keeps at
 *    least 12px spare (estimated from the hotfix's measurements; the no-clipping
 *    check measures it).
 *  - under 660px (phone, small tablet): a stacked patient row. Name, UHID and
 *    priority with the status top right, the facts in two columns under small
 *    captions, then the action at full width.
 *
 * Explicit ARIA roles on the table parts keep the table semantics when CSS
 * changes their display.
 */

/** The display switch for the table, its header and its body. */
export const TABLE_MODE = {
  table: "@min-[660px]:table",
  thead: "@min-[660px]:table-header-group",
  tbody: "@min-[660px]:table-row-group @min-[660px]:divide-y-0",
};

/** A visit row: a stacked grid (phone) or a table row. Hover and focus tint it. */
export const ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "transition-colors duration-150 hover:bg-surface-3 focus-within:bg-surface-3 motion-reduce:transition-none",
  "@min-[660px]:table-row @min-[660px]:p-0",
].join(" ");

/** Every body cell. In the table: 8px gutters (20px at the edges; 16px between) and a hairline above. */
export const CELL = [
  "block min-w-0",
  "@min-[660px]:table-cell @min-[660px]:px-[8px] @min-[660px]:py-[12px] @min-[660px]:align-middle @min-[660px]:border-t @min-[660px]:border-line",
  "@min-[660px]:first:pl-[20px] @min-[660px]:last:pr-[20px]",
  // The header's own line sits under the first row: no double rule.
  "[tr:first-child>&]:border-t-0",
].join(" ");

/**
 * A small caption above a fact in the stacked rows (from the cell's
 * `data-label`), dropped in the table where the column header says it.
 * CSS generated text, so it never adds to the row's text content.
 */
export const LABELLED = [
  "before:mb-[2px] before:block before:text-[11px] before:font-semibold before:uppercase before:leading-[16px] before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[660px]:before:content-none",
].join(" ");

/** A column header: light, uppercase micro type, pinned under the app header. */
export const TH = [
  "sticky top-[61px] z-10 h-[40px] bg-surface-3 px-[8px] text-left align-middle",
  "text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3",
  "shadow-[inset_0_-1px_0_var(--color-line)] first:pl-[20px] last:pr-[20px]",
].join(" ");

/**
 * With TH, on an "A / B" heading: under an 860px card it may take two lines
 * (after the "/", which ends a no-wrap span with the word before it), so the
 * heading is never wider than the facts under it. From 860px the card has room
 * to spare (about 190px or more with long names), so the heading stays on one
 * line ("Stay / Admitted", not "Stay /" over "Admitted").
 */
export const TH_PAIR = "whitespace-normal @min-[860px]:whitespace-nowrap";

/**
 * The second fact of an "A / B" cell (the consultant under the department, the
 * consultant under the arrival): its own line in the secondary style, wrapping
 * between its words so it never widens the table.
 */
export const SECOND = "mt-[2px] block whitespace-normal break-words text-caption text-ink-3";

/**
 * The status in a "Status / Action" cell (and the board's acuity in its
 * "Acuity / Since Arrival" cell): top right of a stacked row (over the row,
 * which is `relative`; the cell itself is not positioned), and in the table on
 * its own line above the fact or action under it.
 */
export const STATUS_SLOT =
  "absolute right-[16px] top-[14px] whitespace-nowrap @min-[660px]:static @min-[660px]:mb-[6px] @min-[660px]:flex";

/**
 * A pill on a queue row (status, triage, "Vitals overdue"): one 22px height,
 * so the pills of a row line up (the OPD Queue's QueueStatusBadge and
 * QueueTriageBadge use the same classes).
 */
export const PILL = "h-[22px] px-[8px] py-0 leading-none";
