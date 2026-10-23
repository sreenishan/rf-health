import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 3 integration: one pattern per thing across the nine screens (the
 * casualty board and Casualty Arrival, the nurse's OPD queue, Record Vitals,
 * Ward Patients and the Ward Chart, the doctor's consultation, Inpatients and
 * the inpatient chart), read from the source. Presentation only; no server,
 * no browser. The tracks' own specs hold their screens' behaviour.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

const APP = "src/app/(app)";
const BOARD = `${APP}/emergency/page.tsx`;
const ARRIVAL = `${APP}/emergency/new/page.tsx`;
const BOARD_UI = `${APP}/emergency/_components/board-ui.tsx`;
const NURSE_QUEUE = `${APP}/nurse/page.tsx`;
const RECORD_VITALS = `${APP}/nurse/vitals/[encounterId]/page.tsx`;
const WARD_PATIENTS = `${APP}/nurse/inpatients/page.tsx`;
const WARD_CHART = `${APP}/nurse/inpatients/[admissionId]/page.tsx`;
const CONSULT = `${APP}/doctor/consult/[encounterId]/page.tsx`;
const INPATIENTS = `${APP}/doctor/inpatients/page.tsx`;
const CHART = `${APP}/doctor/inpatients/[admissionId]/page.tsx`;

const SCREENS = [BOARD, ARRIVAL, NURSE_QUEUE, RECORD_VITALS, WARD_PATIENTS, WARD_CHART, CONSULT, INPATIENTS, CHART];

test("the heading facts line is the one shared component wherever a screen draws one", () => {
  const shared = read("src/components/heading-facts.tsx");
  expect(shared).toContain("export function HeadingFacts(");
  for (const file of [BOARD, ARRIVAL, NURSE_QUEUE, RECORD_VITALS, WARD_PATIENTS, INPATIENTS]) {
    const src = read(file);
    expect(src, file).toContain('from "@/components/heading-facts";');
    expect(src, file).toContain("<HeadingFacts");
    // No local copy of the line's markup.
    expect(src, file).not.toContain("gap-x-[10px] gap-y-[4px] text-label text-ink-3");
  }
  expect(read(BOARD_UI), "the board's own copy is gone").not.toContain("export function HeadingFacts");
  // The consultation and the two charts keep one plain context line: specs read
  // the consultation's as one string ("<department> · Consultant <name>").
  for (const file of [CONSULT, CHART, WARD_CHART]) expect(read(file), file).not.toContain("<HeadingFacts");
});

test("the screens draw no page breadcrumb of their own", () => {
  for (const file of SCREENS) expect(read(file), file).not.toMatch(/breadcrumb=\{/);
});
