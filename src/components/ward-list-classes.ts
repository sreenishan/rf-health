/**
 * The inpatient list's one responsive structure, as class lists: the OPD
 * Queue's pattern (#22, @/components/queue-table-classes) at the same 660px
 * switch, banded ward by ward. Ward Patients (/nurse/inpatients) and the
 * doctor's Inpatients (/doctor/inpatients) both use it (Wave 3; UI-26: the
 * action stays in reach on a phone, nothing scrolls sideways).
 *
 * A single <table> with one <tbody> per ward, opened by its band row, and one
 * <tr> (role row) per patient, laid out by the card's own width (`@container`
 * on the Card), so it follows the sidebar:
 *
 *  - from 660px: a real table (Batch 8, D8 remainder: a 768 tablet, about
 *    703px of card, and the 1024 window with the labelled rail kept open,
 *    679px, both with a classic scrollbar), its light header pinned under the
 *    app header (61px; the column header is the queues' TH), thin row rules,
 *    every cell vertically centred. To fit, the admission date sits under the
 *    day of stay ("Stay / Admitted") and, on the doctor's list, the status
 *    above the chart's link ("Status / Action"). Without the column floors the
 *    wide table keeps (from 860px), the doctor's list needs about 590px and
 *    Ward Patients about 550px with long names, so a 660px card keeps at least
 *    12px spare (estimated from the hotfix's measurements: 862 and 762px with
 *    the old seven and six columns and their floors).
 *  - under 660px (phone, small tablet): a stacked row: the patient with the
 *    bed top right, the facts in two columns, then the chart's link at full
 *    width.
 *
 * Explicit ARIA roles keep the table semantics when CSS changes the display.
 * Every class is written out in full so Tailwind's source scan finds it.
 */

/** The display switch for the table, its header and each ward's body. */
export const WARD_TABLE_MODE = {
  table: "@min-[660px]:table",
  thead: "@min-[660px]:table-header-group",
  tbody: "@min-[660px]:table-row-group @min-[660px]:divide-y-0",
};

/** A ward's body after the first: a rule above it in the stacked rows (the table rules its band instead). */
export const WARD_NEXT_BODY = "border-t border-line @min-[660px]:border-t-0";

/** The band row that opens a ward, and its header cell (the ward's name and how many beds are occupied). */
export const WARD_BAND_ROW = "block @min-[660px]:table-row";
export const WARD_BAND =
  "block bg-surface-3 px-[16px] py-[8px] text-left font-normal @min-[660px]:table-cell @min-[660px]:px-[20px]";
/** The band of a ward after the first, in the table. */
export const WARD_NEXT_BAND = "@min-[660px]:border-t @min-[660px]:border-line";

/** A patient row: a stacked grid (phone) or a table row. Hover and focus tint it. */
export const WARD_ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "transition-colors duration-150 hover:bg-surface-3 focus-within:bg-surface-3 motion-reduce:transition-none",
  "@min-[660px]:table-row @min-[660px]:p-0",
].join(" ");

/** Every body cell. In the table: 8px gutters (20px at the card's edges) and a hairline above. */
export const WARD_CELL = [
  "block min-w-0",
  "@min-[660px]:table-cell @min-[660px]:border-t @min-[660px]:border-line @min-[660px]:px-[8px] @min-[660px]:py-[12px] @min-[660px]:align-middle",
  "@min-[660px]:first:pl-[20px] @min-[660px]:last:pr-[20px]",
].join(" ");

/**
 * A small caption above a fact in the stacked rows (from the cell's
 * `data-label`), dropped in the table where the column header says it. CSS
 * generated text, so it never adds to the row's text content.
 */
export const WARD_LABELLED = [
  "before:mb-[2px] before:block before:text-micro before:font-semibold before:uppercase before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[660px]:before:content-none",
].join(" ");

/** The bed cell: top right of a phone row, its own column in the table. */
export const WARD_BED_CELL = "absolute right-[16px] top-[14px] @min-[660px]:static";

/**
 * The bed as a chip. In the 660 to 859px table a long bed number ("CTICU-POSTOP-01A") may break after a hyphen,
 * so the column stays narrow; from an 860px card, where the table has room to spare, it stays on one line.
 */
export const BED_CHIP =
  "inline-flex h-[24px] items-center whitespace-nowrap rounded-chip border border-line bg-surface-3 px-[8px] text-label font-semibold tnum text-ink @min-[660px]:h-auto @min-[660px]:min-h-[24px] @min-[660px]:whitespace-normal @min-[660px]:py-[2px] @min-[860px]:whitespace-nowrap";

/** The patient cell: the first line of every layout, clear of the bed chip on a phone. */
export const WARD_PATIENT_CELL = "order-first col-span-2 pr-[88px]";

/** The PatientCell inside it: the name a step larger in the stacked rows; a floor for the name in the wide table. */
export const WARD_PATIENT = "text-[15px] leading-[20px] @min-[660px]:text-body @min-[860px]:min-w-[180px]";

/** The consultant's name: a floor in the wide table only, so the 660px table can narrow it to its longest word. */
export const WARD_CONSULTANT = "block break-words @min-[860px]:min-w-[120px]";

/** The "Stay / Admitted" cell's second and third lines: the admission date (and type), in the secondary style. */
export const WARD_SECOND = "mt-[2px] block text-caption text-ink-3";

/** The chart's link cell: full width on a phone, a column as narrow as its link (and status) in the table. */
export const WARD_ACTION_CELL = "col-span-2";

/** The status above the chart's link ("Status / Action"): its own line in both layouts. */
export const WARD_STATUS = "mb-[8px] flex whitespace-nowrap @min-[660px]:mb-[6px]";

/** The chart's link itself (with buttonVariants secondary sm). */
export const WARD_ACTION = "w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold @min-[660px]:w-auto";
