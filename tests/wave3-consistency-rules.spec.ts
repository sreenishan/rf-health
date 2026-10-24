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

test("one stay summary card on the doctor's chart and the ward chart", () => {
  const FACTS_ROW =
    "grid grid-cols-1 gap-x-[24px] gap-y-[12px] border-t border-line px-[16px] py-[14px] sm:px-[18px] @min-[560px]:grid-cols-2 @min-[960px]:grid-cols-4";
  for (const file of [CHART, WARD_CHART]) {
    const src = read(file);
    expect(src, file).toContain('<section aria-label="Stay summary" className="@container mb-[20px]">');
    // One icon per figure: the stay is the hourglass on both charts (and on both lists' Longest stay).
    expect(src, file).toMatch(/<StatCell label="Day of stay" icon=\{<Hourglass[ />]/);
    expect(src, file).toMatch(/<StatCell label="Bed" icon=\{<BedDouble[ />]/);
    // The facts under the figures sit on the cells' own inset, on one grid.
    expect(src, file).toContain(FACTS_ROW);
  }
  // Both inpatient lists tone a new admission the same way.
  for (const file of [INPATIENTS, WARD_PATIENTS]) {
    expect(read(file), file).toContain('tone={admittedToday > 0 ? "info" : "default"}');
  }
});

test("one list structure per kind of list: the queues share the OPD Queue's classes, the inpatient lists the ward list's", () => {
  // The OPD Queue's local file is a named re-export of the shared one (pixel-identical).
  expect(read(`${APP}/doctor/_components/queue-table-classes.ts`)).toContain(
    'export { CELL, LABELLED, ROW, TABLE_MODE, TH } from "@/components/queue-table-classes";'
  );
  for (const file of [NURSE_QUEUE, BOARD_UI]) {
    const src = read(file);
    expect(src, file).toContain('from "@/components/queue-table-classes";');
    // No local copy of the shared lists or of the row pill.
    expect(src, file).not.toMatch(/^const (CELL|LABELLED|TH|PILL|TABLE_MODE) =/m);
  }
  // Both inpatient lists: one ward-banded table from the shared ward list classes.
  for (const file of [WARD_PATIENTS, INPATIENTS]) {
    const src = read(file);
    expect(src, file).toContain('} from "@/components/ward-list-classes";');
    expect(src, file).toContain("className={WARD_ROW}");
    expect(src, file).toMatch(/<th\s+role="rowheader"\s+scope="rowgroup"/);
    expect(src, file).not.toMatch(/^const (ROW|CELL|LABELLED|TH) =/m);
    expect(src, file).not.toContain('from "@/components/ui/table"');
  }
});

test("an empty worklist is the compact empty state in its card", () => {
  for (const file of [BOARD_UI, NURSE_QUEUE, WARD_PATIENTS, INPATIENTS]) {
    expect(read(file), file).toMatch(/<EmptyState\s+variant="compact"\s+className="py-\[24px\]"/);
  }
});

test("section 12: no local figure copy is left on the wave's screens", () => {
  for (const file of [...SCREENS, BOARD_UI, `${APP}/doctor/_lib/clinical-ui.tsx`]) {
    const src = read(file);
    expect(src, file).not.toMatch(/\b(StatStrip|FigureDivider|FigureRule)\b/);
    expect(src, file).not.toMatch(/(export function|import \{[^}]*)\bFigure\b/);
  }
});

test("the screens draw no page breadcrumb of their own", () => {
  for (const file of SCREENS) expect(read(file), file).not.toMatch(/breadcrumb=\{/);
});

test("one way back where a page breadcrumb led back: BackLink, the first header action, to the old crumb's list", () => {
  const back = read("src/components/back-link.tsx");
  expect(back).toContain('buttonVariants({ variant: "secondary", size: "md" })');
  expect(back).toContain("<ArrowLeft size={14} strokeWidth={2} aria-hidden />");
  for (const [file, link] of [
    [ARRIVAL, '<BackLink href="/emergency" className="w-full sm:w-auto">'],
    [CONSULT, '<BackLink href="/doctor">Back to OPD Queue</BackLink>'],
    [CHART, '<BackLink href="/doctor/inpatients">Back to Inpatients</BackLink>'],
    [WARD_CHART, '<BackLink href="/nurse/inpatients">Back to Ward Patients</BackLink>'],
    [RECORD_VITALS, '<BackLink href="/nurse">Back to OPD Queue</BackLink>'],
  ] as const) {
    const src = read(file);
    expect(src, file).toContain(link);
    expect(src.split("<BackLink").length - 1, `${file}: one way back`).toBe(1);
    // The arrow lives in BackLink only: no hand-built back link beside it.
    expect(src, file).not.toContain("ArrowLeft");
  }
});

test("one main button per action (D21): the empty board's Register Arrival is the secondary one", () => {
  const board = read(BOARD);
  // The page header holds the one primary Register Arrival: built once, placed once.
  expect(board).toMatch(
    /const registerAction = canRegister \? \(\s*<Link href="\/emergency\/new" className=\{cn\(buttonVariants\(\{ size: "md" \}\), "w-full sm:w-auto"\)\}>/
  );
  expect(board.match(/\bregisterAction\b/g) ?? [], "built once, placed once: the page header").toHaveLength(2);
  expect(board).toContain("actions={registerAction}");
  // The empty state repeats it as the secondary button, same words and target.
  expect(board).toMatch(
    /action: canRegister \? \(\s*<Link\s+href="\/emergency\/new"\s+className=\{cn\(buttonVariants\(\{ variant: "secondary", size: "md" \}\), "w-full sm:w-auto"\)\}\s*>\s*<Siren size=\{15\} strokeWidth=\{2\} aria-hidden \/>\s*Register Arrival\s*<\/Link>/
  );
});

/** Each `<PageHeader … />` element of a source file, from its tag to its own closing line. */
function pageHeaders(src: string): string[] {
  const blocks: string[] = [];
  for (let at = src.indexOf("<PageHeader"); at !== -1; at = src.indexOf("<PageHeader", at + 1)) {
    const indent = src.slice(src.lastIndexOf("\n", at) + 1, at);
    const oneLine = src.indexOf("/>", at);
    const end = src.indexOf(`\n${indent}/>`, at);
    // A header on one line closes on that line; otherwise on its own line at the tag's indent.
    const close = src.slice(at, oneLine).includes("\n") ? end : oneLine;
    expect(close, "PageHeader closes").toBeGreaterThan(at);
    blocks.push(src.slice(at, close));
  }
  return blocks;
}

test("one header button size (D21): the wave's page header actions are md, 36px or 40px on touch", () => {
  for (const file of SCREENS) {
    const src = read(file);
    const headers = pageHeaders(src);
    expect(headers.length, `${file}: a page header`).toBeGreaterThan(0);
    for (const header of headers) {
      expect(header, file).not.toMatch(/size: "(sm|lg)"/);
    }
  }
  // The actions built beside the header are md too.
  expect(read(CONSULT)).toMatch(/const printLink = \(\s*<Link href=\{printHref\} className=\{buttonVariants\(\{ variant: "secondary", size: "md" \}\)\}>/);
});

test("the ways back read as buttons do, in Title Case (D-50, D8): Casualty Arrival's is \"Back to Board\"", () => {
  const arrival = read(ARRIVAL);
  expect(arrival).toMatch(/<BackLink href="\/emergency" className="w-full sm:w-auto">\s*Back to Board\s*<\/BackLink>/);
  // (The shared BackLink's header note still quotes the old words: it stays
  // byte-identical to the copies Waves 5 and 6 carry, so it changes once, for all.)
  for (const file of SCREENS) expect(read(file), file).not.toContain("Back to board");
});
