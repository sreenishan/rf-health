import { expect, test, type Browser, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { MEDICATION_MESSAGES } from "../src/lib/medication-history";
import type { Role } from "../src/lib/access";
import { RUN, loginName, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown } from "./support/ui";
import { fieldsOf, send, withField } from "./support/consent";
import { addMedication, fillMedication, medicationHistoryOn, medicationRows } from "./support/history";

/**
 * Medication history, end to end (consents plan, Phase 5; owner decision
 * OD-16, 31 Oct 2026: a patient-level list apart from this hospital's
 * prescriptions, which are unchanged). Synthetic patients only.
 *
 *  1. A nurse adds a medicine as reported: on the record's tab, not verified.
 *     The same form sent twice adds one.
 *  2. The same medicine again is a soft duplicate: refused with the form
 *     filled back in, and added once "Add it again" is ticked.
 *  3. Discontinuing needs a reason (a crafted post without one is refused);
 *     the medicine then reads Discontinued, with the reason.
 *  4. A doctor verifies one; a change to its dose makes it not verified
 *     again. One entered in error leaves the list; its history stays.
 *  5. A post for another patient is refused and changes nothing; pharmacy,
 *     medical records and the administrator read it with no form; the lab
 *     opens nothing.
 *
 * WRITES DATA: two patients and their medicines. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const ADDRESS = "No. 3, Kamaraj Nagar, Tiruchirappalli 620001";
let p: Registered;
let q: Registered;
let metformin = "";
let doctorName = "";

async function as(browser: Browser, role: Role): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, role);
  return page;
}

test("set-up: two synthetic patients", async ({ page }) => {
  doctorName = await loginName(page, "doctor");
  await signInAs(page, "front_desk");
  p = await registerPatient(page, { name: `Muthulakshmi Ganesan ${RUN.slice(-4)}`, age: "63", sex: "Female", phone: `74${RUN}`, address: ADDRESS });
  q = await registerPatient(page, { name: `Senthil Kumaran ${RUN.slice(-4)}`, age: "58", sex: "Male", phone: `75${RUN}`, address: ADDRESS });
});

test("1: a nurse adds a medicine as reported; it is listed as not verified; sent twice, added once", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.getByText("No medication history")).toBeVisible();
  await page.getByRole("link", { name: "Add Medication" }).first().click();
  await page.waitForURL(new RegExp(`/patients/${p.id}/medications/new$`));
  // Opened by a link, the form was drawn in the browser: load it from the server, as a browser without script would.
  await page.reload();
  await pageShown(page);
  await expect(page.locator('input[name="verifiedNow"]'), "a nurse is not offered Verified now").toHaveCount(0);
  const form = await fillMedication(page, {
    name: "Metformin",
    dose: "500 mg",
    frequency: "Twice daily",
    route: "oral",
    startDate: "2023-06-01",
    prescriber: "Dr. Kavitha, Apollo Clinic",
    source: "patient",
  });
  const fields = await fieldsOf(form);
  await form.getByRole("button", { name: "Add Medication" }).click();
  await page.waitForURL(new RegExp(`/patients/${p.id}\\?tab=consents$`));
  await pageShown(page);
  await expect(page.getByText(MEDICATION_MESSAGES.added)).toBeVisible();
  const row = page.locator("[data-medication-row]").filter({ hasText: "Metformin" });
  await expect(row).toHaveCount(1);
  metformin = (await row.getAttribute("data-medication-row")) ?? "";
  await expect(row).toContainText("Metformin 500 mg, Twice daily, Oral");
  await expect(row).toContainText("Prescribed by Dr. Kavitha, Apollo Clinic");
  await expect(row).toHaveAttribute("data-row-status", "current");
  await expect(row.locator("[data-allergy-verification]")).toHaveText("Patient-reported – not verified");

  expect((await send(page, `/patients/${p.id}/medications/new`, fields)).flash).toBe(ALREADY_SENT);
  await expect(await medicationRows(page, p.id, "Metformin")).toHaveCount(1);
});

test("2: the same medicine again asks for Add it again, with the form filled back in", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/patients/${p.id}/medications/new`);
  await pageShown(page);
  const form = await fillMedication(page, { name: "  metformin ", dose: "1 g", frequency: "Once daily", route: "oral", source: "guardian" });
  await form.getByRole("button", { name: "Add Medication" }).click();
  await page.waitForURL(new RegExp(`/patients/${p.id}/medications/new$`));
  await pageShown(page);
  await expect(page.getByText(MEDICATION_MESSAGES.duplicate("Metformin"))).toBeVisible();
  const back = page.locator("form[data-medication-form]");
  await expect(back.locator('input[name="dose"]')).toHaveValue("1 g");
  await expect(back.locator('select[name="source"]')).toHaveValue("guardian");
  await back.locator('input[name="confirmDuplicate"]').check();
  await back.getByRole("button", { name: "Add Medication" }).click();
  await page.waitForURL(new RegExp(`/patients/${p.id}\\?tab=consents$`));
  await pageShown(page);
  await expect(page.getByText(MEDICATION_MESSAGES.added)).toBeVisible();
  await expect(page.locator("[data-medication-row]").filter({ hasText: /metformin/i })).toHaveCount(2);

  // A different medicine is no duplicate.
  await addMedication(page, p.id, { name: "Amlodipine", dose: "5 mg", frequency: "Once daily", route: "oral", source: "patient" });
  await expect(page.getByText(MEDICATION_MESSAGES.added)).toBeVisible();
});

test("3: discontinuing needs a reason; then it reads Discontinued with the reason", async ({ page }) => {
  await signInAs(page, "front_desk");
  const amlo = (await (await medicationRows(page, p.id, "Amlodipine")).getAttribute("data-medication-row")) ?? "";
  await page.goto(`/medications/${amlo}`);
  await pageShown(page);
  const form = page.locator("form[data-discontinue-form]");
  const blank = await fieldsOf(form);
  expect((await send(page, `/medications/${amlo}`, blank)).flash).toBe("Not saved. Give the reason it was stopped.");
  await form.locator('textarea[name="reason"]').fill("Stopped by the cardiologist last month");
  await form.getByRole("button", { name: "Discontinue Medicine" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
  await expect(page.getByText(MEDICATION_MESSAGES.discontinued)).toBeVisible();
  await expect(page.locator("[data-medication-facts]")).toHaveAttribute("data-row-status", "discontinued");
  await expect(page.locator("[data-medication-facts]")).toContainText("Stopped by the cardiologist last month");
  await expect(page.locator("form[data-discontinue-form]")).toHaveCount(0);
  const row = await medicationRows(page, p.id, "Amlodipine");
  await expect(row).toHaveAttribute("data-row-status", "discontinued");
  await expect(row).toContainText("Stopped by the cardiologist last month");
  expect(await medicationHistoryOn(page, amlo)).toEqual(["Discontinued", "Created"]);
});

test("4: a doctor verifies it; a change to the dose makes it not verified again; one entered in error leaves the list", async ({ browser }) => {
  const doctor = await as(browser, "doctor");
  await doctor.goto(`/medications/${metformin}`);
  await pageShown(doctor);
  await doctor.locator("form[data-verify-form]").getByRole("button", { name: "Verify Medicine" }).click();
  await doctor.waitForLoadState("load");
  await pageShown(doctor);
  await expect(doctor.getByText(MEDICATION_MESSAGES.verified)).toBeVisible();
  await expect(doctor.locator("[data-medication-verification-fact]")).toContainText(`Doctor-verified by ${doctorName}`);
  await expect(doctor.locator("form[data-verify-form]")).toHaveCount(0);
  await doctor.context().close();

  const nurse = await as(browser, "nurse");
  await nurse.goto(`/medications/${metformin}`);
  await pageShown(nurse);
  await expect(nurse.locator("form[data-verify-form]"), "only a doctor verifies").toHaveCount(0);
  const update = nurse.locator("form[data-update-form]");
  await update.locator('input[name="dose"]').fill("850 mg");
  await update.locator('textarea[name="reason"]').fill("The patient brought the strip: 850 mg");
  await update.getByRole("button", { name: "Update Medicine" }).click();
  await nurse.waitForLoadState("load");
  await pageShown(nurse);
  await expect(nurse.getByText(MEDICATION_MESSAGES.updated)).toBeVisible();
  await expect(nurse.locator("[data-medication-verification-fact]")).toHaveAttribute("data-medication-verification-fact", "unverified");
  await expect(nurse.locator("[data-medication-facts]")).toContainText("850 mg");
  expect(await medicationHistoryOn(nurse, metformin)).toEqual(["Updated", "Verified", "Created"]);

  // The second Metformin line, recorded by mistake.
  const rows = await medicationRows(nurse, p.id, "1 g");
  const second = (await rows.getAttribute("data-medication-row")) ?? "";
  await nurse.goto(`/medications/${second}`);
  await pageShown(nurse);
  await nurse.locator('form[data-error-form] textarea[name="reason"]').fill("Duplicate of the 850 mg entry");
  await nurse.getByRole("button", { name: "Mark Entered in Error" }).click();
  await nurse.waitForURL(new RegExp(`/patients/${p.id}\\?tab=consents$`));
  await pageShown(nurse);
  await expect(nurse.getByText(MEDICATION_MESSAGES.enteredInError)).toBeVisible();
  await expect(nurse.locator(`[data-medication-row="${second}"]`)).toHaveCount(0);
  await nurse.goto(`/medications/${second}`);
  await pageShown(nurse);
  await expect(nurse.locator("[data-medication-facts]")).toHaveAttribute("data-row-status", "entered_in_error");
  await expect(nurse.locator("form[data-update-form], form[data-error-form], form[data-discontinue-form]")).toHaveCount(0);
  await nurse.context().close();
});

test("5: a post for another patient is refused; pharmacy, medical records and the administrator read only; the lab opens nothing", async ({ browser }) => {
  const nurse = await as(browser, "nurse");
  await nurse.goto(`/medications/${metformin}`);
  await pageShown(nurse);
  const stop = nurse.locator("form[data-discontinue-form]");
  await stop.locator('textarea[name="reason"]').fill("Cross-patient test");
  expect((await send(nurse, `/medications/${metformin}`, withField(await fieldsOf(stop), "patientId", q.id))).flash).toBe(MEDICATION_MESSAGES.notFound);
  await nurse.goto(`/medications/${metformin}`);
  await pageShown(nurse);
  await expect(nurse.locator("[data-medication-facts]")).toHaveAttribute("data-row-status", "current");
  await nurse.context().close();

  for (const role of ["pharmacy", "mrd", "admin"] as const) {
    const page = await as(browser, role);
    await page.goto(`/patients/${p.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator(`[data-medication-row="${metformin}"]`), role).toBeVisible();
    await expect(page.getByRole("link", { name: "Add Medication" })).toHaveCount(0);
    await page.goto(`/medications/${metformin}`);
    await pageShown(page);
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(page.locator("form[data-update-form], form[data-verify-form], form[data-discontinue-form], form[data-error-form]")).toHaveCount(0);
    await page.goto(`/patients/${p.id}/medications/new`);
    await expect(page.getByText("No access to this screen"), role).toBeVisible();
    await page.context().close();
  }

  const lab = await as(browser, "lab");
  for (const path of [`/medications/${metformin}`, `/patients/${p.id}/medications/new`]) {
    await lab.goto(path);
    await expect(lab.getByText("No access to this screen"), path).toBeVisible();
    expect(await lab.content(), `${path}: no UHID`).not.toContain(p.uhid);
  }
  await lab.context().close();
});
