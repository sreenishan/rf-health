import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, panel } from "./support/ui";
import { RUN, bookWalkIn, openConsultation, orderInvestigation, registerPatient, signInAs, type Registered } from "./support/journey";
import { reportForm, signReport } from "./support/radiology-sign";

/**
 * Wave 5 (diagnostics), track 3: the Radiology Worklist (/radiology), a
 * study's screen (/radiology/report/[orderId]) and Reported Studies
 * (/radiology/reports) on the shared design system, with the items the plan
 * approved for them.
 *
 *  Presentation  The figures are the shared figure card (StatCell and
 *                FigureValue, no local Figure); the rail rows are the shared
 *                RailList (no radiology RailRow copy); each row names the
 *                patient in one identity cell (PatientCell, UI-06); no page
 *                breadcrumb (the header's is the one Breadcrumb navigation).
 *  D-44          No waiting threshold is agreed for radiology: the counts
 *                stay neutral (no warn tone on any figure), and so does the
 *                Awaiting Report panel (decision D24 line 7).
 *  UI-24         The Addendum badge on Reported Studies takes the warn tone
 *                of the lab's Amended badge (decision D24 line 9).
 *  UI-16         The clinical question shows on up to two lines with the
 *                whole of it in its tooltip on the worklist, and the
 *                impression the same way on Reported Studies; on a study's
 *                screen the clinical history is a strip in the main column,
 *                above Technique and above Sign & Report at 1024 and 390.
 *  UI-30         On a signed study the Add Addendum form waits behind a
 *                closed disclosure (also driven in result-corrections.spec.ts).
 *
 * D-43 (Sign & Report asks once) is in tests/radiology-sign-confirm.spec.ts.
 *
 * The rules over the source run without a browser; the rest are page views.
 * WRITES DATA (one patient, one OPD visit, one imaging study performed and
 * reported): run it against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const WORKLIST = "src/app/(app)/radiology/page.tsx";
const REPORT_PAGE = "src/app/(app)/radiology/report/[orderId]/page.tsx";
const REPORTS = "src/app/(app)/radiology/reports/page.tsx";
const RADIOLOGY_UI = "src/app/(app)/radiology/_lib/ui.tsx";

const DEPARTMENT = "General Medicine";
/** Long enough to need two lines in the worklist's Clinical History column, with the pregnancy cue last. */
const HISTORY = `Pain in the right iliac fossa for two days with low-grade fever and vomiting; rule out appendicitis. Patient is 28 weeks pregnant (${RUN})`;
const FINDINGS = `Appendix not visualised. Gravid uterus with a single live intrauterine fetus (${RUN}).`;
const IMPRESSION = `No sonographic evidence of acute appendicitis; clinical correlation advised for the right iliac fossa pain (${RUN}).`;

let patient: Registered | undefined;
/** The study as ordered (an ultrasound where the service master has one). */
let studyName = "";
let orderId = "";

/** Links to the worklist in the page's own content that come before its h1: a page breadcrumb. */
async function worklistLinksBeforeTitle(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector("#main-content");
    const h1 = main?.querySelector("h1");
    if (!main || !h1) return -1;
    return [...main.querySelectorAll('a[href="/radiology"]')].filter(
      (a) => (a.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ).length;
  });
}

/** The micro-labels of a summary card, in order. */
async function figureLabels(page: Page, name: string): Promise<string[]> {
  const card = page.getByRole("region", { name });
  return (await card.locator(".microlabel").allTextContents()).map((t) => t.trim());
}

/** The top edge of an element on screen. */
async function topOf(l: Locator): Promise<number> {
  const box = await l.boundingBox();
  expect(box, "the element is laid out").not.toBeNull();
  return box!.y;
}

/* ── The rules over the source ───────────────────────────────────────────── */

test.describe("the source", () => {
  test("no local copies left: Figure, RailRow and RailList come from the shared set", () => {
    for (const file of [WORKLIST, REPORT_PAGE, REPORTS, RADIOLOGY_UI]) {
      const src = read(file);
      expect(src, `${file}: no local Figure`).not.toMatch(/function Figure\b/);
      expect(src, `${file}: no local RailRow`).not.toMatch(/function RailRow\b/);
      expect(src, `${file}: no local RailList`).not.toMatch(/function RailList\b/);
      expect(src, `${file}: no StatStrip of local figures`).not.toContain("<StatStrip");
    }
    expect(read(REPORT_PAGE)).toContain('import { RailList, RailRow } from "@/components/ui/rail-list"');
    for (const file of [WORKLIST, REPORTS]) {
      expect(read(file)).toMatch(/import \{ FigureCard\b[^}]*\} from "@\/components\/figure-card"/);
      expect(read(file)).toContain('import { PatientCell } from "@/components/patient-cell"');
    }
  });

  test("no page breadcrumb on the study's screen; D-44: no figure takes a warn tone", () => {
    expect(read(REPORT_PAGE), "PageHeader without its breadcrumb").not.toMatch(/breadcrumb=/);
    // The way back where the page breadcrumb was: the wave's one BackLink, first in the header's actions.
    expect(read(REPORT_PAGE)).toContain('<BackLink href="/radiology">Back to Radiology Worklist</BackLink>');
    for (const file of [WORKLIST, REPORTS]) {
      const src = read(file);
      expect(src, `${file}: the counts stay neutral`).not.toMatch(/<FigureValue[^>]*tone=/);
      expect(src, `${file}: no figure takes a tone`).not.toMatch(/\btone: "/);
    }
  });

  test("D24 line 7 (D-44): the Awaiting Report panel stays neutral while studies wait, as its counts do", () => {
    const src = read(WORKLIST);
    const awaiting = src.slice(src.indexOf('title="Awaiting Report"'), src.indexOf('title="To Perform"'));
    expect(awaiting, "the Awaiting Report panel up to To Perform").not.toBe("");
    expect(awaiting, "no amber border, header band or row hover").not.toMatch(/warn/);
    // The panel's own props: no tone class on it either.
    expect(src).toMatch(/<Panel\s+title="Awaiting Report"\s+note=/);
  });

  test("D24 line 9 (UI-24): the Addendum badge takes the warn tone, as the lab's Amended does", () => {
    const src = read(REPORTS);
    expect(src).toContain('<Badge tone="warn">{added === 1 ? "Addendum" : `${added} addenda`}</Badge>');
    expect(read("src/components/result-corrections.tsx")).toMatch(/<Badge tone="warn"[^>]*>\s*Amended\s*<\/Badge>/);
  });

  test("UI-16: on the study's screen the clinical history comes before Technique in the report form", () => {
    const src = read(REPORT_PAGE);
    const form = src.slice(src.indexOf("<form action={saveRadiologyReport}"));
    const strip = form.indexOf("<ClinicalHistoryStrip");
    expect(strip, "the strip is inside the report form").toBeGreaterThan(-1);
    expect(strip, "above Technique").toBeLessThan(form.indexOf('id="technique"'));
    // The rail no longer repeats it in a panel of its own.
    expect(src).not.toContain('title="Clinical History"');
  });
});

/* ── On screen ───────────────────────────────────────────────────────────── */

test("setup: an ultrasound ordered with a long clinical question", async ({ page }) => {
  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Revathi Krishnan ${RUN}`,
    age: "29",
    sex: "Female",
    phone: `97${RUN}`,
    address: "No. 3, Lake View Road, Velachery, Chennai 600042",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);
  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, DEPARTMENT);
  studyName = await orderInvestigation(page, "imaging", /^Ultrasound/, HISTORY);
});

test("the worklist: the shared figure card, one identity cell, the whole clinical question in reach", async ({ page }) => {
  test.skip(!patient, "no patient from the setup");
  await signInAs(page, "radiology");
  await pageShown(page);

  expect(await figureLabels(page, "Worklist summary")).toEqual(["To Perform", "Awaiting Report", "Reported Today"]);
  // D-44: neutral counts.
  await expect(page.getByRole("region", { name: "Worklist summary" }).locator(".text-warn")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);

  const row = panel(page, /^To Perform/).getByRole("row").filter({ hasText: patient!.uhid });
  await expect(row).toHaveCount(1);
  // UI-06: the name, the UHID and the age/sex in one cell; the study cell carries the modality.
  const identity = row.locator("[data-patient-cell]");
  await expect(identity).toContainText(patient!.name);
  await expect(identity).toContainText(patient!.uhid);
  await expect(row.getByRole("cell").nth(1)).toContainText(studyName);
  // UI-16: two lines at most, and the whole question in the tooltip.
  const question = row.locator("[data-clamped-text]");
  await expect(question).toHaveAttribute("title", HISTORY);
  await expect(question).toHaveText(HISTORY);
  expect(await question.evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe("2");

  orderId = (await row.locator('input[name="orderId"]').getAttribute("value")) ?? "";
  expect(orderId).not.toBe("");
  await row.getByRole("button", { name: "Mark Performed" }).click();
  await expect(page.getByText("Study marked as performed.").first()).toBeVisible();
  const waiting = panel(page, /Awaiting Report/).getByRole("row").filter({ hasText: patient!.uhid });
  await expect(waiting.locator("[data-clamped-text]")).toHaveAttribute("title", HISTORY);
  await expect(waiting.locator(`a[href="/radiology/report/${orderId}"]`)).toHaveText(patient!.name);
});

for (const [width, height] of [
  [1024, 768],
  [390, 844],
] as const) {
  test(`UI-16 at ${width}px: the clinical history is above Technique and Sign & Report, in the main column`, async ({ page }) => {
    test.skip(!orderId, "no study from the setup");
    await page.setViewportSize({ width, height });
    await signInAs(page, "radiology");
    await page.goto(`/radiology/report/${orderId}`);
    await pageShown(page);

    // No page breadcrumb: the header's is the one breadcrumb navigation.
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    expect(await worklistLinksBeforeTitle(page)).toBe(0);
    await expect(page.getByRole("link", { name: "Back to Radiology Worklist", exact: true })).toHaveAttribute("href", "/radiology");

    const form = reportForm(page);
    const strip = form.locator("[data-clinical-history]");
    await expect(strip).toHaveCount(1);
    await expect(strip).toContainText(HISTORY);
    const stripTop = await topOf(strip);
    expect(stripTop, "above Technique").toBeLessThan(await topOf(form.locator("#technique")));
    expect(stripTop, "above Sign & Report").toBeLessThan(
      await topOf(form.getByRole("button", { name: "Sign & Report", exact: true }))
    );
    // Not repeated in the rail.
    await expect(page.getByRole("heading", { name: "Clinical History" })).toHaveCount(0);
  });
}

test("a signed study: history first, the shared rail list, and the addendum behind its disclosure (UI-30)", async ({ page }) => {
  test.skip(!orderId, "no study from the setup");
  await signInAs(page, "radiology");
  await page.goto(`/radiology/report/${orderId}`);
  await pageShown(page);
  const form = reportForm(page);
  await form.locator("#findings").fill(FINDINGS);
  await form.locator("#impression").fill(IMPRESSION);
  const signer = form.locator('select[name="reportedBy"]');
  await signer.selectOption((await signer.locator("option:not([disabled])").first().getAttribute("value"))!);
  await signReport(page);
  await page.waitForURL(new RegExp(`/print/radiology-report/${orderId}$`));

  await page.goto(`/radiology/report/${orderId}`);
  await pageShown(page);
  const strip = page.locator("[data-clinical-history]");
  await expect(strip).toContainText(HISTORY);
  expect(await topOf(strip), "the question above the signed report").toBeLessThan(
    await topOf(panel(page, /^Report$/))
  );
  // The rail's study facts: the shared RailList (a dl of dt and dd).
  const study = panel(page, /^Study$/);
  await expect(study.locator("dl > div > dt").filter({ hasText: /^Modality$/ })).toHaveCount(1);
  await expect(study.locator("dt", { hasText: /^Modality$/ }).locator("xpath=following-sibling::dd[1]")).not.toHaveText("");
  await expect(study.locator("dt", { hasText: /^Study$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText(studyName);
  // UI-30: the rare action recedes.
  const disclosure = page.locator("[data-addendum-disclosure]");
  await expect(disclosure).toHaveCount(1);
  await expect(disclosure).not.toHaveAttribute("open", /.*/);
  await expect(page.locator('textarea[name="text"]')).toBeHidden();
  await disclosure.locator("summary").click();
  await expect(page.locator('textarea[name="text"]')).toBeVisible();
});

test("Reported Studies: the figure card, the impression in reach, the radiologist under the time", async ({ page }) => {
  test.skip(!orderId, "no study from the setup");
  await signInAs(page, "radiology");
  await page.goto("/radiology/reports");
  await pageShown(page);

  const labels = await figureLabels(page, "Reported studies summary");
  expect(labels.slice(0, 3)).toEqual(["Reported Today", "Reports on File", "By Modality"]);

  const row = page.getByRole("row").filter({ hasText: patient!.uhid });
  await expect(row).toHaveCount(1);
  await expect(row.locator("[data-patient-cell]")).toContainText(patient!.name);
  await expect(row.locator(`a[href="/radiology/report/${orderId}"]`)).toHaveText(patient!.name);
  const impression = row.locator("[data-clamped-text]");
  await expect(impression).toHaveAttribute("title", IMPRESSION);
  expect(await impression.evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe("2");
  // The print link is named for its row (the visible word first): "Report <study>, <name>, <UHID>".
  await expect(row.getByRole("link", { name: /^Report .+, .+, / })).toHaveAttribute("href", `/print/radiology-report/${orderId}`);
  await expect(row.getByRole("link", { name: /^Report .+, .+, / })).toHaveText("Report");
});
