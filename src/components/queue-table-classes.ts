/**
 * The OPD queue's one responsive structure, as class lists: the one copy for
 * every queue table (the doctor's OPD Queue #22, whose local
 * `doctor/_components/queue-table-classes.ts` is a named re-export of this
 * file, the nurse's OPD queue and the casualty board; Ward Patients takes the
 * column header). The values are byte for byte the released OPD Queue's, so
 * the released page renders as before. Every class is written out in full so
 * Tailwind's source scan finds it.
 *
 * The queue is always a single <table> with one <tr> per visit (tests find
 * visits by `table tbody tr` and role row, so there is never a second copy of
 * a row). The card measures itself (`@container` on the Card):
 *
 *  - from 1040px (a 1440 window with a classic scrollbar gives the card about 1079px): a real table. Light header row pinned under the app header
 *    (61px: the 60px header row and its hairline), thin row separators, no
 *    vertical rules, every cell vertically centred.
 *  - 640 to 1039px (tablet, laptop with the sidebar open): each row is a
 *    compact grid. Patient and status on the first line, time, age/sex,
 *    department and consultant as small labelled facts on the second, vitals
 *    on the third, the action column on the right.
 *  - under 640px (phone): a stacked patient row. Name, UHID and priority with
 *    the status top right, the facts in two columns, then the action at full
 *    width.
 *
 * Explicit ARIA roles on the table parts keep the table semantics when CSS
 * changes their display.
 */

/** The display switch for the table, its header and its body. */
export const TABLE_MODE = {
  table: "@min-[1040px]:table",
  thead: "@min-[1040px]:table-header-group",
  tbody: "@min-[1040px]:table-row-group @min-[1040px]:divide-y-0",
};

/** A visit row: grid (phone, tablet) or table row. Hover and focus tint it. */
export const ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "transition-colors duration-150 hover:bg-surface-3 focus-within:bg-surface-3 motion-reduce:transition-none",
  "@min-[640px]:grid-cols-[minmax(0,0.8fr)_minmax(0,0.7fr)_minmax(0,1.2fr)_minmax(0,1.3fr)_176px] @min-[640px]:gap-y-[8px] @min-[640px]:px-[20px]",
  "@min-[1040px]:table-row @min-[1040px]:p-0",
].join(" ");

/** Every body cell. In the table: 8px gutters (20px at the edges; 16px between) and a hairline above. */
export const CELL = [
  "block min-w-0",
  "@min-[1040px]:table-cell @min-[1040px]:px-[8px] @min-[1040px]:py-[12px] @min-[1040px]:align-middle @min-[1040px]:border-t @min-[1040px]:border-line",
  "@min-[1040px]:first:pl-[20px] @min-[1040px]:last:pr-[20px]",
  // The header's own line sits under the first row: no double rule.
  "[tr:first-child>&]:border-t-0",
].join(" ");

/**
 * A small caption above a fact in the compact layouts (from the cell's
 * `data-label`), dropped in the table where the column header says it.
 * CSS generated text, so it never adds to the row's text content.
 */
export const LABELLED = [
  "before:mb-[2px] before:block before:text-[11px] before:font-semibold before:uppercase before:leading-[16px] before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[1040px]:before:content-none",
].join(" ");

/** A column header: light, uppercase micro type, pinned under the app header. */
export const TH = [
  "sticky top-[61px] z-10 h-[40px] bg-surface-3 px-[8px] text-left align-middle",
  "text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3",
  "shadow-[inset_0_-1px_0_var(--color-line)] first:pl-[20px] last:pr-[20px]",
].join(" ");

/**
 * A pill on a queue row (status, triage, "Vitals overdue"): one 22px height,
 * so the pills of a row line up (the OPD Queue's QueueStatusBadge and
 * QueueTriageBadge use the same classes).
 */
export const PILL = "h-[22px] px-[8px] py-0 leading-none";
