import { expect, test, type Page } from "@playwright/test";
import { FEVER, LOW_SPO2, spo2Flag, tempFlag } from "../src/app/(app)/doctor/_lib/vitals-flags";
import { LAB_STAGE_WORDING } from "../src/lib/investigation-stage";
import { signInAs } from "./support/journey";
import { control, pageShown, panel } from "./support/ui";

/**
 * Wave 3 (track T3) in the browser: the doctor's My Inpatients, the inpatient
 * chart and the consultation. Read-only: it opens the seeded stays and visits,
 * types into a discharge form without sending it (the draft lives only in the
 * tab), and writes nothing to the database. The source rules are
 * tests/clinical-screens-rules.spec.ts.
 *
 *  D-43   (part) The chart opens with Complete Discharge behind "Start
 *         discharge" (offered once the summary is signed, step 3); one click
 *         opens it. Save Round Note is one click, as before. The summary's
 *         draft (its own page since step 3) starts empty and a draft typed in
 *         the tab is put back.
 *  D-55   No "Advance paid" on the chart.
 *         The page breadcrumb is gone: one navigation named Breadcrumb (the
 *         header's) on My Inpatients, the chart and the consultation.
 *  D-45   On the chart's vitals history, a temperature at or above 100.4 °F
 *         says "Fever" and a saturation below 94 % says "Low SpO₂", in words;
 *         nothing else is flagged (checked on every history row the first
 *         stay has).
 *  UI-22  Every laboratory test on the chart's order pad shows its stage;
 *         tests with a released critical value ("Critical: …") come first.
 *  UI-B2-PREFILL  The round note's and the discharge summary's placeholders
 *         are italic prompts with no example value.
 */

/** Open the first stay on My Inpatients, as the doctor. Returns the chart's path. */
async function firstChart(page: Page): Promise<string> {
  await signInAs(page, "doctor");
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const open = page.getByRole("link", { name: "Open Chart" }).first();
  await expect(open, "an admitted patient in the demo data").toBeVisible();
  await open.click();
  await page.waitForURL(/\/doctor\/inpatients\/\d+$/);
  await pageShown(page);
  return new URL(page.url()).pathname;
}

/** The seeded stay whose discharge summary is signed (src/lib/seed/discharge-summaries.ts). */
const SIGNED_SUMMARY_PATIENT = "Shanthi Kumari Adepu";

/** As the doctor, the chart of the stay on My Inpatients whose row names `patient`. */
async function chartOf(page: Page, patient: string): Promise<string> {
  await signInAs(page, "doctor");
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const row = page.locator("tr, li, article").filter({ hasText: patient }).filter({
    has: page.getByRole("link", { name: "Open Chart" }),
  });
  await expect(row.first(), `${patient} is admitted in the demo data`).toBeVisible();
  await row.first().getByRole("link", { name: "Open Chart" }).click();
  await page.waitForURL(/\/doctor\/inpatients\/\d+$/);
  await pageShown(page);
  return new URL(page.url()).pathname;
}

/** As the doctor, a stay on My Inpatients with no discharge summary yet: its chart offers "Write Discharge Summary". */
async function chartWithoutSummary(page: Page): Promise<string> {
  await signInAs(page, "doctor");
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const hrefs = await page
    .getByRole("link", { name: "Open Chart" })
    .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
  for (const href of hrefs) {
    await page.goto(href);
    await pageShown(page);
    if ((await panel(page, /^Discharge Summary$/).getByRole("link", { name: "Write Discharge Summary" }).count()) > 0) {
      return href;
    }
  }
  throw new Error("no admitted stay without a discharge summary in the demo data");
}

test("D-43: Complete Discharge is behind Start discharge once the summary is signed; Save Round Note is one click", async ({
  page,
}) => {
  await chartOf(page, SIGNED_SUMMARY_PATIENT);
  const disclosure = page.locator("details[data-start-discharge]");
  const complete = page.getByRole("button", { name: /Complete Discharge/ });

  await expect(disclosure).toHaveCount(1);
  await expect(disclosure, "closed on arrival").not.toHaveAttribute("open", "");
  await expect(complete, "the final button is not on screen until asked for").toBeHidden();
  await expect(page.getByRole("button", { name: "Save Round Note" }), "the round note stays one click").toBeVisible();

  await disclosure.locator("summary", { hasText: "Start discharge" }).click();
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(complete).toBeVisible();
});

test("Step 3: without a signed summary the chart offers no discharge; the summary draft starts empty and is kept in the tab", async ({
  page,
}) => {
  await chartWithoutSummary(page);
  await expect(page.locator("details[data-start-discharge]"), "discharge needs a signed summary").toHaveCount(0);
  await expect(page.getByRole("button", { name: /Complete Discharge/ })).toHaveCount(0);

  await panel(page, /^Discharge Summary$/).getByRole("link", { name: "Write Discharge Summary" }).click();
  await page.waitForURL(/\/summaries\/\d+$/);
  await pageShown(page);
  const draft = panel(page, /^Start the Discharge Summary$/);
  // Nothing chosen or typed for the doctor, as before.
  await expect(control(draft, /^Discharge Type/)).toHaveValue("");
  const diagnosis = control(draft, /^Final Diagnosis/);
  await expect(diagnosis).toHaveValue("");

  // Typed, never saved: the draft is the tab's own and is put back on reload.
  const text = "Draft only, not sent (clinical-screens spec).";
  await diagnosis.fill(text);
  // The draft keeper listens once the page is interactive; text typed before
  // that is kept on the next input, so one is sent until the draft holds it.
  await expect
    .poll(async () => {
      await diagnosis.dispatchEvent("input");
      return page.evaluate((t) => {
        for (let i = 0; i < sessionStorage.length; i++) {
          const key = sessionStorage.key(i) ?? "";
          if (key.startsWith("rfhms-note-draft:summary-") && (sessionStorage.getItem(key) ?? "").includes(t)) return true;
        }
        return false;
      }, text);
    })
    .toBe(true);
  await page.reload();
  await pageShown(page);
  await expect(control(panel(page, /^Start the Discharge Summary$/), /^Final Diagnosis/)).toHaveValue(text);
});

test("D-45: the chart's vitals history says Fever and Low SpO₂ in words, exactly where the rule flags them", async ({
  page,
}) => {
  await firstChart(page);
  const rows = panel(page, /^Vitals$/).locator("tbody tr");
  for (const row of await rows.all()) {
    const cells = row.locator("td");
    // Recorded, BP, Pulse, Temp, SpO₂.
    const temp = (await cells.nth(3).innerText()).trim();
    const spo2 = (await cells.nth(4).innerText()).trim();
    const tempReading = temp.replace(new RegExp(`\\s*${FEVER}$`), "");
    const spo2Reading = spo2.replace(new RegExp(`\\s*${LOW_SPO2}$`), "");
    expect(temp.endsWith(FEVER), `temperature ${JSON.stringify(temp)}`).toBe(tempFlag(tempReading) === FEVER);
    expect(spo2.endsWith(LOW_SPO2), `saturation ${JSON.stringify(spo2)}`).toBe(spo2Flag(spo2Reading) === LOW_SPO2);
  }
});

test("UI-22: every laboratory test on the chart's order pad says where it stands; critical ones lead, in words", async ({
  page,
}) => {
  await firstChart(page);
  const lines = panel(page, /^Investigations$/).locator("ul").first().locator(":scope > li");
  // Hospital feedback round 1 (1.2d): the precise stage ("Sample not collected yet", ...), not the lab's badge label.
  const stages = Object.values(LAB_STAGE_WORDING);
  let seenOther = false;
  for (const line of await lines.all()) {
    const text = await line.innerText();
    const critical = /Critical: /.test(text);
    // A test holding a released critical value is never listed after one that does not.
    if (!critical) seenOther = true;
    else expect(seenOther, `critical line after a non-critical one: ${JSON.stringify(text)}`).toBe(false);
    if (!text.includes("Laboratory")) continue;
    // The stage follows "Laboratory" directly ("Ordered <time>" comes later on the line).
    const after = text.slice(text.indexOf("Laboratory") + "Laboratory".length).trimStart();
    expect(
      stages.some((s) => after.startsWith(s)),
      `a lab line shows its stage: ${JSON.stringify(text)}`
    ).toBe(true);
  }
});

test("UI-B2-PREFILL: the round note and the discharge summary show prompts, in italic, never an example value", async ({
  page,
}) => {
  const chart = await chartWithoutSummary(page);
  const round = panel(page, /^Ward Round Note$/).locator("form");
  // The discharge summary is drafted on its own page since step 3.
  const summary = await page.context().newPage();
  await summary.goto(chart.replace(/^\/doctor\/inpatients\//, "/summaries/"));
  await pageShown(summary);
  const discharge = panel(summary, /^Start the Discharge Summary$/).locator("form");
  for (const form of [round, discharge]) {
    const fields = form.locator('input[name^="f_"][placeholder], textarea[name^="f_"][placeholder]');
    expect(await fields.count(), "the note asks with prompts").toBeGreaterThan(0);
    for (const field of await fields.all()) {
      const prompt = (await field.getAttribute("placeholder")) ?? "";
      expect(prompt, "a prompt, not an example").not.toMatch(/\d|\be\.\s?g\./i);
      await expect(field).toHaveClass(/(^|\s)placeholder:italic(\s|$)/);
      await expect(field).toHaveValue("");
    }
  }
});

test("D-55 and the page breadcrumb: no Advance paid on the chart; one breadcrumb navigation per screen", async ({ page }) => {
  const chart = await firstChart(page);
  await expect(page.locator("#main-content")).not.toContainText("Advance paid");
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  await expect(page.locator("#main-content").getByRole("link", { name: "My Inpatients" })).toHaveCount(0);
  // The way back the old breadcrumb gave is the header action (Wave 3 integration).
  await expect(page.locator("#main-content").getByRole("link", { name: "Back to Inpatients" })).toHaveAttribute(
    "href",
    "/doctor/inpatients"
  );

  await page.goto("/doctor/inpatients");
  await pageShown(page);
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);

  // The consultation: any visit on today's queue (none on a quiet day).
  await page.goto("/doctor");
  await pageShown(page);
  const visit = page.locator('#main-content a[href^="/doctor/consult/"]').first();
  if ((await visit.count()) > 0) {
    await page.goto((await visit.getAttribute("href"))!);
    await pageShown(page);
    await expect(page.getByRole("heading", { level: 1, name: "Consultation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    await expect(page.locator("#main-content").getByRole("link", { name: "Back to OPD Queue" })).toHaveAttribute(
      "href",
      "/doctor"
    );
  }
  expect(chart).toMatch(/^\/doctor\/inpatients\/\d+$/);
});
