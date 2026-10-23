import { expect, test, type Page } from "@playwright/test";
import { pageShown, panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  loginName,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";
import { secondLogin, type SecondLogin } from "./support/second-login";
import { releaseReport } from "./support/lab-release";
import { ENTERED_BY, PATHOLOGIST_CAPTION, RELEASED_BY_CAPTION } from "../src/lib/lab-attribution";

/**
 * A lab report is captioned by fact (owner decision D-03, option A, 19 Oct
 * 2026; DG-03, DG-P2, CD-3, UI-41 P13), in the browser:
 *
 *  1. The result screen names the login that entered the results ("Entered
 *     by"), before release (where the report is released) and after it.
 *  2. Entered by the lab login and released by another login (a second
 *     laboratory login; the administrator may not release, owner decision
 *     D-09): the print names the releaser under "Released by · Laboratory"
 *     and the first lab login under "Entered by", and never says "Reporting
 *     Pathologist".
 *  3. Entered and released by the same lab login: the same caption, and both
 *     lines name that login. Who may release is unchanged (D-03 C was not
 *     approved).
 *
 * The wording and the rules are in tests/lab-attribution-rules.spec.ts.
 *
 * WRITES DATA (one patient, one OPD visit, two lab orders collected, entered
 * and released, and a second lab login added in Masters and then disabled): run it against a disposable server, or reset the demo after.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const RBS = "Random Blood Sugar (RBS)";
const GROUPING = "Blood Grouping & Rh Typing";

let patient: Registered | undefined;
let labName = "";
let releaserName = "";
let rbsId = "";
let groupingId = "";

const enteredBy = (page: Page) => page.locator("[data-entered-by]");
const releasedBy = (page: Page) => page.locator("[data-released-by]");
/**
 * The result screen's release panel. Named "Release" since owner decision D-39
 * A ("Validated" becomes "Released" on screen; it was "Validation"). Exact, so
 * the "Amend Released Result" panel above it never matches.
 */
const releasePanel = (page: Page) => panel(page, /^Release$/);

async function openOrder(page: Page, id: string, title: string) {
  await page.goto(`/lab/results/${id}`);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

/** The printed report, as released: who released it, who entered it, and no pathologist caption. */
async function expectPrintNames(page: Page, releaser: string, enterer: string) {
  await pageShown(page);
  await expect(page.getByRole("heading", { name: /^Laboratory Report$/i })).toBeVisible();
  await expect(releasedBy(page)).toHaveCount(1);
  await expect(releasedBy(page)).toContainText(releaser);
  await expect(releasedBy(page)).toContainText(RELEASED_BY_CAPTION);
  await expect(enteredBy(page)).toHaveCount(1);
  await expect(enteredBy(page)).toContainText(`${ENTERED_BY} ${enterer}`);
  // As printed: innerText applies the caption's upper case, so compare without case.
  const text = (await page.locator("body").innerText()).toLowerCase();
  expect(text, "the print never captions the releaser as a pathologist").not.toContain(PATHOLOGIST_CAPTION.toLowerCase());
}

test("a visit with a blood sugar and a blood grouping, both entered by the lab", async ({ page }) => {
  labName = await loginName(page, "lab");

  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Saraswathi Ramalingam ${RUN}`,
    age: "46",
    sex: "Female",
    phone: `95${RUN}`,
    address: "No. 23, Thiruvalluvar Street, Tambaram, Chennai 600045",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));
  await orderInvestigation(page, "lab", new RegExp(`^${rx(GROUPING)}\\s*·`));

  await signInAs(page, "lab");
  for (const name of [RBS, GROUPING]) {
    const row = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: name });
    await expect(row, `${name} awaits collection`).toHaveCount(1);
    await row.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByText("Sample collected.").first()).toBeVisible();
    await expect(row).toHaveCount(0);
  }
  await page.goto("/lab/results");
  for (const name of [RBS, GROUPING]) {
    const row = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: name });
    const href = (await row.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "";
    const id = href.match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
    expect(id, `${name} on the bench`).not.toBe("");
    if (name === RBS) rbsId = id;
    else groupingId = id;
  }

  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  await openOrder(page, rbsId, RBS);
  await entry.locator('input[name="v_0"]').fill("142");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();

  await openOrder(page, groupingId, GROUPING);
  await entry.locator('select[name="v_0"]').selectOption("O");
  await entry.locator('select[name="v_1"]').selectOption("Positive");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();
});

test("before release, the result screen names the login that entered the results", async ({ page }) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId, RBS);
  await expect(page.getByRole("button", { name: "Release Report" })).toBeVisible();
  const line = releasePanel(page).locator("[data-entered-by]");
  await expect(line).toHaveCount(1);
  await expect(line).toContainText(ENTERED_BY);
  await expect(line).toContainText(labName);
});

test("released by another login: the print says Released by · Laboratory under the releaser, and Entered by the lab login", async ({
  browser,
}) => {
  // A second laboratory login releases (the administrator may not, D-09).
  let colleague: SecondLogin | undefined;
  try {
    colleague = await secondLogin(browser, "lab", "Kavitha Murugan", "lrc.lab");
    releaserName = colleague.name;
    expect(releaserName).not.toBe(labName);
    const page = colleague.page;

    await openOrder(page, rbsId, RBS);
    // The releaser sees who entered the values before releasing them.
    await expect(releasePanel(page).locator("[data-entered-by]")).toContainText(labName);
    // Release Report asks once, inline (D-43); Confirm releases.
    await releaseReport(page);
    await page.waitForURL(new RegExp(`/print/lab-report/${rbsId}$`));
    await expectPrintNames(page, releaserName, labName);
    await expect(enteredBy(page)).not.toContainText(releaserName);
    await expect(releasedBy(page)).not.toContainText(labName);

    // After release the screen still names who entered the results, and who released them.
    await openOrder(page, rbsId, RBS);
    const release = releasePanel(page);
    await expect(release.locator("[data-entered-by]")).toContainText(labName);
    await expect(release).toContainText(`by ${releaserName}`);
  } finally {
    await colleague?.page.context().close();
    await colleague?.retire();
  }
});

test("entered and released by the same lab login: the same caption, and both lines name it", async ({ page }) => {
  await signInAs(page, "lab");
  await openOrder(page, groupingId, GROUPING);
  await releaseReport(page);
  await page.waitForURL(new RegExp(`/print/lab-report/${groupingId}$`));
  await expectPrintNames(page, labName, labName);

  // The other report, printed again later, still names its own releaser and enterer.
  await page.goto(`/print/lab-report/${rbsId}`);
  await expectPrintNames(page, releaserName, labName);
});
