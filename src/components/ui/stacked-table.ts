/**
 * Stacked rows for a data table that would not fit its card: below a card width the table's rows become small
 * stacked records instead of a table that scrolls sideways, so no column, status or action is ever out of view
 * (the follow-up list and the OPD Queue do the same with their own breakpoints).
 *
 * The markup stays one <table> with one <tr> per record at every width, so tests and screen readers find the
 * same rows; explicit ARIA roles (table, rowgroup, row, columnheader, cell) keep the table semantics when CSS
 * changes the display. The card's body measures itself (put `@container` on it), so the switch follows the
 * menu rail as well as the window:
 *
 *  - from the breakpoint: the shared Table's look (48px rows, or 36px compact; 12px cell sides, the gutter at
 *    the row's ends);
 *  - below it: each record is a two-column grid on the card's gutters, its main fact first at full width (`full`),
 *    the other facts under small captions (`labelled`: the cell's `data-label`, the column's own title, drawn by
 *    CSS so it adds no words to the row's text), and its action last (`end`), left-aligned at full width.
 *
 * One set per breakpoint, every class written out in full so Tailwind's source scan finds it:
 *  - STACK_860: the patient record's full-width tabs (Visits, Prescriptions, Laboratory, Imaging, Follow-ups,
 *    Surgeries), the surgery list, the Admission Requests queue and the full-width vitals histories (the Ward
 *    Chart, Record Vitals and the bed page). Their tables need 730 to 880px (a vitals history about 760px once a
 *    reading carries its Fever or Low SpO₂ pill); a 1024 window gives the card about 900px.
 *  - STACK_780: the Masters lists of six or seven columns (Drug Formulary, Payers, Specialties: 720 to 770px). Beside
 *    the settings rail the list is about 845px at 1440 and 680px at 1280, so they are tables on a 1440 laptop
 *    and stacked records below it.
 *  - STACK_560: the record Overview's Recent Visits (compact, about 530px; the Overview column is about 610px at 1280),
 *    and the compact tables of the detail screens and Reports (the bill's voided bills, the lab order's change log
 *    and correction grid, the census); stacked on a phone.
 *  - STACK_640: the shorter worklist and history tables of the clinical and ward screens (the patient picker, the
 *    notes histories). They need 420 to 640px, so they stay tables on a tablet and stack on a phone. Also the
 *    bill's three work tables (unbilled, posted and prescribed lines), whose fixed figure columns would leave the
 *    description about 80px beside the rail at 1280: tables at 1440, 1024 and on a tablet, stacked at 1280 and on
 *    a phone.
 *  - STACK_580: the ledgers and result tables of the other detail screens beside their rail (the
 *    pre-authorisation's and claim's bill, the lab order's results). They need 500 to 580px, and the column beside
 *    the rail is about 595px at 1280 and 715px at 1440, so they are tables on every desktop and tablet and stack
 *    on a phone.
 *  - STACK_500: the compact vitals history in the inpatient chart's side column (about 380px at 1280 and 445px at
 *    1440; with a flag it needs about 480px), so it stacks there and is a table only where the chart takes the
 *    page's width; stacked, a reading's four figures share one line. Also the bed page's clinical notes (four
 *    columns in about 440px), so they are a table in the side-by-side column at 1280 and 1440, not only on a tablet.
 *  - STACK_700: the full-width worklists and ledgers of the lab, radiology, pharmacy, billing, insurance and
 *    records desks and the Audit Log. A table from 700px of card: a 768 tablet's card (about 718px) and every
 *    laptop and desktop window (about 900px at 1024, 935px at 1280, 1,095px at 1440), so stacked records are
 *    for phones and small tablets only (and the 1024 window with the labelled rail kept open, about 696px).
 *  - STACK_1080: the wide worklists of the lab, pharmacy, billing, insurance and records desks and the Audit Log
 *    (seven to ten columns, 900 to 1080px). A 1440 window gives a full-width card about 1090px, so they are tables
 *    there and stacked records at 1280 and 1024 (cards of about 935 and 900px); stacked, a record lays its facts
 *    out four to a line from 860px of card.
 *  - STACK_1400: the insurance desk's two ten-column worklists (about 1,300 to 1,450px), stacked at every common
 *    window and a table only on a very wide screen; stacked, five facts to a line from 1080px of card.
 *  - The `_FOOT` sets: a totals row under a stacked table, one wrapping line of captioned figures below the
 *    breakpoint.
 */
import { cn } from "@/lib/utils";

/**
 * A body cell's classes in a stacked table: the set's cell, plus its caption (`label`, with `data-label` on the
 * cell), the record's full width (`full`) or the action's place (`end`), then the caller's own classes.
 */
export function stackCell(
  S: StackClasses,
  o: { label?: boolean; full?: boolean; end?: boolean } = {},
  className?: string
): string {
  return cn(S.cell, o.label && S.labelled, o.full && S.full, o.end && S.end, className);
}

export type StackClasses = {
  /** On the Table (with role="table"). */
  table: string;
  /** On THead (role="rowgroup"): the column titles step aside while the rows are stacked. */
  head: string;
  /** On TBody (role="rowgroup"). */
  body: string;
  /** On each body TR (role="row"). */
  row: string;
  /** On every body cell, a plain <td role="cell"> (not TD: its table padding and height would apply when stacked). */
  cell: string;
  /** With `cell`: a fact with its caption above it while stacked (give the cell `data-label`). */
  labelled: string;
  /** With `cell`: the record's main fact, the full width of the stacked record. */
  full: string;
  /** With `cell`: the action cell, last in the stacked record (left-aligned there); right-aligned in the table. */
  end: string;
  /**
   * On a body TR holding a critical value (with its own tint): the 3px red edge on the record's left side. A
   * stacked record draws it on the record itself; the table on its first cell, as before. (On the first cell of
   * a stacked record it would sit over the first letters of the main fact.)
   */
  critical: string;
};

export const STACK_860: StackClasses = {
  table: "block @min-[860px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[860px]:table-header-group",
  body: "block @min-[860px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[600px]:grid-cols-3",
    "@min-[860px]:table-row @min-[860px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[860px]:table-cell @min-[860px]:h-[48px] @min-[860px]:px-[12px] @min-[860px]:py-[8px] @min-[860px]:align-middle",
    "@min-[860px]:first:pl-gutter @min-[860px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[860px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[600px]:col-span-3",
  // Full width in two columns; one of the three from 600px, so it sits beside the last facts instead of alone.
  end: "col-span-2 text-left @min-[600px]:col-span-1 @min-[860px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[860px]:shadow-none @min-[860px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_780: StackClasses = {
  table: "block @min-[780px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[780px]:table-header-group",
  body: "block @min-[780px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[600px]:grid-cols-3",
    "@min-[780px]:table-row @min-[780px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[780px]:table-cell @min-[780px]:h-[48px] @min-[780px]:px-[12px] @min-[780px]:py-[8px] @min-[780px]:align-middle",
    "@min-[780px]:first:pl-gutter @min-[780px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[780px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[600px]:col-span-3",
  end: "col-span-2 text-left @min-[600px]:col-span-1 @min-[780px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[780px]:shadow-none @min-[780px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_560: StackClasses = {
  table: "block @min-[560px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[560px]:table-header-group",
  body: "block @min-[560px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[12px]",
    "@min-[560px]:table-row @min-[560px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[560px]:table-cell @min-[560px]:h-[36px] @min-[560px]:px-[10px] @min-[560px]:py-[6px] @min-[560px]:align-middle",
    "@min-[560px]:first:pl-gutter-sm @min-[560px]:last:pr-gutter-sm",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[560px]:before:content-none",
  ].join(" "),
  full: "col-span-2",
  end: "col-span-2 text-left @min-[560px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[560px]:shadow-none @min-[560px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_640: StackClasses = {
  table: "block @min-[640px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[640px]:table-header-group",
  body: "block @min-[640px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[640px]:table-row @min-[640px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[640px]:table-cell @min-[640px]:h-[48px] @min-[640px]:px-[12px] @min-[640px]:py-[8px] @min-[640px]:align-middle",
    "@min-[640px]:first:pl-gutter @min-[640px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[640px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[640px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[640px]:shadow-none @min-[640px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_580: StackClasses = {
  table: "block @min-[580px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[580px]:table-header-group",
  body: "block @min-[580px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[580px]:table-row @min-[580px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[580px]:table-cell @min-[580px]:h-[48px] @min-[580px]:px-[12px] @min-[580px]:py-[8px] @min-[580px]:align-middle",
    "@min-[580px]:first:pl-gutter @min-[580px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[580px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[580px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[580px]:shadow-none @min-[580px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_700: StackClasses = {
  table: "block @min-[700px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[700px]:table-header-group",
  body: "block @min-[700px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[700px]:table-row @min-[700px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[700px]:table-cell @min-[700px]:h-[48px] @min-[700px]:px-[12px] @min-[700px]:py-[8px] @min-[700px]:align-middle",
    "@min-[700px]:first:pl-gutter @min-[700px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[700px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  // Full width in two columns; one of the three from 480px, so it sits beside the last facts instead of alone.
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[700px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[700px]:shadow-none @min-[700px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_500: StackClasses = {
  table: "block @min-[500px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[500px]:table-header-group",
  body: "block @min-[500px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[12px] gap-y-[8px] px-gutter-sm py-[12px]",
    "@min-[340px]:grid-cols-4",
    "@min-[500px]:table-row @min-[500px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[500px]:table-cell @min-[500px]:h-[36px] @min-[500px]:px-[10px] @min-[500px]:py-[6px] @min-[500px]:align-middle",
    "@min-[500px]:first:pl-gutter-sm @min-[500px]:last:pr-gutter-sm",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[500px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[340px]:col-span-4",
  end: "col-span-2 text-left @min-[340px]:col-span-4 @min-[500px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[500px]:shadow-none @min-[500px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_1080: StackClasses = {
  table: "block @min-[1080px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[1080px]:table-header-group",
  body: "block @min-[1080px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[600px]:grid-cols-3 @min-[860px]:grid-cols-4",
    "@min-[1080px]:table-row @min-[1080px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[1080px]:table-cell @min-[1080px]:h-[48px] @min-[1080px]:px-[12px] @min-[1080px]:py-[8px] @min-[1080px]:align-middle",
    "@min-[1080px]:first:pl-gutter @min-[1080px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[1080px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[600px]:col-span-3 @min-[860px]:col-span-4",
  // Full width in two columns; one of three (or four) from 600px, beside the last facts.
  end: "col-span-2 text-left @min-[600px]:col-span-1 @min-[1080px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[1080px]:shadow-none @min-[1080px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_1400: StackClasses = {
  table: "block @min-[1400px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[1400px]:table-header-group",
  body: "block @min-[1400px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[600px]:grid-cols-3 @min-[860px]:grid-cols-4 @min-[1080px]:grid-cols-5",
    "@min-[1400px]:table-row @min-[1400px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[1400px]:table-cell @min-[1400px]:h-[48px] @min-[1400px]:px-[12px] @min-[1400px]:py-[8px] @min-[1400px]:align-middle",
    "@min-[1400px]:first:pl-gutter @min-[1400px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[1400px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[600px]:col-span-3 @min-[860px]:col-span-4 @min-[1080px]:col-span-5",
  end: "col-span-2 text-left @min-[600px]:col-span-1 @min-[1400px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[1400px]:shadow-none @min-[1400px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

/** A totals row (`<tfoot>`) under a stacked table: its cells, its title and its captioned figures. */
export type StackFootClasses = {
  /** On the tfoot. */
  foot: string;
  /** On its one tr: a table row from the breakpoint, one wrapping line of figures below it. */
  row: string;
  /** On every cell. */
  cell: string;
  /** With `cell`: the row's title ("Outstanding across 3 encounters"), a line of its own while stacked. */
  title: string;
  /** With `cell`: a figure, right-aligned in the table, under its caption (`data-label`) while stacked. */
  figure: string;
};

export const STACK_640_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[640px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[640px]:table-row @min-[640px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[640px]:table-cell @min-[640px]:h-[48px] @min-[640px]:px-[12px] @min-[640px]:py-[8px] @min-[640px]:align-middle",
    "@min-[640px]:first:pl-gutter @min-[640px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[640px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[640px]:before:content-none",
  ].join(" "),
};

/** The compact totals row (STACK_560's tables: 36px rows, 10px cell sides). */
export const STACK_560_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[560px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[20px] gap-y-[8px] px-gutter-sm py-[10px]",
    "@min-[560px]:table-row @min-[560px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[560px]:table-cell @min-[560px]:h-[36px] @min-[560px]:px-[10px] @min-[560px]:py-[6px] @min-[560px]:align-middle",
    "@min-[560px]:first:pl-gutter-sm @min-[560px]:last:pr-gutter-sm",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[560px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[560px]:before:content-none",
  ].join(" "),
};

export const STACK_580_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[580px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[580px]:table-row @min-[580px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[580px]:table-cell @min-[580px]:h-[48px] @min-[580px]:px-[12px] @min-[580px]:py-[8px] @min-[580px]:align-middle",
    "@min-[580px]:first:pl-gutter @min-[580px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[580px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[580px]:before:content-none",
  ].join(" "),
};

export const STACK_860_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[860px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[860px]:table-row @min-[860px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[860px]:table-cell @min-[860px]:h-[48px] @min-[860px]:px-[12px] @min-[860px]:py-[8px] @min-[860px]:align-middle",
    "@min-[860px]:first:pl-gutter @min-[860px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[860px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[860px]:before:content-none",
  ].join(" "),
};

export const STACK_1400_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[1400px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[1400px]:table-row @min-[1400px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[1400px]:table-cell @min-[1400px]:h-[48px] @min-[1400px]:px-[12px] @min-[1400px]:py-[8px] @min-[1400px]:align-middle",
    "@min-[1400px]:first:pl-gutter @min-[1400px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[1400px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[1400px]:before:content-none",
  ].join(" "),
};

export const STACK_1080_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[1080px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[1080px]:table-row @min-[1080px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[1080px]:table-cell @min-[1080px]:h-[48px] @min-[1080px]:px-[12px] @min-[1080px]:py-[8px] @min-[1080px]:align-middle",
    "@min-[1080px]:first:pl-gutter @min-[1080px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[1080px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[1080px]:before:content-none",
  ].join(" "),
};

export const STACK_700_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[700px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[700px]:table-row @min-[700px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[700px]:table-cell @min-[700px]:h-[48px] @min-[700px]:px-[12px] @min-[700px]:py-[8px] @min-[700px]:align-middle",
    "@min-[700px]:first:pl-gutter @min-[700px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[700px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[700px]:before:content-none",
  ].join(" "),
};
