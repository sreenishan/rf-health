/**
 * Stacked rows for a data table on a phone: below a card width the table's rows become small stacked records
 * instead of a table that scrolls sideways, so no column, status or action is ever out of view (D22; the
 * follow-up list and the OPD Queue do the same with their own breakpoints). On every laptop and desktop window
 * (the 1024 window with the labelled rail kept open too) and on a 768 tablet, a desk's worklist or ledger is a
 * table: it fits its card by wrapping its text (a word longer than its column, a 24-letter investigation or a
 * username, breaks inside it), lower column floors, columns as wide as their figures, a reference or batch number
 * that may break after a "/" or a "-" (with RefUnits' `whole`, only in a card under 860px; without it, at every
 * width), a status pill that may take two lines (only in a card under 860px, PILLS_WRAP_NARROW), and, where a list had more columns than its card holds, a secondary fact as a cell's
 * second line under an "A / B" heading. Stacked records are for phones and small tablets only.
 *
 * The markup stays one <table> with one <tr> per record at every width, so tests and screen readers find the
 * same rows; explicit ARIA roles (table, rowgroup, row, columnheader, cell) keep the table semantics when CSS
 * changes the display. The card's body measures itself (put `@container` on it), so the switch follows the
 * menu rail and any side rail as well as the window:
 *
 *  - from the breakpoint: the shared Table's look (48px rows, or 36px compact; 12px cell sides, 8px for
 *    STACK_660 on a card under 860px and for STACK_550, STACK_600 and STACK_652 under 700px, the gutter at the row's ends; 6px above and
 *    below, 3px compact, as the shared TD has, so a tall cell keeps clear of the row lines and a 36px (30px)
 *    control keeps a 48px (36px) row);
 *  - below it: each record is a grid on the card's gutters, its main fact first at full width (`full`), the
 *    other facts under small captions (`labelled`: the cell's `data-label`, the column's own title, drawn by
 *    CSS in the caption face whatever the cell's own, so it adds no words to the row's text), and its action
 *    last (`end`), left-aligned at full width; a row holding a critical value takes its red edge on the record
 *    itself (`critical`).
 *
 * The card widths the breakpoints are set against, measured as a Windows browser shows the page, with a classic
 * 15 to 17px scrollbar (a long list's page has one): a 768 tablet about 703px; a full-width card about 883px at
 * 1024 (679px with the labelled rail kept open, 807px at 1152), 919px at 1280 and 1,079px at 1440; a work column
 * beside a 320px side rail about 583px at 1280 and 743px at 1440; a Masters list beside the settings rail about
 * 659px at 1024 and 667px at 1280, and about 609px at 1536 (with the labelled rail kept open on a 1024 window the
 * settings rail goes above the list, which keeps the column's 679px). Without a scrollbar each is 15 to 17px wider.
 *
 * One set per breakpoint, every class written out in full so Tailwind's source scan finds it:
 *  - STACK_860: the patient record's full-width tabs (Visits, Prescriptions, Follow-ups, Surgeries; Laboratory
 *    and Imaging moved to STACK_660 in Batch 8), the surgery list, the Admission Requests queue and the full-width vitals histories (the Ward
 *    Chart, Record Vitals and the bed page). Their tables need 730 to 880px (a vitals history about 760px once a
 *    reading carries its Fever or Low SpO₂ pill); a 1024 window gives the card about 900px. Tables on a laptop
 *    window at the default rail; stacked records on a tablet and a phone.
 *  - STACK_660: every full-width worklist and ledger of the lab, radiology, pharmacy, billing, insurance and
 *    records desks, the Audit Log and the patient record's Investigations tab (Laboratory and Imaging, whose
 *    report link sits under "Findings / Report" and "Impression / Report"): a table from 660px of card, so on a 768 tablet, on every laptop window and
 *    on the 1024 window with the labelled rail kept open (679px with a scrollbar), and stacked records on a phone.
 *    On a card under 860px the cells and headings sit on 8px sides instead of 12px; each list needs at most about
 *    660px there with long names and seven-figure amounts, at least 12px under that card (several lists hold a
 *    secondary fact as a cell's second line to get there, for example "Investigation / Sample No.", "Analytes / Entered",
 *    "Consultant / Prescribed", "Closed / Stay", "Diagnosis / Request No. / Status", "Bill / Status",
 *    "Settled / Disallowed / Outstanding", "What Changed / Reason", "Details / Source").
 *  - STACK_640: the shorter worklist and history tables of the clinical and ward screens (the patient picker, the
 *    notes histories). They need 420 to 640px, so they stay tables on a tablet and stack on a phone.
 *  - STACK_550: the tables beside a side rail, about 583px at 1280 with a scrollbar: the bill's work tables, the
 *    pre-authorisation's and claim's bill, the lab order's results, Open Indents, the Stock on Hand ledger; and
 *    the Masters lists that need at most about 540px (at least 652px beside the settings rail, about 609px beside
 *    its form at 1536). On a card under 700px the cells and headings sit on 8px sides; there the side-rail
 *    ledgers need at most about 570px (Posted Charges 567) and those Masters lists at most 538 (Consultants).
 *    Tables on every laptop and tablet, stacked on a phone.
 *  - STACK_600 and STACK_652: STACK_550 with a later switch, for the wider Masters lists, so a window of about
 *    615 to 715px (a landscape phone, a small tablet) stacks them instead of scrolling them sideways. STACK_600:
 *    Drug Formulary (587px on 8px sides) and Users (561), still tables beside their form at 1536 (609px).
 *    STACK_652: Specialties and its note fields (640), which keep the row's width at 1536 (MasterColumns `wide`)
 *    and have 659px beside the settings rail at 1024.
 *  - STACK_560: the record Overview's Recent Visits (compact, about 530px; the Overview column is about 610px at
 *    1280), and the compact tables of the detail screens and Reports (the bill's voided bills, the lab order's
 *    change log and correction grid, the census); stacked on a phone.
 *  - STACK_500: the compact vitals history in the inpatient chart's side column (about 380px at 1280 and 445px at
 *    1440; with a flag it needs about 480px), so it stacks there and is a table only where the chart takes the
 *    page's width; stacked, a reading's four figures share one line. Also the bed page's clinical notes (four
 *    columns in about 440px), so they are a table in the side-by-side column at 1280 and 1440, not only on a tablet.
 *  - The `_FOOT` sets (550, 660 and 560): a totals row under a stacked table, one wrapping line of
 *    captioned figures below the breakpoint.
 */
import { cn } from "@/lib/utils";

/**
 * On a cell of a stacked table: its status pills (the shared Badge) keep to one line from 860px of card, and may
 * take two lines in a narrower card (a 768 tablet, the 1024 and 1152 windows with the labelled rail kept open),
 * where a column as wide as "Partially Approved" or "Advance in excess" would not fit.
 */
export const PILLS_WRAP_NARROW = "@max-[860px]:[&_.rounded-chip]:whitespace-normal";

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

export const STACK_550: StackClasses = {
  table: "block @min-[550px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  // On a card under 700px (beside a side rail at 1280, a Masters list at 1024 and 1280) the headings sit on 8px
  // sides, as the cells do.
  head: "hidden @min-[550px]:table-header-group @min-[550px]:[&_th]:px-[8px] @min-[700px]:[&_th]:px-[12px]",
  body: "block @min-[550px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[550px]:table-row @min-[550px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[550px]:table-cell @min-[550px]:h-[48px] @min-[550px]:px-[8px] @min-[550px]:py-[6px] @min-[550px]:align-middle",
    "@min-[700px]:px-[12px]",
    "@min-[550px]:first:pl-gutter @min-[550px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[550px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[550px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[550px]:shadow-none @min-[550px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_600: StackClasses = {
  table: "block @min-[600px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[600px]:table-header-group @min-[600px]:[&_th]:px-[8px] @min-[700px]:[&_th]:px-[12px]",
  body: "block @min-[600px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[600px]:table-row @min-[600px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[600px]:table-cell @min-[600px]:h-[48px] @min-[600px]:px-[8px] @min-[600px]:py-[6px] @min-[600px]:align-middle",
    "@min-[700px]:px-[12px]",
    "@min-[600px]:first:pl-gutter @min-[600px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[600px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[600px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[600px]:shadow-none @min-[600px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_652: StackClasses = {
  table: "block @min-[652px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  head: "hidden @min-[652px]:table-header-group @min-[652px]:[&_th]:px-[8px] @min-[700px]:[&_th]:px-[12px]",
  body: "block @min-[652px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[652px]:table-row @min-[652px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[652px]:table-cell @min-[652px]:h-[48px] @min-[652px]:px-[8px] @min-[652px]:py-[6px] @min-[652px]:align-middle",
    "@min-[700px]:px-[12px]",
    "@min-[652px]:first:pl-gutter @min-[652px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[652px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[652px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[652px]:shadow-none @min-[652px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
};

export const STACK_660: StackClasses = {
  table: "block @min-[660px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal",
  // On a card under 860px (a 768 tablet, the 1024 and 1152 windows with the labelled rail kept open) the
  // headings sit on 8px sides, as the cells do.
  head: "hidden @min-[660px]:table-header-group @min-[660px]:[&_th]:px-[8px] @min-[860px]:[&_th]:px-[12px]",
  body: "block @min-[660px]:table-row-group",
  row: [
    "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px] sm:px-gutter",
    "@min-[480px]:grid-cols-3",
    "@min-[660px]:table-row @min-[660px]:p-0",
  ].join(" "),
  cell: [
    "block min-w-0 text-ink",
    "@min-[660px]:table-cell @min-[660px]:h-[48px] @min-[660px]:px-[8px] @min-[660px]:py-[6px] @min-[660px]:align-middle",
    "@min-[860px]:px-[12px]",
    "@min-[660px]:first:pl-gutter @min-[660px]:last:pr-gutter",
  ].join(" "),
  labelled: [
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[660px]:before:content-none",
  ].join(" "),
  full: "col-span-2 @min-[480px]:col-span-3",
  // Full width in two columns; one of the three from 480px, so it sits beside the last facts instead of alone.
  end: "col-span-2 text-left @min-[480px]:col-span-1 @min-[660px]:text-right",
  critical: "shadow-[inset_3px_0_0_var(--color-critical)] @min-[660px]:shadow-none @min-[660px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-critical)]",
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

export const STACK_550_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[550px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[550px]:table-row @min-[550px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[550px]:table-cell @min-[550px]:h-[48px] @min-[550px]:px-[8px] @min-[550px]:py-[6px] @min-[550px]:align-middle",
    "@min-[700px]:px-[12px]",
    "@min-[550px]:first:pl-gutter @min-[550px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[550px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[550px]:before:content-none",
  ].join(" "),
};

export const STACK_660_FOOT: StackFootClasses = {
  foot: "block border-t-2 border-ink @min-[660px]:table-footer-group",
  row: [
    "flex flex-wrap items-end gap-x-[24px] gap-y-[8px] px-gutter-sm py-[12px] sm:px-gutter",
    "@min-[660px]:table-row @min-[660px]:p-0",
  ].join(" "),
  cell: [
    "block text-ink",
    "@min-[660px]:table-cell @min-[660px]:h-[48px] @min-[660px]:px-[8px] @min-[660px]:py-[6px] @min-[660px]:align-middle",
    "@min-[860px]:px-[12px]",
    "@min-[660px]:first:pl-gutter @min-[660px]:last:pr-gutter",
  ].join(" "),
  title: "basis-full text-micro font-semibold uppercase tracking-[0.06em] text-ink",
  figure: [
    "tnum tabular-nums @min-[660px]:text-right",
    "before:mb-[2px] before:block before:font-sans before:text-micro before:font-semibold before:not-italic before:uppercase before:tracking-[0.06em] before:text-ink-3",
    "before:content-[attr(data-label)] @min-[660px]:before:content-none",
  ].join(" "),
};
