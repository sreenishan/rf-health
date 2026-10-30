/**
 * The inpatient list's one responsive structure, as class lists: the OPD
 * Queue's pattern (#22, @/components/queue-table-classes) at this list's own
 * breakpoint, banded ward by ward. Ward Patients (/nurse/inpatients) and the
 * doctor's Inpatients (/doctor/inpatients) both use it (Wave 3; UI-26: the
 * action stays in reach on a phone, nothing scrolls sideways).
 *
 * A single <table> with one <tbody> per ward, opened by its band row, and one
 * <tr> (role row) per patient, laid out by the card's own width (`@container`
 * on the Card), so it follows the sidebar:
 *
 *  - from 860px: a real table, its light header pinned under the app header
 *    (61px; the column header is the queues' TH), thin row rules, every cell
 *    vertically centred.
 *  - 640 to 859px: each patient a compact grid row on five columns: the
 *    patient (three columns) and the bed on the first line, the facts as small
 *    labelled cells on the second, the chart's link in the fifth column.
 *  - under 640px (phone): a stacked row: the patient with the bed top right,
 *    the facts in two columns, then the chart's link at full width.
 *
 * Explicit ARIA roles keep the table semantics when CSS changes the display.
 * Every class is written out in full so Tailwind's source scan finds it.
 */

/** The display switch for the table, its header and each ward's body. */
export const WARD_TABLE_MODE = {
  table: "@min-[860px]:table",
  thead: "@min-[860px]:table-header-group",
  tbody: "@min-[860px]:table-row-group @min-[860px]:divide-y-0",
};

/** A ward's body after the first: a rule above it in the compact layouts (the table rules its band instead). */
export const WARD_NEXT_BODY = "border-t border-line @min-[860px]:border-t-0";

/** The band row that opens a ward, and its header cell (the ward's name and how many beds are occupied). */
export const WARD_BAND_ROW = "block @min-[860px]:table-row";
export const WARD_BAND =
  "block bg-surface-3 px-[16px] py-[8px] text-left font-normal @min-[640px]:px-[20px] @min-[860px]:table-cell";
/** The band of a ward after the first, in the table. */
export const WARD_NEXT_BAND = "@min-[860px]:border-t @min-[860px]:border-line";

/** A patient row: grid (phone, tablet) or table row. Hover and focus tint it. */
export const WARD_ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "transition-colors duration-150 hover:bg-surface-3 focus-within:bg-surface-3 motion-reduce:transition-none",
  "@min-[640px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,0.6fr)_148px] @min-[640px]:gap-y-[8px] @min-[640px]:px-[20px]",
  "@min-[860px]:table-row @min-[860px]:p-0",
].join(" ");

/** Every body cell. In the table: 8px gutters (20px at the card's edges) and a hairline above. */
export const WARD_CELL = [
  "block min-w-0",
  "@min-[860px]:table-cell @min-[860px]:border-t @min-[860px]:border-line @min-[860px]:px-[8px] @min-[860px]:py-[12px] @min-[860px]:align-middle",
  "@min-[860px]:first:pl-[20px] @min-[860px]:last:pr-[20px]",
].join(" ");

/**
 * A small caption above a fact in the compact layouts (from the cell's
 * `data-label`), dropped in the table where the column header says it. CSS
 * generated text, so it never adds to the row's text content.
 */
export const WARD_LABELLED = [
  "before:mb-[2px] before:block before:text-micro before:font-semibold before:uppercase before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[860px]:before:content-none",
].join(" ");

/** The bed cell: top right of a phone row, beside the patient on a tablet, its own column in the table. */
export const WARD_BED_CELL =
  "absolute right-[16px] top-[14px] @min-[640px]:static @min-[640px]:col-start-4 @min-[640px]:row-start-1 @min-[640px]:self-start";

/** The bed as a chip. In the table a long bed number ("CTICU-POSTOP-01A") may break after a hyphen, so the column stays narrow. */
export const BED_CHIP =
  "inline-flex h-[24px] items-center whitespace-nowrap rounded-chip border border-line bg-surface-3 px-[8px] text-label font-semibold tnum text-ink @min-[860px]:h-auto @min-[860px]:min-h-[24px] @min-[860px]:whitespace-normal @min-[860px]:py-[2px]";

/** The patient cell: the first line of every layout, clear of the bed chip on a phone. */
export const WARD_PATIENT_CELL =
  "order-first col-span-2 pr-[88px] @min-[640px]:order-none @min-[640px]:col-span-3 @min-[640px]:col-start-1 @min-[640px]:row-start-1 @min-[640px]:pr-0";

/** The PatientCell inside it: the name a step larger in the compact layouts. */
export const WARD_PATIENT = "text-[15px] leading-[20px] @min-[860px]:min-w-[180px] @min-[860px]:text-body";

/** The chart's link cell: full width on a phone, a fixed column beside the details otherwise. */
export const WARD_ACTION_CELL =
  "col-span-2 @min-[640px]:col-span-1 @min-[640px]:col-start-5 @min-[640px]:row-span-2 @min-[640px]:row-start-1 @min-[640px]:self-center";

/** The chart's link itself (with buttonVariants secondary sm). */
export const WARD_ACTION = "w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold @min-[860px]:w-auto";
