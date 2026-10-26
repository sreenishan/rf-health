import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { pageShown, panel, rx } from "./support/ui";
import { RUN, bookWalkIn, openConsultation, orderInvestigation, registerPatient, signInAs } from "./support/journey";
import { reportForm, signStep } from "./support/radiology-sign";

/**
 * Owner decision D-43 A (UI-23 in the UI review), on a study's screen
 * (/radiology/report/[orderId]): Sign & Report asks once, inline, before the
 * report is signed. The first press turns the button into one row: the
 * question, naming the radiologist chosen in the form ("Sign this report as
 * <name>? Once signed it is never edited; ..."), above Confirm and Back.
 * Confirm signs (the same form, action and fields as before); Back, or Escape,
 * puts the button back and sends nothing. A press on a form whose fields are
 * not yet complete is the browser's own refusal, as before, and asks nothing.
 * Without script the button is a plain submit button that signs at once: the
 * confirm is a convenience, not a guard (D-43). The control is
 * src/components/confirm-submit.tsx, shared with Release Report on the lab
 * result screen.
 *
 * The rule over the source runs without a browser; the rest drive the screen.
 * WRITES DATA (one patient, one OPD visit, one imaging study performed and
 * reported): run it against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..");
const REPORT_PAGE = "src/app/(app)/radiology/report/[orderId]/page.tsx";
const DEPARTMENT = "General Medicine";
const HISTORY = `Fall on an outstretched hand, rule out a scaphoid fracture (${RUN})`;
const FINDINGS = `Alignment maintained. No fracture line seen in the scaphoid (${RUN}).`;
const IMPRESSION = `No bony injury of the wrist (${RUN}).`;

let orderId = "";

test("the source: Sign & Report is the shared confirm step; the form, its action and the addendum are unchanged", () => {
  const src = fs.readFileSync(path.join(REPO, REPORT_PAGE), "utf8");
  expect(src).toContain('import { ConfirmSubmit } from "@/components/confirm-submit"');
  expect(src, "the report form posts to the same action").toMatch(/<form action=\{saveRadiologyReport\} data-report-form>/);
  // The one Sign & Report button is the confirm step's: no bare submit button sends the report.
  expect(src).toMatch(/<ConfirmSubmit[\s\S]*?>\s*Sign &amp; Report\s*<\/ConfirmSubmit>/);
  expect(src).not.toMatch(/<SubmitButton[^>]*>\s*Sign &amp; Report/);
  // The question names the radiologist chosen in the form's own select.
  expect(src).toContain('<ChosenSigner field="reportedBy"');
  expect(src).toContain('name="reportedBy"');
  // An addendum is not one of D-43's commits: it signs on one press, as before.
  expect(src).toMatch(/<SubmitButton[^>]*>Sign Addendum<\/SubmitButton>/);
});

test("setup: an imaging study, performed and waiting for its report", async ({ page }) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Meenakshi Sundaram ${RUN}`,
    age: "34",
    sex: "Female",
    phone: `96${RUN}`,
    address: "No. 7, Gandhi Road, Tambaram, Chennai 600045",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);
  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "imaging", /^X-Ray Limb/, HISTORY);

  await signInAs(page, "radiology");
  const row = page.getByRole("row").filter({ hasText: HISTORY });
  await expect(row).toHaveCount(1);
  orderId = (await row.locator('input[name="orderId"]').getAttribute("value")) ?? "";
  expect(orderId, "the study's order").not.toBe("");
  await row.getByRole("button", { name: "Mark Performed" }).click();
  await expect(page.getByText("Study marked as performed.").first()).toBeVisible();
});

test("without script: Sign & Report is a plain submit button in the server HTML, and nothing asks", async ({
  browser,
  page,
}, testInfo) => {
  test.skip(!orderId, "no study from the setup");
  await signInAs(page, "radiology");
  const noScript = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  try {
    const p = await noScript.newPage();
    await p.goto(`/radiology/report/${orderId}`);
    const form = p.locator("form[data-report-form]");
    // The page arrives inside the app's streaming boundary ((app)/loading.tsx), which only script reveals:
    // without script the server HTML is read as sent (includeHidden).
    await expect(form.locator("[data-confirm-submit]")).toHaveAttribute("data-confirm-submit", "idle");
    await expect(form.getByRole("button", { name: "Sign & Report", exact: true, includeHidden: true })).toHaveAttribute(
      "type",
      "submit"
    );
    await expect(form.getByRole("button", { name: "Confirm", exact: true, includeHidden: true })).toHaveCount(0);
  } finally {
    await noScript.close();
  }
});

test("Sign & Report asks first, naming the radiologist chosen; Back and Escape send nothing", async ({ page }) => {
  test.skip(!orderId, "no study from the setup");
  await signInAs(page, "radiology");
  await page.goto(`/radiology/report/${orderId}`);
  await pageShown(page);
  const form = reportForm(page);
  const step = signStep(page);
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  const sign = form.getByRole("button", { name: "Sign & Report", exact: true });
  const here = new RegExp(`/radiology/report/${orderId}$`);

  // Findings, Impression and the signer still empty: the browser's own check
  // refuses the press, and no question is asked.
  await sign.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  expect(await form.locator("#findings").evaluate((el) => (el as HTMLTextAreaElement).validity.valueMissing)).toBe(true);
  await expect(page).toHaveURL(here);

  await form.locator("#findings").fill(FINDINGS);
  await form.locator("#impression").fill(IMPRESSION);
  const signer = form.locator('select[name="reportedBy"]');
  const first = signer.locator("option:not([disabled])").first();
  const firstName = ((await first.textContent()) ?? "").trim();
  await signer.selectOption((await first.getAttribute("value"))!);

  await sign.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  const question = form.getByRole("group", { name: new RegExp(`^Sign this report as ${rx(firstName)}\\?`) });
  await expect(question).toBeVisible();
  await expect(question).toContainText("Once signed it is never edited");
  await expect(question.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
  // Back takes the focus, the safe choice; the first button is gone while it asks.
  await expect(question.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await expect(sign).toHaveCount(0);

  await question.getByRole("button", { name: "Back", exact: true }).click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(sign).toBeFocused();
  await expect(page).toHaveURL(here);

  // Escape inside the question is Back too.
  await sign.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  await page.keyboard.press("Escape");
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(page).toHaveURL(here);

  // Nothing was signed: the study still waits on the worklist.
  await page.goto("/radiology");
  await pageShown(page);
  await expect(panel(page, /Awaiting Report/).getByRole("row").filter({ hasText: HISTORY })).toHaveCount(1);
});

test("the question follows a change of signer, and Confirm signs the report in that name", async ({ page }) => {
  test.skip(!orderId, "no study from the setup");
  await signInAs(page, "radiology");
  await page.goto(`/radiology/report/${orderId}`);
  await pageShown(page);
  const form = reportForm(page);
  const step = signStep(page);
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");

  await form.locator("#findings").fill(FINDINGS);
  await form.locator("#impression").fill(IMPRESSION);
  const signer = form.locator('select[name="reportedBy"]');
  const options = signer.locator("option:not([disabled])");
  const pick = async (i: number) => {
    const option = options.nth(i);
    await signer.selectOption((await option.getAttribute("value"))!);
    return ((await option.textContent()) ?? "").trim();
  };
  let chosen = await pick(0);

  await form.getByRole("button", { name: "Sign & Report", exact: true }).click();
  await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  const question = form.getByRole("group");
  await expect(question.locator("[data-chosen-signer]")).toHaveText(chosen);
  if ((await options.count()) > 1) {
    // Changed while it asks: the question names the radiologist the form will send.
    chosen = await pick(1);
    await expect(question.locator("[data-chosen-signer]")).toHaveText(chosen);
  }

  await question.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.waitForURL(new RegExp(`/print/radiology-report/${orderId}$`));
  await expect(page.getByText(IMPRESSION)).toBeVisible();

  // Signed, in the name the question gave.
  await page.goto(`/radiology/report/${orderId}`);
  await pageShown(page);
  const report = panel(page, /^Report$/);
  await expect(report.getByText("Signed", { exact: true })).toBeVisible();
  await expect(report).toContainText(`by ${chosen.split(",")[0].trim()}`);
  await expect(page.locator("form[data-report-form]")).toHaveCount(0);
});
