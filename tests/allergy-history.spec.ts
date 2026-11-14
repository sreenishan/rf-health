import { expect, test, type Browser, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { ALLERGY_MESSAGES, LEGACY_LABEL, type AllergySummary } from "../src/lib/allergy-list";
import type { Role } from "../src/lib/access";
import { RUN, bookWalkIn, loginName, openConsultation, signInAs, type Registered } from "./support/journey";
import { pageShown, panel } from "./support/ui";
import { fieldsOf, send, withField } from "./support/consent";
import {
  addAllergy,
  allergyHistoryOn,
  allergyIdOf,
  bannerItem,
  bannerStrip,
  fillAllergy,
  registerWithAllergyText,
} from "./support/history";

/**
 * The structured allergy list, end to end (consents plan, Phase 5, B6 and the
 * critic's allergy cases; owner decisions OD-8 and OD-9, 31 Oct 2026).
 * Synthetic patients only, registered by this spec.
 *
 *  1. A nurse adds a patient-reported allergy: the record's list and the red
 *     banner say "Patient-reported – not verified", beside the registration
 *     text labelled "Recorded at registration – not verified". A nurse's
 *     crafted "Verified now" is ignored. The same form sent twice adds one row.
 *  2. The same active substance again (any case or spacing) is refused and
 *     the existing allergy opened; two added at the same moment give one row.
 *  3. The banner shows it on the consultation, the nurse's vitals screen and
 *     the pharmacy sheet, on the printed prescription with its words, and in
 *     the quick view's summary (allergyList, the old field kept).
 *  4. A doctor verifies it ("Verified by"); a nurse then changes the reaction
 *     and it reads "not verified" again; a stale form is refused.
 *  5. A doctor refutes one: struck through on the list, off the banner. One
 *     entered in error leaves the list and the banner; its history stays.
 *  6. A doctor converts the registration text: shown once, as the row; the
 *     text changed afterwards shows again.
 *  7. Any allergy makes the banner red over a blank or "Nil known" text; when
 *     it goes, "Nil known" returns.
 *  8. A form posted for another patient is refused and changes nothing; the
 *     lab and billing cannot open an allergy or Add Allergy; pharmacy and the
 *     administrator read the list with no form; medical records see no
 *     allergy section.
 *
 * WRITES DATA: three patients, an OPD visit, allergies. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const SULPHA = "Sulpha drugs";
let a: Registered;
let b: Registered;
let c: Registered;
let visit = "";
let doctorName = "";
let pen = "";
let ibu = "";

async function as(browser: Browser, role: Role): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, role);
  return page;
}

async function openRecord(page: Page, id: string, tab = ""): Promise<void> {
  await page.goto(`/patients/${id}${tab}`);
  await pageShown(page);
}

test("set-up: three synthetic patients (registration text, blank, Nil known) and an OPD visit", async ({ page }) => {
  doctorName = await loginName(page, "doctor");
  await signInAs(page, "front_desk");
  a = await registerWithAllergyText(page, { name: `Vasanthi Murugesan ${RUN.slice(-4)}`, phone: `71${RUN}`, allergies: SULPHA });
  b = await registerWithAllergyText(page, { name: `Prabhu Selvam ${RUN.slice(-4)}`, phone: `72${RUN}`, allergies: "" });
  c = await registerWithAllergyText(page, { name: `Revathi Anand ${RUN.slice(-4)}`, phone: `73${RUN}`, allergies: "Nil known" });
  await page.goto(`/patients/${a.id}/book-opd`);
  const department = (await page.locator('a[href*="/book-opd?department="]').first().getAttribute("aria-label")) ?? "";
  expect(department).not.toBe("");
  await bookWalkIn(page, a.id, department);
  await signInAs(page, "doctor");
  visit = await openConsultation(page, a.uhid, department);
});

test("1: a nurse adds a patient-reported allergy: not verified on the list and the banner, beside the labelled registration text", async ({ page }) => {
  await signInAs(page, "nurse");
  await openRecord(page, a.id, "?tab=consents");
  await expect(page.locator("[data-allergy-registration]")).toContainText(SULPHA);
  await expect(page.locator("[data-allergy-registration]")).toContainText(LEGACY_LABEL);
  await expect(page.getByRole("link", { name: "Convert to List" }), "only a doctor converts the text").toHaveCount(0);
  await page.getByRole("link", { name: "Add Allergy" }).first().click();
  await page.waitForURL(new RegExp(`/patients/${a.id}/allergies/new$`));
  // Opened by a link, the form was drawn in the browser: load it from the server, as a browser without script would.
  await page.reload();
  await pageShown(page);
  await expect(page.locator('input[name="verifiedNow"]'), "a nurse is not offered Verified now").toHaveCount(0);
  const form = await fillAllergy(page, { type: "drug", substance: "Penicillin", reaction: "rash", severity: "severe", source: "patient" });
  const fields = await fieldsOf(form);
  await form.getByRole("button", { name: "Add Allergy" }).click();
  await page.waitForURL(new RegExp(`/patients/${a.id}\\?tab=consents$`));
  await pageShown(page);
  await expect(page.getByText(ALLERGY_MESSAGES.added)).toBeVisible();
  const row = page.locator("[data-allergy-row]").filter({ hasText: "Penicillin" });
  await expect(row).toHaveCount(1);
  pen = (await row.getAttribute("data-allergy-row")) ?? "";
  await expect(row).toHaveAttribute("data-row-verification", "unverified");
  await expect(row.locator("[data-allergy-verification]")).toHaveText("Patient-reported – not verified");
  await expect(row).toContainText("rash, severe");

  // The banner: the allergy with its words, the registration text with its label; never "Verified".
  const item = bannerItem(page, "Penicillin");
  await expect(item).toContainText("Penicillin (rash, severe)");
  await expect(item.locator("[data-allergy-verification]")).toHaveAttribute("data-allergy-verification", "unverified");
  await expect(item.locator("[data-allergy-verification]")).toHaveText("Patient-reported – not verified");
  await expect(bannerStrip(page).locator("[data-allergy-legacy]")).toContainText(SULPHA);
  await expect(bannerStrip(page).locator("[data-allergy-legacy]")).toContainText(LEGACY_LABEL);
  await expect(bannerStrip(page)).not.toContainText("Verified by");

  // Sent again as it stood: one row.
  expect((await send(page, `/patients/${a.id}/allergies/new`, fields)).flash).toBe(ALREADY_SENT);

  // A nurse's crafted "Verified now" is ignored: saved as not verified.
  await page.goto(`/patients/${a.id}/allergies/new`);
  await pageShown(page);
  const crafted = await fillAllergy(page, { type: "drug", substance: "Ibuprofen", reaction: "wheeze", severity: "moderate", source: "guardian", reporter: "Kumar (son)" });
  const sent = await send(page, `/patients/${a.id}/allergies/new`, withField(await fieldsOf(crafted), "verifiedNow", "yes"));
  expect(sent.flash).toBe(ALLERGY_MESSAGES.added);
  ibu = await allergyIdOf(page, a.id, "Ibuprofen");
  const ibuRow = page.locator(`[data-allergy-row="${ibu}"]`);
  await expect(ibuRow).toHaveAttribute("data-row-verification", "unverified");
  await expect(ibuRow.locator("[data-allergy-verification]")).toHaveText("Guardian-reported – not verified");

  // A guardian must be named; a crafted registration source is the doctor's only.
  await page.goto(`/patients/${a.id}/allergies/new`);
  await pageShown(page);
  const unnamed = await fillAllergy(page, { type: "food", substance: "Prawns", severity: "mild", source: "guardian" });
  await unnamed.getByRole("button", { name: "Add Allergy" }).click();
  await expect(page.getByText("Not saved. Name the guardian or relative who reported it.")).toBeVisible();
  await expect(page.locator('input[name="substance"]'), "the form comes back filled in").toHaveValue("Prawns");
  await page.reload();
  await pageShown(page);
  const legacy = withField(withField(await fieldsOf(page.locator("form[data-allergy-form]")), "source", "legacy_registration"), "legacyText", SULPHA);
  expect((await send(page, `/patients/${a.id}/allergies/new`, legacy)).flash).toBe(ALLERGY_MESSAGES.legacyDoctorOnly);

  // Clinical Flags on the record: one allergy fact, red, with the same words.
  await openRecord(page, a.id);
  const flags = panel(page, "Clinical Flags").locator("[data-allergy]");
  await expect(flags).toHaveCount(1);
  await expect(flags).toHaveAttribute("data-allergy", "recorded");
  await expect(flags).toContainText("Penicillin");
  await expect(flags).toContainText(SULPHA);
});

test("2: the same active substance again is refused and opens the existing allergy; two at the same moment add one", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/patients/${a.id}/allergies/new`);
  await pageShown(page);
  const again = await fillAllergy(page, { type: "drug", substance: "  PENICILLIN ", severity: "mild", source: "patient" });
  await again.getByRole("button", { name: "Add Allergy" }).click();
  await page.waitForURL(new RegExp(`/allergies/${pen}$`));
  await pageShown(page);
  await expect(page.getByText(ALLERGY_MESSAGES.duplicate("Penicillin"))).toBeVisible();

  // Two forms for the same new substance, sent at once: one row, and a message for the other.
  const forms: [string, string][][] = [];
  for (let i = 0; i < 2; i++) {
    await page.goto(`/patients/${a.id}/allergies/new`);
    await pageShown(page);
    forms.push(await fieldsOf(await fillAllergy(page, { type: "drug", substance: "Cotrimoxazole", reaction: "hives", severity: "moderate", source: "patient" })));
  }
  const results = await Promise.all(forms.map((f) => send(page, `/patients/${a.id}/allergies/new`, f)));
  const flashes = results.map((r) => r.flash).sort();
  expect(flashes.filter((f) => f === ALLERGY_MESSAGES.added)).toHaveLength(1);
  expect(
    flashes.filter((f) => f === ALLERGY_MESSAGES.duplicate("Cotrimoxazole") || f === ALLERGY_MESSAGES.duplicateUnknown),
    JSON.stringify(flashes)
  ).toHaveLength(1);
  await openRecord(page, a.id, "?tab=consents");
  await expect(page.locator("[data-allergy-row]").filter({ hasText: "Cotrimoxazole" })).toHaveCount(1);
  await expect(page.locator("[data-allergy-row]").filter({ hasText: "Penicillin" })).toHaveCount(1);
});

test("3: the banner shows it on the consultation, vitals, pharmacy, the printed prescription and the quick view's summary", async ({ browser }) => {
  for (const [role, path] of [
    ["doctor", `/doctor/consult/${visit}`],
    ["nurse", `/nurse/vitals/${visit}`],
    ["pharmacy", `/pharmacy/${visit}`],
  ] as const) {
    const page = await as(browser, role);
    await page.goto(path);
    await pageShown(page);
    await expect(bannerItem(page, "Penicillin").locator("[data-allergy-verification]"), `${role}: ${path}`).toHaveText("Patient-reported – not verified");
    await expect(bannerStrip(page).locator("[data-allergy-legacy]"), `${role}: ${path}`).toContainText(SULPHA);
    await page.context().close();
  }

  const page = await as(browser, "doctor");
  await page.goto(`/print/prescription/${visit}`);
  await pageShown(page);
  const line = page.locator('[data-allergy="recorded"]');
  await expect(line).toContainText("KNOWN ALLERGIES: Penicillin (rash, severe) – Patient-reported – not verified");
  await expect(line).toContainText("Ibuprofen (wheeze, moderate) – Guardian-reported – not verified");
  await expect(line).not.toContainText("Verified by");
  await expect(page.locator("[data-allergy-legacy]")).toHaveText(`${LEGACY_LABEL}: ${SULPHA}`);

  const res = await page.request.get(`/api/patients/${a.id}/summary`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { patient: { allergies: string }; allergyList: AllergySummary };
  expect(body.patient.allergies, "the old field is kept as it was").toBe(SULPHA);
  expect(body.allergyList.state).toBe("recorded");
  expect(body.allergyList.legacy).toEqual({ text: SULPHA, label: LEGACY_LABEL });
  const penicillin = body.allergyList.items.find((i) => i.substance === "Penicillin");
  expect(penicillin).toMatchObject({ verification: "unverified", label: "Patient-reported – not verified", detail: "rash, severe" });
  await page.context().close();
});

test("4: a doctor verifies it; a nurse's change to the reaction makes it not verified again; a stale form is refused", async ({ browser }) => {
  const doctor = await as(browser, "doctor");
  await doctor.goto(`/allergies/${pen}`);
  await pageShown(doctor);
  const verify = doctor.locator("form[data-verify-form]");
  await verify.locator('textarea[name="notes"]').fill("Confirmed with the patient and the old discharge card");
  await verify.getByRole("button", { name: "Verify Allergy" }).click();
  await doctor.waitForLoadState("load");
  await pageShown(doctor);
  await expect(doctor.getByText(ALLERGY_MESSAGES.verified)).toBeVisible();
  await expect(doctor.locator("[data-allergy-verification-fact]")).toHaveAttribute("data-allergy-verification-fact", "verified");
  await expect(bannerItem(doctor, "Penicillin").locator("[data-allergy-verification]")).toHaveText(`Verified by ${doctorName}`);
  await expect(doctor.locator("form[data-verify-form]"), "verified once").toHaveCount(0);
  await doctor.context().close();

  const nurse = await as(browser, "nurse");
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  await expect(nurse.locator("form[data-verify-form], form[data-refute-form]"), "only a doctor verifies").toHaveCount(0);
  // A second tab opened on the same allergy, its form filled in but not sent yet.
  const tab2 = await nurse.context().newPage();
  await tab2.goto(`/allergies/${pen}`);
  await pageShown(tab2);
  const update2 = tab2.locator("form[data-update-form]");
  await update2.locator('input[name="reaction"]').fill("urticaria");
  await update2.locator('textarea[name="reason"]').fill("Second tab");
  const stale = await fieldsOf(update2);

  const update = nurse.locator("form[data-update-form]");
  await update.locator('input[name="reaction"]').fill("anaphylaxis");
  await update.locator('textarea[name="reason"]').fill("Patient's daughter says it was anaphylaxis");
  await update.getByRole("button", { name: "Update Allergy" }).click();
  await nurse.waitForLoadState("load");
  await pageShown(nurse);
  await expect(nurse.getByText(ALLERGY_MESSAGES.updated)).toBeVisible();
  await expect(nurse.locator("[data-allergy-verification-fact]")).toHaveAttribute("data-allergy-verification-fact", "unverified");
  await expect(bannerItem(nurse, "Penicillin").locator("[data-allergy-verification]")).toHaveText("Patient-reported – not verified");
  await expect(bannerItem(nurse, "Penicillin")).toContainText("anaphylaxis");

  // The second tab's form, opened before that change: refused as changed by someone else, nothing written.
  expect((await send(tab2, `/allergies/${pen}`, stale)).flash).toBe(ALLERGY_MESSAGES.stale);
  await tab2.close();
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  await expect(nurse.locator("[data-allergy-facts]")).toContainText("anaphylaxis");
  await expect(nurse.locator("[data-allergy-facts]")).not.toContainText("urticaria");
  expect(await allergyHistoryOn(nurse, pen)).toEqual(["Updated", "Verified", "Created"]);
  await expect(nurse.locator("[data-allergy-history]")).toContainText("Reason: Patient's daughter says it was anaphylaxis");
  await expect(nurse.locator("[data-allergy-history]")).toContainText("not verified again");
  await nurse.context().close();
});

test("5: a refuted allergy is struck through and off the banner; one entered in error leaves the list but not the history", async ({ browser }) => {
  const doctor = await as(browser, "doctor");
  await doctor.goto(`/allergies/${ibu}`);
  await pageShown(doctor);
  const refute = doctor.locator("form[data-refute-form]");
  await refute.getByRole("button", { name: "Refute Allergy" }).click();
  await expect(doctor, "the reason is required").toHaveURL(new RegExp(`/allergies/${ibu}$`));
  await refute.locator('textarea[name="notes"]').fill("Tolerated ibuprofen in March without reaction");
  await refute.getByRole("button", { name: "Refute Allergy" }).click();
  await doctor.waitForLoadState("load");
  await pageShown(doctor);
  await expect(doctor.getByText(ALLERGY_MESSAGES.refuted)).toBeVisible();
  await expect(bannerItem(doctor, "Ibuprofen")).toHaveCount(0);
  await openRecord(doctor, a.id, "?tab=consents");
  const row = doctor.locator(`[data-allergy-row="${ibu}"]`);
  await expect(row).toHaveAttribute("data-row-verification", "refuted");
  await expect(row.locator("[data-allergy-verification]")).toHaveText(`Refuted by ${doctorName}`);
  await expect(row.locator(".line-through")).toHaveText("Ibuprofen");
  await doctor.context().close();

  const desk = await as(browser, "front_desk");
  const cotri = await allergyIdOf(desk, a.id, "Cotrimoxazole");
  await desk.goto(`/allergies/${cotri}`);
  await pageShown(desk);
  const error = desk.locator("form[data-error-form]");
  await error.locator('textarea[name="reason"]').fill("Entered on the wrong patient");
  await error.getByRole("button", { name: "Mark Entered in Error" }).click();
  await desk.waitForURL(new RegExp(`/patients/${a.id}\\?tab=consents$`));
  await pageShown(desk);
  await expect(desk.getByText(ALLERGY_MESSAGES.enteredInError)).toBeVisible();
  await expect(desk.locator("[data-allergy-row]").filter({ hasText: "Cotrimoxazole" })).toHaveCount(0);
  await expect(bannerItem(desk, "Cotrimoxazole")).toHaveCount(0);
  // Its own screen and the patient's History tab keep it.
  await desk.goto(`/allergies/${cotri}`);
  await pageShown(desk);
  await expect(desk.locator("[data-allergy-facts]")).toHaveAttribute("data-row-status", "entered_in_error");
  await expect(desk.locator("form[data-update-form], form[data-error-form]")).toHaveCount(0);
  await openRecord(desk, a.id, "?tab=history");
  await expect(desk.getByText(/Cotrimoxazole\) marked as entered in error/)).toBeVisible();
  await desk.context().close();
});

test("6: a doctor converts the registration text; it shows once, and again once the text is changed", async ({ browser }) => {
  const doctor = await as(browser, "doctor");
  await openRecord(doctor, a.id, "?tab=consents");
  await doctor.locator("[data-allergy-registration]").getByRole("link", { name: "Convert to List" }).click();
  await doctor.waitForURL(new RegExp(`/patients/${a.id}/allergies/new\\?from=registration$`));
  await pageShown(doctor);
  await expect(doctor.locator("[data-converting-registration]")).toContainText(SULPHA);
  const form = doctor.locator("form[data-allergy-form]");
  await expect(form.locator('input[name="substance"]')).toHaveValue(SULPHA);
  await expect(form.locator('select[name="source"]'), "the source is the registration text").toHaveCount(0);
  await form.locator('select[name="allergyType"]').selectOption("drug");
  await form.locator('select[name="severity"]').selectOption("unknown");
  await form.getByRole("button", { name: "Add Allergy" }).click();
  await doctor.waitForURL(new RegExp(`/patients/${a.id}\\?tab=consents$`));
  await pageShown(doctor);
  await expect(doctor.locator("[data-allergy-registration]"), "the converted text is not listed twice").toHaveCount(0);
  await expect(bannerStrip(doctor).locator("[data-allergy-legacy]")).toHaveCount(0);
  await expect(bannerItem(doctor, SULPHA).locator("[data-allergy-verification]")).toHaveText(LEGACY_LABEL);
  await doctor.context().close();

  // The front desk changes the registration text: it shows again, labelled.
  const desk = await as(browser, "front_desk");
  await desk.goto(`/patients/${a.id}/edit`);
  await pageShown(desk);
  await desk.locator('[name="allergies"]').fill(`${SULPHA}, latex`);
  await desk.locator('select[name="reason"]').selectOption({ index: 1 });
  await desk.getByRole("button", { name: "Save Changes" }).click();
  // Edit Patient returns to the record's History tab, where the change is listed.
  await desk.waitForURL(new RegExp(`/patients/${a.id}(\\?tab=history)?$`));
  await pageShown(desk);
  await expect(bannerStrip(desk).locator("[data-allergy-legacy]")).toContainText(`${SULPHA}, latex`);
  await expect(bannerStrip(desk).locator("[data-allergy-legacy]")).toContainText(LEGACY_LABEL);
  await desk.context().close();
});

test("7: any allergy makes the banner red over a blank or Nil known text; when it goes, Nil known returns", async ({ page }) => {
  await signInAs(page, "front_desk");
  await openRecord(page, b.id);
  await expect(page.locator('[data-patient-banner] [data-allergy-status="not-recorded"]')).toBeVisible();
  await addAllergy(page, b.id, { type: "food", substance: "Peanuts", reaction: "lip swelling", severity: "severe", source: "patient" });
  await openRecord(page, b.id);
  await expect(bannerItem(page, "Peanuts")).toContainText("Patient-reported – not verified");
  await expect(page.locator("[data-patient-banner] [data-allergy-status]")).toHaveCount(0);

  await addAllergy(page, c.id, { type: "environmental", substance: "Latex", severity: "mild", source: "staff_observed" });
  await openRecord(page, c.id);
  await expect(bannerItem(page, "Latex")).toContainText("Staff-observed – not verified");
  await expect(page.locator("[data-patient-banner] [data-allergy-status]")).toHaveCount(0);
  const latex = await allergyIdOf(page, c.id, "Latex");
  await page.goto(`/allergies/${latex}`);
  await pageShown(page);
  await page.locator('form[data-error-form] textarea[name="reason"]').fill("Recorded for the wrong patient");
  await page.getByRole("button", { name: "Mark Entered in Error" }).click();
  await page.waitForURL(new RegExp(`/patients/${c.id}\\?tab=consents$`));
  await openRecord(page, c.id);
  await expect(bannerStrip(page)).toHaveCount(0);
  await expect(page.locator('[data-patient-banner] [data-allergy-status="none-known"]')).toHaveText("Nil known");
});

test("8: a form for another patient is refused; the lab and billing open nothing; pharmacy and the administrator read only; medical records see no allergy list", async ({ browser }) => {
  const nurse = await as(browser, "nurse");
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  const update = nurse.locator("form[data-update-form]");
  await update.locator('input[name="reaction"]').fill("tampered");
  await update.locator('textarea[name="reason"]').fill("Cross-patient test");
  const crossed = withField(await fieldsOf(update), "patientId", b.id);
  expect((await send(nurse, `/allergies/${pen}`, crossed)).flash).toBe(ALLERGY_MESSAGES.notFound);
  const error = withField(await fieldsOf(nurse.locator("form[data-error-form]")), "patientId", b.id);
  expect((await send(nurse, `/allergies/${pen}`, withField(error, "reason", "Cross-patient test"))).flash).toBe(ALLERGY_MESSAGES.notFound);
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  await expect(nurse.locator("[data-allergy-facts]")).not.toContainText("tampered");
  await expect(nurse.locator("[data-allergy-facts]")).toHaveAttribute("data-row-status", "active");
  await nurse.context().close();

  for (const role of ["lab", "billing"] as const) {
    const page = await as(browser, role);
    for (const path of [`/allergies/${pen}`, `/patients/${a.id}/allergies/new`]) {
      await page.goto(path);
      await expect(page.getByText("No access to this screen"), `${role} ${path}`).toBeVisible();
      expect(await page.content(), `${path}: no UHID`).not.toContain(a.uhid);
    }
    // The banner is shown to every role but billing (owner, 13 Nov 2026, hospital feedback round 1, 1.3).
    await openRecord(page, a.id);
    if (role === "billing") {
      await expect(page.locator("[data-allergy-banner]")).toHaveCount(0);
      await expect(page.getByText("Penicillin")).toHaveCount(0);
    } else await expect(bannerItem(page, "Penicillin")).toBeVisible();
    await page.context().close();
  }

  for (const role of ["pharmacy", "admin"] as const) {
    const page = await as(browser, role);
    await openRecord(page, a.id, "?tab=consents");
    await expect(page.getByRole("heading", { name: "Allergies", exact: true })).toBeVisible();
    await expect(page.locator(`[data-allergy-row="${pen}"]`)).toBeVisible();
    await expect(page.getByRole("link", { name: "Add Allergy" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "General Consent", exact: true })).toHaveCount(role === "pharmacy" ? 0 : 1);
    await page.goto(`/allergies/${pen}`);
    await pageShown(page);
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(page.locator("form[data-update-form], form[data-verify-form], form[data-refute-form], form[data-error-form]")).toHaveCount(0);
    await page.context().close();
  }

  const mrd = await as(browser, "mrd");
  await openRecord(mrd, a.id, "?tab=consents");
  await expect(mrd.getByRole("heading", { name: "Current & Past Medications" })).toBeVisible();
  await expect(mrd.getByRole("heading", { name: "Allergies", exact: true })).toHaveCount(0);
  await mrd.goto(`/allergies/${pen}`);
  await expect(mrd.getByText("No access to this screen")).toBeVisible();
  await mrd.context().close();
});

test("9: a registration text naming several allergies, converted as one of them, stays on the banner so none is hidden", async ({ browser }) => {
  // The text is now "Sulpha drugs, latex" (test 6). Converting it as "Latex" alone must not hide "Sulpha drugs, latex".
  const doctor = await as(browser, "doctor");
  await openRecord(doctor, a.id, "?tab=consents");
  await doctor.locator("[data-allergy-registration]").getByRole("link", { name: "Convert to List" }).click();
  await doctor.waitForURL(new RegExp(`/patients/${a.id}/allergies/new\\?from=registration$`));
  await doctor.reload();
  await pageShown(doctor);
  await expect(doctor.locator("[data-converting-registration]")).toContainText("unless this entry keeps the whole text as the substance");
  const form = doctor.locator("form[data-allergy-form]");
  await form.locator('input[name="substance"]').fill("Latex");
  await form.locator('select[name="allergyType"]').selectOption("environmental");
  await form.locator('select[name="severity"]').selectOption("unknown");
  await form.getByRole("button", { name: "Add Allergy" }).click();
  await doctor.waitForURL(new RegExp(`/patients/${a.id}\\?tab=consents$`));
  await pageShown(doctor);
  await expect(doctor.getByText(ALLERGY_MESSAGES.added)).toBeVisible();
  await expect(bannerItem(doctor, "Latex")).toBeVisible();
  await expect(bannerStrip(doctor).locator("[data-allergy-legacy]"), "the whole text stays: Sulpha is not hidden").toContainText(`${SULPHA}, latex`);
  await expect(doctor.locator("[data-allergy-registration]")).toContainText(`${SULPHA}, latex`);
  await doctor.context().close();
});

test("10: only a doctor takes an allergy off the banner as no longer active; a nurse's crafted post is refused and changes nothing", async ({ browser }) => {
  const nurse = await as(browser, "nurse");
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  const update = nurse.locator("form[data-update-form]");
  await expect(update.locator('select[name="status"] option[value="inactive"]'), "not offered to a nurse").toHaveCount(0);
  await expect(update).toContainText(ALLERGY_MESSAGES.inactiveDoctorOnly);
  await update.locator('textarea[name="reason"]').fill("Patient says it no longer happens");
  const crafted = withField(await fieldsOf(update), "status", "inactive");
  expect((await send(nurse, `/allergies/${pen}`, crafted)).flash).toBe(ALLERGY_MESSAGES.inactiveDoctorOnly);
  await nurse.goto(`/allergies/${pen}`);
  await pageShown(nurse);
  await expect(nurse.locator("[data-allergy-facts]")).toHaveAttribute("data-row-status", "active");
  await expect(bannerItem(nurse, "Penicillin")).toBeVisible();
  await nurse.context().close();

  const doctor = await as(browser, "doctor");
  await doctor.goto(`/allergies/${pen}`);
  await pageShown(doctor);
  await expect(doctor.locator('form[data-update-form] select[name="status"] option[value="inactive"]'), "offered to a doctor").toHaveCount(1);
  await doctor.context().close();
});
