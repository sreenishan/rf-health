import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Batch 8, area B (D8 remainder): the worklists that were still stacked records
 * on a 768 tablet and on the 1024 window with the labelled rail kept open are
 * tables from 660px of card, with two related facts sharing a cell under an
 * "A / B" heading. Read from the source; no server, no browser. The widths
 * themselves (a table with at least 12px spare beside a classic scrollbar) are
 * measured by no-clipping.spec.ts.
 *
 * Covered: the OPD Queue (/doctor), the nurse's OPD queue (/nurse), the
 * casualty board (/emergency), Inpatients (/doctor/inpatients), Ward Patients
 * (/nurse/inpatients), the follow-up list (/follow-ups) and the patient
 * record's Investigations tab (Laboratory and Imaging).
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

const APP = "src/app/(app)";
const QUEUE_CLASSES = "src/components/queue-table-classes.ts";
const WARD_CLASSES = "src/components/ward-list-classes.ts";
const OPD_QUEUE = `${APP}/doctor/_components/queue-table.tsx`;
const NURSE_QUEUE = `${APP}/nurse/page.tsx`;
const BOARD_UI = `${APP}/emergency/_components/board-ui.tsx`;
const INPATIENTS = `${APP}/doctor/inpatients/page.tsx`;
const WARD_PATIENTS = `${APP}/nurse/inpatients/page.tsx`;
const FOLLOW_UPS = `${APP}/follow-ups/page.tsx`;
const RECORD = `${APP}/patients/[id]/page.tsx`;

/** The JSX of every <th role="columnheader"> (or <TH role="columnheader">) in a source, in order. */
function headingSources(src: string): string[] {
  return [...src.matchAll(/<(?:th|TH) role="columnheader"[^>]*>([\s\S]*?)<\/(?:th|TH)>/g)].map((m) => m[1]);
}

/** The text of one heading's JSX as a screen reader reads it (a no-wrap span keeps its words). */
const headingText = (jsx: string) =>
  jsx
    .replace(/<span className="sr-only">([^<]*)<\/span>/g, "[$1]")
    .replace(/<span className="whitespace-nowrap">([^<]*)<\/span>/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** The text of every column heading in a source, in order. */
function headings(src: string): string[] {
  return headingSources(src).map(headingText);
}

/** The part of the record page that draws the Investigations tab. */
function investigationsTab(): string {
  const src = read(RECORD);
  const from = src.indexOf('{tab === "investigations" && (');
  const to = src.indexOf('{tab === "follow-ups" && (');
  expect(from, "the Investigations tab").toBeGreaterThan(0);
  return src.slice(from, to);
}

test("the shared queue and ward list classes switch to a table at 660px of card, with no compact band", () => {
  for (const file of [QUEUE_CLASSES, WARD_CLASSES]) {
    const src = read(file);
    expect(src, file).toContain('table: "@min-[660px]:table"');
    expect(src, file).toContain('thead: "@min-[660px]:table-header-group"');
    // The old switches (1040 and 860) and the 640 to 1039 compact grid are gone.
    expect(src, file).not.toMatch(/@min-\[(640|860|1040)px\]:(table|grid-cols|col-start|col-span|static)/);
  }
  for (const file of [OPD_QUEUE, NURSE_QUEUE, BOARD_UI, INPATIENTS, WARD_PATIENTS]) {
    expect(read(file), file).not.toMatch(/@min-\[640px\]:/);
  }
});

test("the three queues have five columns, the second fact of a pair on its own line", () => {
  expect(headings(read(OPD_QUEUE))).toEqual(["Time", "Patient", "Department / Consultant", "Vitals", "Status / Action"]);
  expect(headings(read(NURSE_QUEUE))).toEqual(["Booked", "Patient", "Department / Consultant", "Vitals", "Status / Action"]);
  expect(headings(read(BOARD_UI))).toEqual([
    "Acuity / Since Arrival",
    "Patient",
    "Presenting Complaint",
    "Arrival / Consultant",
    "Stage",
  ]);
  for (const file of [OPD_QUEUE, NURSE_QUEUE, BOARD_UI]) {
    const src = read(file);
    // The pair's heading may take two lines; the second fact is the shared secondary line.
    expect(src, file).toContain("TH_PAIR");
    expect(src, file).toMatch(/className=\{(cn\()?SECOND\b/);
  }
  // The age and sex follow the UHID in the patient cell (UI-06), not a column of their own.
  expect(read(OPD_QUEUE)).toContain("{ageSex(r.age, r.sex)}");
  expect(read(NURSE_QUEUE)).toMatch(/<PatientCell[\s\S]{0,400}age=\{r\.age\}\s+sex=\{r\.sex\}/);
  // Test hooks kept: the nurse's Booked and Vitals cells, the OPD Queue's Time cell, the board's acuity.
  expect(read(NURSE_QUEUE)).toContain('data-label="Booked"');
  expect(read(NURSE_QUEUE)).toContain('data-label="Vitals"');
  expect(read(OPD_QUEUE)).toContain('data-label="Time"');
  expect(read(BOARD_UI)).toContain("data-acuity={meta.value}");
});

test("the inpatient lists fold the stay with its admission date, and the doctor's status with Open Chart", () => {
  expect(headings(read(INPATIENTS))).toEqual(["Bed", "Patient", "Consultant", "Stay / Admitted", "Status / Action"]);
  expect(headings(read(WARD_PATIENTS))).toEqual(["Bed", "Patient", "Consultant", "Stay / Admitted", "[Actions]"]);
  // The ward band spans every column.
  expect(read(INPATIENTS)).toContain("colSpan={5}");
  expect(read(WARD_PATIENTS)).toContain("colSpan={5}");
});

test("the follow-up list is a table from 660px with the UHID under the name and the status under the due day", () => {
  const src = read(FOLLOW_UPS);
  expect(src).toContain('const FU_TABLE = "block @min-[660px]:table');
  expect(src).not.toMatch(/@min-\[880px\]/);
  expect(headings(src)).toEqual(["Patient / UHID", "Consultant", "Due / Status", "Instructions", "Action"]);
  expect(src).toContain('data-label="Due / Status"');
  expect(src).toContain("data-follow-up-phone");
});

test("the record's Laboratory and Imaging are tables from 660px, the report under the findings", () => {
  const tab = investigationsTab();
  expect(tab).not.toContain("STACK_860");
  expect(tab).toContain("className={STACK_660.table}");
  const heads = headings(tab);
  expect(heads).toEqual([
    "Test",
    "Ordered",
    "Consultant",
    "Stage",
    "Findings / Report",
    "Study",
    "Modality",
    "Ordered",
    "Consultant",
    "Stage",
    "Impression / Report",
  ]);
  // The consultant keeps its place in each row (the third cell of a lab row, the fourth of an imaging row).
  expect(tab).toContain("data-lab-order={l.order.id}");
  expect(tab).toContain("data-imaging-order={r.order.id}");
});

test("every new 'A / B' heading keeps its slash with the word before it, never alone or at the start of a line", () => {
  const pairs: [string, string[]][] = [
    [OPD_QUEUE, ["Department / Consultant"]],
    [NURSE_QUEUE, ["Department / Consultant"]],
    [BOARD_UI, ["Acuity / Since Arrival", "Arrival / Consultant"]],
    [INPATIENTS, ["Stay / Admitted"]],
    [WARD_PATIENTS, ["Stay / Admitted"]],
    [FOLLOW_UPS, ["Patient / UHID", "Due / Status"]],
    [RECORD, ["Findings / Report", "Impression / Report"]],
  ];
  for (const [file, want] of pairs) {
    const all = headingSources(read(file));
    for (const heading of want) {
      const th = all.find((h) => headingText(h) === heading);
      expect(th, `${file}: "${heading}" is still a column heading, word for word`).toBeDefined();
      // The slash ends a no-wrap span with the word before it ("Stay /"), so a break can only follow it.
      expect(th!, `${file}: "${heading}" holds its "/" with the word before it`).toMatch(
        /<span className="whitespace-nowrap">[^<]* \/<\/span>/
      );
      const free = th!.replace(/<span className="whitespace-nowrap">[^<]*<\/span>/g, "");
      expect(free, `${file}: "${heading}" has no free "/"`).not.toContain("/");
    }
  }
  // The casualty board's acuity heading breaks only after "Acuity /": "Since Arrival" is never split.
  expect(read(BOARD_UI)).toContain('<span className="whitespace-nowrap">Since Arrival</span>');
});
