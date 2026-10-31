import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Batch 8, the parked waves 5-7 items (owner: "go with your recommendations for all", 30 Oct):
 *
 *  - Merged headings. An "A / B" column heading that may wrap keeps its "/" with a neighbouring word, so a
 *    narrow column never shows the slash alone on a line ("ORDERED" / "/" / "WAITING"). The words are unchanged.
 *  - Reports. "N of M in use" is never larger than its total: M is the categories the Services master offers
 *    plus any other category a line in the period carries, not a fixed 7. A long name (a test, a payer, a
 *    diagnosis, a backlog line, a trend caption) wraps instead of ending in an ellipsis.
 *  - Critical Results. The patient cell shows "UHID · age / sex", as every other lab list's does.
 *  - Empty states. One rule: an empty state's action is the secondary button, Claims' billing way out included.
 *
 * The source rules run without a browser; the one page view is READ ONLY (a sign-in and a page view).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const APP = "src/app/(app)";

/** Every screen whose list carries an "A / B" heading that may wrap (whitespace-normal). */
const MERGED_HEADINGS: [string, string[]][] = [
  [`${APP}/lab/page.tsx`, ["Ordered / Waiting"]],
  [`${APP}/lab/reports/page.tsx`, ["Investigation / Sample No."]],
  [`${APP}/lab/results/page.tsx`, ["Investigation / Sample No.", "Analytes / Entered"]],
  [`${APP}/radiology/page.tsx`, ["Ordered / Waiting"]],
  [`${APP}/insurance/page.tsx`, ["Patient / Payer", "Diagnosis / Request No. / Status", "Approved / Estimated", "Bill So Far / Against Approval"]],
  [`${APP}/insurance/claims/page.tsx`, ["Patient / Payer", "Bill / Status", "Claimed / Bill Gross", "Settled / Disallowed / Outstanding"]],
  [`${APP}/pharmacy/indents/page.tsx`, ["Ward / Raised"]],
  [`${APP}/pharmacy/page.tsx`, ["Consultant / Prescribed"]],
  [`${APP}/mrd/page.tsx`, ["Closed / Stay"]],
  [`${APP}/masters/specialties/page.tsx`, ["Type / Required"]],
  [`${APP}/audit/page.tsx`, ["What Changed / Reason", "Details / Source"]],
];

/** The heading's text as a screen reader reads it: the JSX with its tags taken out. */
const textOf = (jsx: string) => jsx.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

test("merged headings: the words are unchanged and every '/' is held to a word, never alone on a line", () => {
  for (const [file, headings] of MERGED_HEADINGS) {
    const src = read(file);
    const ths = [...src.matchAll(/<TH\b[^>]*>([\s\S]*?)<\/TH>/g)].map((m) => m[1]);
    for (const heading of headings) {
      const th = ths.find((t) => textOf(t) === heading);
      expect(th, `${file}: "${heading}" is still a column heading, word for word`).toBeDefined();
      // Outside a no-wrap span, no slash is left free to start or end a line on its own.
      const free = th!.replace(/<span className="whitespace-nowrap">[^<]*<\/span>/g, "");
      expect(free, `${file}: "${heading}" keeps each "/" in a no-wrap span with a word`).not.toContain("/");
      // One convention: the slash trails the part before it ("Claimed /" then "Bill Gross"), never starts a line.
      // The one exception is "Investigation / Sample No.": "Investigation" is the column's longest unit, so a
      // trailing slash would widen it by about 8px and leave /lab/reports 10px spare at 1024 with the rail open.
      if (heading !== "Investigation / Sample No.") {
        expect(th!, `${file}: "${heading}" never starts a line with "/"`).not.toMatch(/<span className="whitespace-nowrap">\//);
      }
    }
  }
});

test("Reports: the category count is never larger than its total, and names wrap instead of an ellipsis", () => {
  const revenue = read(`${APP}/reports/_panels/revenue.tsx`);
  expect(revenue, "no fixed total").not.toMatch(/of 7 in use/);
  expect(revenue).toContain("${revenue.categories.length} of ${categoryTotal(revenue.categories)} in use");
  // The total is the master's categories joined with the ones in use, so the count can never pass it.
  expect(revenue).toMatch(/new Set<string>\(\[\.\.\.BILL_CATEGORIES, \.\.\.categories\.map\(\(c\) => c\.label\)\]\)\.size/);
  for (const file of ["_lib/report-ui.tsx", "_panels/revenue.tsx", "_panels/diagnostics.tsx", "_panels/clinical-mix.tsx"]) {
    expect(read(`${APP}/reports/${file}`), `${file}: no ellipsis on a name`).not.toMatch(/\btruncate\b/);
  }
  // A name's full text stays in its title where it had one.
  expect(read(`${APP}/reports/_panels/diagnostics.tsx`)).toContain("<TD title={r.label}>");
  expect(revenue).toContain('<td role="cell" title={r.label}');
});

test("Critical Results: the patient cell carries age and sex, read with the order", () => {
  const queries = read(`${APP}/lab/_lib/queries.ts`);
  const fn = queries.slice(queries.indexOf("export async function criticalOrders"));
  expect(fn).toMatch(/age: patient\.age,\s*sex: patient\.sex,/);
  const results = read(`${APP}/lab/results/page.tsx`);
  const critical = results.slice(results.indexOf("async function CriticalResults"));
  expect(critical).toMatch(/<PatientCell\s+name=\{o\.patientName\}[\s\S]*?age=\{o\.age\}\s+sex=\{o\.sex\}[\s\S]*?\/>/);
});

test("empty states: every action in the finance, records and diagnostics areas is the secondary button", () => {
  const areas = ["lab", "radiology", "billing", "insurance", "pharmacy", "mrd", "masters", "reports"];
  const files = areas.flatMap((a) => walk(`${APP}/${a}`));
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(/<EmptyState\b/g)) {
      // The empty state's own props: up to the branch that follows it (the list) or the panel's end.
      const rest = src.slice(m.index!, m.index! + 1500);
      const end = rest.search(/\) : \(|<\/Panel>|<Table\b|<form\b/);
      const props = end === -1 ? rest : rest.slice(0, end);
      expect(props, `${file}: an empty state's action is secondary`).not.toMatch(
        /variant: "primary"|buttonVariants\(\)|buttonVariants\(\{ size/
      );
    }
  }
  expect(read(`${APP}/insurance/claims/page.tsx`)).toMatch(
    /<Link href="\/billing" className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>\s*Go to Billable Encounters\s*<\/Link>/
  );
});

test("wrap-anywhere on rail values is opt-in: only the four Policy no. rows break inside a word", () => {
  const rail = read("src/components/ui/rail-list.tsx");
  // The default rail value wraps between words only, as released before waves 5 to 7.
  expect(rail).toContain('wrap === "label" ? "shrink-0" : "min-w-0",');
  expect(rail).toContain('breakAnywhere && "wrap-anywhere",');
  for (const file of [
    `${APP}/billing/[encounterId]/page.tsx`,
    `${APP}/insurance/claims/[encounterId]/page.tsx`,
    `${APP}/insurance/[encounterId]/page.tsx`,
    `${APP}/pharmacy/[encounterId]/page.tsx`,
  ]) {
    expect(read(file), `${file}: the Policy no. row may break inside the number`).toContain(
      '<RailRow label="Policy no." breakAnywhere value='
    );
  }
});

function walk(dir: string): string[] {
  return fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? walk(p) : /\.tsx$/.test(e.name) ? [p] : [];
  });
}

test("Critical Results shows each patient's age and sex beside the UHID", async ({ page }) => {
  await signInAs(page, "lab");
  await page.goto("/lab/results?flag=critical");
  await pageShown(page);
  const cells = page.getByRole("table", { name: "Orders with critical values" }).locator("[data-patient-cell]");
  // Standard demo data may hold no critical value in the last 48 hours; the list then shows its empty state.
  test.skip((await cells.count()) === 0, "no critical value in the window on this data");
  for (const cell of await cells.all()) {
    await expect(cell).toContainText(/(\b\d{1,3}|<1 y) \/ [MFO]\b/);
  }
});
