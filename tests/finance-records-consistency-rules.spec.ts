import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 6 (finance and records): one pattern per thing across the wave's ten
 * screens, checked without a browser (the source itself). Four tracks built
 * billing, the bill, insurance and medical records in parallel; the
 * integration made these one:
 *
 *  One figure card  The six worklists open on the programme's FigureCard
 *         (src/components/figure-card.tsx, Wave 5's), on its 22px step; no
 *         area keeps a card, grid table or last-cell span of its own.
 *  One way back  No page breadcrumb on any of the ten screens (the app
 *         header's is the one). The four detail screens say the way back the
 *         old breadcrumb gave with the shared BackLink, first in the heading;
 *         each pair of sibling lists links the other from the heading with a
 *         secondary button wearing the menu's icon for that place.
 *  One ledger band, one rail body  The printed bill's category band is 34px
 *         on the raised neutral ground on the bill and both insurance
 *         records; every rail list panel sits on the bill rail's body.
 *  Type tokens  No px font size or line height on the wave's screens.
 *  One primary per action  An empty state that repeats the heading's link
 *         offers the secondary one (D-50, UI-49).
 *  Title Case buttons  The empty states' buttons and Save Coding (Final)
 *         (D-50, the owner's D8).
 *  One row-action column  Named "Action" for a screen reader wherever a list
 *         row ends on its one action (Bill History's last column is its Print).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const APP = "src/app/(app)";
const BILLING = `${APP}/billing/page.tsx`;
const HISTORY = `${APP}/billing/history/page.tsx`;
const BILL = `${APP}/billing/[encounterId]/page.tsx`;
const PREAUTHS = `${APP}/insurance/page.tsx`;
const PREAUTH = `${APP}/insurance/[encounterId]/page.tsx`;
const CLAIMS = `${APP}/insurance/claims/page.tsx`;
const CLAIM = `${APP}/insurance/claims/[encounterId]/page.tsx`;
const CODING_LIST = `${APP}/mrd/page.tsx`;
const RECORDS = `${APP}/mrd/records/page.tsx`;
const CODING = `${APP}/mrd/[encounterId]/page.tsx`;

const LISTS = [BILLING, HISTORY, PREAUTHS, CLAIMS, CODING_LIST, RECORDS];
const SCREENS = [...LISTS, BILL, PREAUTH, CLAIM, CODING];
const AREAS = ["billing", "insurance", "mrd"].map((a) => `${APP}/${a}`);

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...sourcesUnder(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out.sort();
}

/** The `<PageHeader …/>` element of a screen: from its tag to the line that closes it. */
function pageHeader(src: string): string {
  const start = src.lastIndexOf("<PageHeader");
  expect(start, "the screen has a PageHeader").toBeGreaterThanOrEqual(0);
  const oneLine = src.slice(start).match(/^<PageHeader\b[^\n]*\/>/);
  if (oneLine) return oneLine[0];
  const closed = src.slice(start).match(/^<PageHeader\b[\s\S]*?\n[ \t]*\/>/);
  expect(closed, "the PageHeader closes on a line of its own").not.toBeNull();
  return closed![0];
}

/** The icons the menus give a place (src/lib/access.ts), one entry per menu that lists it. */
function menuIcons(href: string): string[] {
  const icons: string[] = [];
  for (const m of read("src/lib/access.ts").matchAll(/\{ href: "([^"]+)", label: "[^"]+", icon: "([A-Za-z0-9]+)" \}/g)) {
    if (m[1] === href) icons.push(m[2]);
  }
  return icons;
}

test("one figure card: the six lists open on the programme's FigureCard, and no area keeps a copy", () => {
  for (const file of LISTS) {
    const src = read(file);
    expect(src, `${file}: the shared card`).toContain('import { FigureCard, type FigureCardItem } from "@/components/figure-card";');
    expect(src, `${file}: on the 22px step`).toMatch(/<FigureCard label="[^"]+" figures=\{figures\} size="md" \/>/);
  }
  for (const gone of [`${APP}/billing/_lib/worklist-summary.tsx`, `${APP}/mrd/_lib/summary.tsx`]) {
    expect(fs.existsSync(path.join(REPO, gone)), `${gone} is gone`).toBe(false);
  }
  for (const file of AREAS.flatMap(sourcesUnder)) {
    const src = read(file);
    expect(src, `${file}: no last-cell span of its own`).not.toMatch(/\bLAST_SPAN\b/);
    expect(src, `${file}: no figure card of its own`).not.toMatch(/function (FigureCard|BillingSummary|MrdSummary|Figure)\b/);
    expect(src, `${file}: no StatStrip of local figures`).not.toMatch(/<StatStrip\b/);
  }
});

test("one way back: no page breadcrumb, the shared BackLink on the four detail screens", () => {
  for (const file of SCREENS) expect(read(file), `${file}: no page breadcrumb`).not.toMatch(/\bbreadcrumb=/);

  const backs: [string, string, string][] = [
    [BILL, "/billing", "Back to Billable Encounters"],
    [PREAUTH, "/insurance", "Back to Pre-Authorisation"],
    [CLAIM, "/insurance/claims", "Back to Claims"],
    [CODING, "/mrd", "Back to Coding Worklist"],
  ];
  for (const [file, href, words] of backs) {
    const src = read(file);
    expect(src, `${file}: the shared BackLink`).toContain('import { BackLink } from "@/components/back-link";');
    const header = pageHeader(src);
    expect(header, `${file}: ${words}, first in the heading's actions`).toMatch(
      new RegExp(
        `actions=\\{\\s*(?://[^\\n]*\\n\\s*)?(?:<>\\s*(?:\\{/\\*[\\s\\S]*?\\*/\\}\\s*)?)?(?:\\{canAccess\\(user\\.role, "${href}"\\) && )?<BackLink href="${href}">${words}</BackLink>`
      )
    );
    // No hand-made ghost link with an arrow left behind.
    expect(src, `${file}: no local way back`).not.toMatch(/<ArrowLeft\b/);
  }
});

test("each pair of sibling lists links the other from the heading, with the menu's icon for that place", () => {
  const pairs: [string, string, string][] = [
    [BILLING, "/billing/history", "Bill History"],
    [HISTORY, "/billing", "Billable Encounters"],
    [PREAUTHS, "/insurance/claims", "Claims"],
    [CLAIMS, "/insurance", "Pre-Authorisation"],
    [CODING_LIST, "/mrd/records", "Case Records"],
    [RECORDS, "/mrd", "Coding Worklist"],
  ];
  for (const [file, href, words] of pairs) {
    const header = pageHeader(read(file));
    const link = header.match(
      new RegExp(
        `<Link href="${href}" className=\\{buttonVariants\\(\\{ variant: "secondary" \\}\\)\\}>\\s*<([A-Za-z0-9]+) size=\\{14\\} strokeWidth=\\{2\\} aria-hidden />\\s*${words}\\s*</Link>`
      )
    );
    expect(link, `${file}: a secondary "${words}" link to ${href} in the heading`).not.toBeNull();
    const icons = menuIcons(href);
    expect(icons.length, `${href} is in a menu`).toBeGreaterThan(0);
    expect(new Set(icons).size, `${href} wears one icon in every menu`).toBe(1);
    expect(link![1], `${file}: the menu's icon for ${href}`).toBe(icons[0]);
  }
});

test("one ledger band and one rail body on the bill and the two insurance records", () => {
  const bill = read(BILL);
  // The band's 34px is the table's; on a phone the three ledgers stack their records (each below 550px of
  // card), the band a line of captioned figures.
  expect(bill).toContain('const BAND = "@min-[550px]:h-[34px]";');
  expect(bill).toMatch(
    /<TR\s+data-bill-section\s+role="row"\s+className=\{cn\(FOOT\.row, "border-t border-line-2 bg-surface-3 hover:bg-surface-3"\)\}\s*>/
  );
  expect(bill).toContain('const RAIL_BODY = "px-gutter py-[4px]";');
  for (const file of [PREAUTH, CLAIM]) {
    const src = read(file);
    expect(src, `${file}: the bill's band ground`).toContain('const GROUP_ROW = "border-t border-line-2 bg-surface-3 hover:bg-surface-3";');
    expect(src, `${file}: the bill's band height`).toMatch(
      /const GROUP_CELL = "@min-\[550px\]:h-\[34px\] text-micro font-semibold uppercase tracking-\[0\.06em\]/
    );
    expect(src, `${file}: the band stacks with the bill's`).toContain("className={cn(FOOT.row, GROUP_ROW)}");
    expect(src, `${file}: the line count as a caption, 8px from the name`).toContain(
      'const GROUP_NOTE = "ml-[8px] text-caption font-normal normal-case tracking-normal text-ink-3";'
    );
    expect(src, `${file}: no other band height`).not.toMatch(/h-\[32px\]/);
    expect(src, `${file}: the bill rail's body`).toContain('const RAIL_BODY = "px-gutter py-[4px]";');
  }
  // The coding screen's rail panels (Case Sheet, Episode) sit on the same body.
  const coding = read(CODING);
  for (const title of ["Case Sheet", "Episode"]) {
    expect(coding, `${CODING}: ${title}`).toContain(`<Panel title="${title}" bodyClassName="px-gutter py-[4px]">`);
  }
});

test("type tokens: no px font size or line height on the wave's screens", () => {
  for (const file of AREAS.flatMap(sourcesUnder)) {
    const src = read(file);
    expect(src, `${file}: no px font size`).not.toMatch(/\btext-\[\d+(?:\.\d+)?px\]/);
    expect(src, `${file}: no px line height`).not.toMatch(/\bleading-\[\d+(?:\.\d+)?px\]/);
  }
});

test("one primary per action: an empty state that repeats the heading's link offers the secondary one", () => {
  const repeats: [string, string, string][] = [
    [BILLING, "/billing/history", "View Bill History"],
    [HISTORY, "/billing", "Go to Billable Encounters"],
    [PREAUTHS, "/insurance/claims", "Go to Claims"],
    [CLAIMS, "/insurance", "Go to Pre-Authorisation"],
    [CODING_LIST, "/mrd/records", "View Case Records"],
    [RECORDS, "/mrd", "Go to Coding Worklist"],
  ];
  for (const [file, href, words] of repeats) {
    const src = read(file);
    expect(pageHeader(src), `${file}: the heading links ${href}`).toContain(`<Link href="${href}"`);
    expect(src, `${file}: "${words}" is the secondary one`).toMatch(
      new RegExp(`<Link href="${href}" className=\\{buttonVariants\\(\\{ variant: "secondary" \\}\\)\\}>\\s*${words}\\s*</Link>`)
    );
  }
});

test("D-50 / D8: the wave's empty-state buttons and the coding save read in Title Case", () => {
  // The owner's D8 (23 Oct, "all recommended"): buttons are in Title Case,
  // links inside cards and sentences stay in sentence case.
  const buttons: [string, string, string][] = [
    [BILLING, "/billing/history", "View Bill History"],
    [HISTORY, "/billing", "Go to Billable Encounters"],
    [PREAUTHS, "/insurance/claims", "Go to Claims"],
    [CLAIMS, "/insurance", "Go to Pre-Authorisation"],
    // The billing login's way out of an empty Claims list (not a repeat; secondary all the same, as every
    // empty-state action is: the owner's one rule, 30 Oct).
    [CLAIMS, "/billing", "Go to Billable Encounters"],
    [RECORDS, "/mrd/records", "Show All Chapters"],
  ];
  for (const [file, href, words] of buttons) {
    expect(read(file), `${file}: "${words}"`).toMatch(
      new RegExp(`<Link href="${href}" className=\\{buttonVariants\\(\\{ variant: "(?:primary|secondary)" \\}\\)\\}>\\s*${words}\\s*</Link>`)
    );
  }
  expect(read(CODING), `${CODING}: the save says it is final, in Title Case`).toContain(
    "<SubmitButton>Save Coding (Final)</SubmitButton>"
  );
  const sentenceCase = [
    "View bill history",
    "Go to billable encounters",
    "Go to claims",
    "Go to pre-authorisation",
    "Show all chapters",
    "Save coding (final)",
  ];
  for (const file of SCREENS) {
    const src = read(file);
    for (const words of sentenceCase) expect(src, `${file}: no "${words}" left`).not.toContain(words);
  }
});

test("one row-action column: named Action for a screen reader on the five lists with a row action", () => {
  // A list that stacks its records on a narrow card names its header cells' role (the shared stacked-table helper).
  for (const file of LISTS.filter((f) => f !== HISTORY)) {
    expect(read(file), `${file}: the row action's column`).toMatch(/<TH (role="columnheader" )?className="w-\[1%\]" srLabel="Action" \/>/);
  }
  // Bill History's last column is the bill's print, and says so.
  expect(read(HISTORY)).toMatch(/<TH (role="columnheader" )?className="w-\[1%\]" srLabel="Print" \/>/);
  for (const file of LISTS) expect(read(file), `${file}: one name for it`).not.toContain('srLabel="Actions"');
});
