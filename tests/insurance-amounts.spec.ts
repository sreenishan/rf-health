import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { generateFinalBill } from "./support/final-bill";
import { CLAIM_STATUS, PREAUTH_STATUS } from "../src/lib/constants";
import { inr } from "../src/lib/money";
import {
  RUN,
  bookWalkIn,
  noteForm,
  openConsultation,
  registerPatient,
  signInAs,
  type NewPatient,
  type Registered,
} from "./support/journey";
import { fillRemainingRequired, pageShown, parseRupees, rx } from "./support/ui";
import { submitClaim } from "./support/submit-claim";

/**
 * Owner decision D-17, option A (GAP-071; CD-7 and D3-4 in the UI Batch 2/3
 * report): the insurance amounts start empty.
 *
 * - Pre-authorisation: the Estimate starts empty, with the suggested figure as
 *   a hint and a one-click "Use"; the Amount approved starts empty and is
 *   required only for Approve Partially. Approve in Full (the estimate) and
 *   Record Rejection (nothing) work with it empty.
 * - Claim: Settled and Disallowed start empty and are required only for Record
 *   Settlement. Payer Raised Query and Record Rejection work with them empty.
 *   (A settlement with typed amounts: tests/enter-guard.spec.ts.)
 *
 * It also finds each insurance field by its caption (`getByLabel`), the
 * insurance half of UI-34 (go-ahead G-09; the rest is
 * tests/field-captions-labels.spec.ts).
 *
 * Each test sets up its own patients. WRITES DATA (three patients with OPD
 * visits on a TPA, two decided pre-authorisations, a final bill and a rejected
 * claim): run it against a disposable server, or reset the demo afterwards.
 */

const DEPARTMENT = "General Medicine";
const TPA = "Arogya TPA Services";

let seq = 0;
/** A new patient for this run: realistic details, a mobile number unique to the run (prefixes 81 to 89). */
function person(name: string, sex: "Male" | "Female", age: string, address: string): NewPatient {
  seq += 1;
  return { name, sex, age, address, phone: `${80 + seq}${RUN}` };
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

async function toast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).first()).toBeVisible();
}

/** The value of a read-only fact on the insurance screens, by its caption. */
function fact(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${rx(label)}$`) })
    .locator("xpath=following-sibling::div[1]");
}

/** A new patient's General Medicine walk-in on the TPA, booked by the front desk. */
async function tpaWalkIn(page: Page, p: NewPatient): Promise<Registered> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await bookWalkIn(page, patient.id, DEPARTMENT, undefined, TPA);
  return patient;
}

/**
 * Press `button` with `field` empty: the browser stops the submission (the
 * field is required for that outcome), nothing is posted, and the field says
 * it is missing.
 */
async function refusedWhileEmpty(page: Page, form: Locator, button: string, field: Locator): Promise<void> {
  await expect(field).toHaveValue("");
  const path = new URL(page.url()).pathname;
  const posts: string[] = [];
  const seen = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === path) posts.push(r.url());
  };
  page.on("request", seen);
  try {
    await form.getByRole("button", { name: button, exact: true }).click();
    await page.waitForTimeout(1_000);
  } finally {
    page.off("request", seen);
  }
  expect(posts, `${button} with the amount empty sent nothing`).toEqual([]);
  expect(await field.evaluate((el) => (el as HTMLInputElement).validity.valueMissing), "the amount is reported missing").toBe(true);
}

/** The insurance desk on a new TPA patient's pre-authorisation screen, request not yet raised. */
async function preauthScreen(page: Page, p: NewPatient): Promise<string> {
  const patient = await tpaWalkIn(page, p);
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await signInAs(page, "insurance");
  const here = `/insurance/${encounterId}`;
  await open(page, here);
  return here;
}

test("pre-authorisation: the estimate starts empty with a Use hint; Reject needs no amount, Approve Partially does", async ({ page }) => {
  const here = await preauthScreen(page, person("Kalyani Venkatesan", "Female", "52", "No. 4, Bazullah Road, T. Nagar, Chennai 600017"));

  const raise = page.locator('form:has(textarea[name="diagnosis"])');
  // The captions name their fields (UI-34).
  const estimate = raise.getByLabel("Estimated amount ₹", { exact: true });
  await expect(estimate).toHaveAttribute("name", "estimatedAmount");
  await expect(raise.getByLabel("Working diagnosis", { exact: true })).toHaveAttribute("name", "diagnosis");
  await expect(raise.getByLabel("Request No.", { exact: true })).toHaveText(/^RFH\/PA\/\d{4}\/\d+$/);

  // Empty, with the suggestion offered beside it; Use copies it in.
  await expect(estimate).toHaveValue("");
  const use = raise.getByRole("button", { name: /^Use the suggested estimate of ₹[\d,]+$/ });
  const suggested = parseRupees((await use.getAttribute("aria-label")) ?? "");
  await expect(raise).toContainText(`Suggested ${inr(suggested)}`);
  // Use is a client button: clicked before hydration, it does nothing.
  await page.waitForLoadState("networkidle");
  await use.click();
  await expect(estimate).toHaveValue(String(suggested));
  await expect(estimate).toBeFocused();

  await raise.locator('textarea[name="diagnosis"]').fill("Acute febrile illness, under evaluation");
  await raise.getByRole("button", { name: "Raise Pre-Authorisation" }).click();
  await toast(page, "Pre-authorisation request raised.");
  await expect(fact(page, "Estimated amount")).toHaveText(inr(suggested));

  const decide = page.locator('form:has(input[name="approvedAmount"])');
  const approved = decide.getByLabel("Amount approved ₹", { exact: true });
  await expect(approved).toHaveAttribute("name", "approvedAmount");
  await expect(decide.getByLabel("Payer remarks", { exact: true })).toHaveAttribute("name", "remarks");

  // Approve Partially needs the amount: refused by the browser while it is empty.
  await refusedWhileEmpty(page, decide, "Approve Partially", approved);
  await open(page, here);
  await expect(page.getByText(PREAUTH_STATUS.requested, { exact: true }).first()).toBeVisible();

  // Record Rejection needs none.
  await expect(approved).toHaveValue("");
  await decide.locator('textarea[name="remarks"]').fill("Not payable under the policy's waiting-period clause.");
  await decide.getByRole("button", { name: "Record Rejection" }).click();
  await toast(page, "Payer decision recorded.");
  await expect(decide).toHaveCount(0);
  await expect(page.getByText(PREAUTH_STATUS.rejected, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Approved amount").first()).toHaveText("Nil");
});

test("pre-authorisation: Approve in Full needs no amount and sanctions the estimate", async ({ page }) => {
  await preauthScreen(page, person("Senthil Murugan", "Male", "47", "No. 21, Arcot Road, Vadapalani, Chennai 600026"));
  const raise = page.locator('form:has(textarea[name="diagnosis"])');
  await raise.locator('textarea[name="diagnosis"]').fill("Acute gastroenteritis with dehydration");
  // The clerk's own figure, typed: the suggestion is never required.
  await raise.getByLabel("Estimated amount ₹", { exact: true }).fill("30000");
  await raise.getByRole("button", { name: "Raise Pre-Authorisation" }).click();
  await toast(page, "Pre-authorisation request raised.");

  const decide = page.locator('form:has(input[name="approvedAmount"])');
  await expect(decide.getByLabel("Amount approved ₹", { exact: true })).toHaveValue("");
  await decide.getByRole("button", { name: "Approve in Full" }).click();
  await toast(page, "Payer decision recorded.");
  await expect(decide).toHaveCount(0);
  await expect(page.getByText(PREAUTH_STATUS.approved, { exact: true }).first()).toBeVisible();
  // The record's fact comes first; the rail's figure repeats it.
  await expect(fact(page, "Approved amount").first()).toHaveText(inr(30000));
});

test("claim: Settled and Disallowed start empty; Query and Reject need no amount, Record Settlement does", async ({ page }) => {
  const patient = await tpaWalkIn(page, person("Revathi Subramanian", "Female", "36", "No. 9, Nungambakkam High Road, Chennai 600034"));
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const note = noteForm(page);
  await note.locator('[name="f_chief_complaint"]').fill("Burning epigastric pain after meals for two weeks.");
  await note.locator('[name="f_provisional_diagnosis"]').fill("Acid peptic disease.");
  await fillRemainingRequired(note, "Burning epigastric pain after meals for two weeks.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await open(page, `/billing/${encounterId}`);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await toast(page, "All pending charges posted to the bill.");
  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));

  await signInAs(page, "insurance");
  const here = `/insurance/claims/${encounterId}`;
  await open(page, here);
  await submitClaim(page);
  await toast(page, "Claim submitted to the payer.");

  const outcome = page.locator('form:has(input[name="settledAmount"])');
  const settled = outcome.getByLabel("Settled amount ₹", { exact: true });
  const disallowed = outcome.getByLabel("Disallowed ₹", { exact: true });
  await expect(settled).toHaveAttribute("name", "settledAmount");
  await expect(disallowed).toHaveAttribute("name", "disallowedAmount");
  await expect(outcome.getByLabel("Payer remarks", { exact: true })).toHaveAttribute("name", "remarks");
  // Nothing arrives filled in: not the full claim, not a zero.
  await expect(settled).toHaveValue("");
  await expect(disallowed).toHaveValue("");

  // Record Settlement needs the amounts: refused by the browser while they are empty.
  await refusedWhileEmpty(page, outcome, "Record Settlement", settled);
  await open(page, here);
  await expect(page.getByText(CLAIM_STATUS.submitted, { exact: true }).first()).toBeVisible();

  // A query needs none.
  await outcome.locator('textarea[name="remarks"]').fill("Discharge summary and itemised pharmacy bill requested.");
  await outcome.getByRole("button", { name: "Payer Raised Query" }).click();
  await toast(page, "Claim outcome recorded.");
  await expect(page.getByText(CLAIM_STATUS.queried, { exact: true }).first()).toBeVisible();

  // Nor does a rejection; the amounts are still empty on the queried claim.
  await expect(settled).toHaveValue("");
  await expect(disallowed).toHaveValue("");
  await outcome.getByRole("button", { name: "Record Rejection" }).click();
  await toast(page, "Claim outcome recorded.");
  await expect(outcome).toHaveCount(0);
  await expect(page.getByText(CLAIM_STATUS.rejected, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Settled")).toHaveText(inr(0));
});
