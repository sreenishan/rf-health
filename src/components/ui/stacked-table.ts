/**
 * Stacked rows for a data table on a phone: below a card width the table's rows become small stacked records
 * instead of a table that scrolls sideways, so no column, status or action is ever out of view (D22; the
 * follow-up list and the OPD Queue do the same with their own breakpoints). On every laptop and desktop window
 * (the 1024 window with the labelled rail kept open too) and on a 768 tablet, a desk's worklist or ledger is a
 * table: it fits its card by wrapping its text, lower column floors, columns as wide as their figures, a
 * reference number that may break after a "/", and, where a list had more columns than its card holds, a
 * secondary fact as a cell's second line under an "A / B" heading. Stacked records are for phones and small
 * tablets only.
 *
 * The markup stays one <table> with one <tr> per record at every width, so tests and screen readers find the
 * same rows; explicit ARIA roles (table, rowgroup, row, columnheader, cell) keep the table semantics when CSS
 * changes the display. The card's body measures itself (put `@container` on it), so the switch follows the
 * menu rail and any side rail as well as the window:
 *
 *  - from the breakpoint: the shared Table's look (48px rows, or 36px compact; 12px cell sides, 8px for
 *    STACK_680 on a card under 860px, the gutter at the row's ends; 6px above and below, 3px compact, as the
 *    shared TD has, so a tall cell keeps clear of the row lines and a 36px (30px) control keeps a 48px (36px)
 *    row);
 *  - below it: each record is a grid on the card's gutters, its main fact first at full width (`full`), the
 *    other facts under small captions (`labelled`: the cell's `data-label`, the column's own title, drawn by
 *    CSS in the caption face whatever the cell's own, so it adds no words to the row's text), and its action
 *    last (`end`), left-aligned at full width; a row holding a critical value takes its red edge on the record
 *    itself (`critical`).
 *
 * The card widths the breakpoints are set against: a 768 tablet about 718px; a full-width card about 900px at
 * 1024 (694px inside with the labelled rail kept open), 935px at 1280 and 1,095px at 1440; a work column beside
 * a 320px side rail about 600px at 1280 and 760px at 1440; a Masters list beside the settings rail about 675px
 * at 1024 and 1280, and 620px at 1536 (with the labelled rail kept open on a 1024 window the settings rail goes
 * above the list, which keeps the column's 694px).
 *
 * One set per breakpoint, every class written out in full so Tailwind's source scan finds it:
 *  - STACK_860: the patient record's full-width tabs (Visits, Prescriptions, Laboratory, Imaging, Follow-ups,
 *    Surgeries), the surgery list, the Admission Requests queue and the full-width vitals histories (the Ward
 *    Chart, Record Vitals and the bed page). Their tables need 730 to 880px (a vitals history about 760px once a
 *    reading carries its Fever or Low SpO₂ pill); a 1024 window gives the card about 900px. Tables on a laptop
 *    window at the default rail; stacked records on a tablet and a phone.
 *  - STACK_680: every full-width worklist and ledger of the lab, radiology, pharmacy, billing, insurance and
 *    records desks and the Audit Log: a table from 680px of card, so on a 768 tablet, on every laptop window and
 *    on the 1024 window with the labelled rail kept open (694px), and stacked records on a phone. On a card under
 *    860px the cells and headings sit on 8px sides instead of 12px; each list needs at most about 685px there
 *    (Result Entry, Released Reports and the Pre-Authorisation and Claims lists hold a secondary fact as a
 *    cell's second line to get there).
 *  - STACK_640: the shorter worklist and history tables of the clinical and ward screens (the patient picker, the
 *    notes histories). They need 420 to 640px, so they stay tables on a tablet and stack on a phone.
 *  - STACK_580: the tables beside a side rail, about 600px at 1280: the bill's work tables, the
 *    pre-authorisation's and claim's bill, the lab order's results, Open Indents, the Stock on Hand ledger;
 *    and every Masters list (about 620px at 1536). Tables on every laptop and tablet, stacked on a phone.
 *  - STACK_560: the record Overview's Recent Visits (compact, about 530px; the Overview column is about 610px at
 *    1280), and the compact tables of the detail screens and Reports (the bill's voided bills, the lab order's
 *    change log and correction grid, the census); stacked on a phone.
 *  - STACK_500: the compact vitals history in the inpatient chart's side column (about 380px at 1280 and 445px at
 *    1440; with a flag it needs about 480px), so it stacks there and is a table only where the chart takes the
 *    page's width; stacked, a reading's four figures share one line. Also the bed page's clinical notes (four
 *    columns in about 440px), so they are a table in the side-by-side column at 1280 and 1440, not only on a tablet.
 *  - The `_FOOT` sets (580, 680 and 560): a totals row under a stacked table, one wrapping line of
 *    captioned figures below the breakpoint.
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
    "@min-[860px]:table-cell @min-[860px]:h-[48px] @min-[860px]:px-[12px] @min-[860px]:py-[6px] @min-[860px]:align-middle",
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
    "@min-[560px]:table-cell @min-[560px]:h-[36px] @min-[560px]:px-[10px] @min-[560px]:py-[3px] @min-[560px]:align-middle",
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
    "@min-[640px]:table-cell @min-[640px]:h-[48px] @min-[640px]:px-[12px] @min-[640px]:py-[6px] @min-[640px]:align-middle",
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
    "@min-[580px]:table-cell @min-[580px]:h-[48px] @min-[580px]:px-[12px] @min-[580px]:py-[6px] @min-[580px]:align-middle",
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

export const STACK_680: StackClasses = {
  table: "block @min-[680px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  // On a card under 860px (a 768 tablet, the 1024 window with the labelled rail kept open) the headings sit on
  // 8px sides, as the cells do.
  head: "hidden @min-[680px]:table-header-group @min-[680px]:[&_th]:px-[8px] @min-[860px]:[&_th]:px-[12px]",
  body: "block @min-[680px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[680px]:table-row @min-[680px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[680px]:table-cell @min-[680px]:h-[48px] @min-[680px]:px-[8px] @min-[680px]:py-[6px] @min-[680px]:align-middle",
    "@min-[860px]:px-[12px]",
    "@min-[680px]:first:pl-gutter @min-[680px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[680px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  // Full width in two columns; one of the three from 480px, so it sits beside the last facts instead of alone.
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[680px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[680px]:shadow-none @min-[680px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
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
    "@min-[500px]:table-cell @min-[500px]:h-[36px] @min-[500px]:px-[10px] @min-[500px]:py-[3px] @min-[500px]:align-middle",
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

/** The compact totals row (STACK_560's tables: 36px rows, 10px cell sides). */
export const STACK_560_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[560px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[20px] gap-y-[8px] px-gutter-sm py-[10px]",
    "@min-[560px]:table-row @min-[560px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[560px]:table-cell @min-[560px]:h-[36px] @min-[560px]:px-[10px] @min-[560px]:py-[3px] @min-[560px]:align-middle",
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
    "@min-[580px]:table-cell @min-[580px]:h-[48px] @min-[580px]:px-[12px] @min-[580px]:py-[6px] @min-[580px]:align-middle",
    "@min-[580px]:first:pl-gutter @min-[580px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[580px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[580px]:before:content-none",
  ].join(" "),
};

export const STACK_680_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[680px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[680px]:table-row @min-[680px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[680px]:table-cell @min-[680px]:h-[48px] @min-[680px]:px-[8px] @min-[680px]:py-[6px] @min-[680px]:align-middle",
    "@min-[860px]:px-[12px]",
    "@min-[680px]:first:pl-gutter @min-[680px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[680px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[680px]:before:content-none",
  ].join(" "),
};
