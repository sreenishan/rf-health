import { expect, test, type Browser, type Page } from "@playwright/test";
import { CONSENT_MESSAGES, PROCEDURE_MESSAGES, REPORT_DELIVERY_MESSAGES, VALUABLES_MESSAGES } from "../src/lib/consents";
import type { Role } from "../src/lib/access";
import { RUN, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown } from "./support/ui";
import {
  acceptForm,
  createGeneralConsent,
  deliveryHistoryOn,
  deliveryStatusOn,
  eventsOn,
  fieldsOf,
  fillAcceptance,
  fillProcedureConsent,
  planSurgery,
  procedureEventsOn,
  procedureStatusOn,
  recordReportDelivery,
  recordValuablesDeclaration,
  send,
  statusOn,
  valuablesHistoryOn,
  valuablesStatusOn,
  withField,
  writeProcedureConsent,
} from "./support/consent";

/**
 * Who may see and do what with a general consent (owner decisions OD-1, OD-2,
 * OD-2b, OD-12, OD-14; 31 Oct 2026). Synthetic patients only.
 *
 *  - Lab, radiology, billing and insurance are not shown the Consents &
 *    History tab (?tab=consents opens the Overview, with none of its data);
 *    pharmacy is, since Phase 5, with the allergy list and the medication
 *    history only (OD-12) and none of the consents. None of the five can open
 *    a consent, its printed form or New General Consent by typing the
 *    address. Lab, radiology, billing and insurance are not shown the History
 *    tab either (OD-12b); pharmacy keeps it, with no consent entries in it.
 *  - The administrator and medical records read and print a consent, and are
 *    offered no form; the administrator's crafted post is refused and writes
 *    nothing (OD-2b).
 *  - Cross-patient (in place of "hospital A vs B", OD-1): a consent's form
 *    posted with another patient's id is refused and writes nothing.
 *  - Procedure consent (Phase 3, B5): the front desk sees none (no section on
 *    the tab, no Consent panel on the surgery, no screen, no print); lab,
 *    radiology, pharmacy, billing and insurance neither; medical records and
 *    the administrator read and print it with no form; a nurse cannot sign it
 *    as the doctor or write one; the administrator's crafted signature and
 *    consent are refused; a procedure consent's form posted for another
 *    patient, or another patient's surgery, is refused and writes nothing.
 *  - Valuables (Phase 4, B5): lab, radiology, pharmacy, billing and insurance
 *    open no declaration, receipt or Record Valuables; medical records and
 *    the administrator read and print one with no form; the administrator's
 *    and a doctor's crafted posts are refused; a return or a void posted for
 *    another patient is refused and writes nothing; an unknown declaration or
 *    receipt is not found.
 *  - Report delivery consent (Phase 7, B5, OD-6): lab, radiology, pharmacy,
 *    billing and insurance open no consent, form or Record Preference;
 *    medical records and the administrator read and print one with no form;
 *    the administrator's and a nurse's crafted posts are refused; a
 *    revocation posted for another patient is refused and writes nothing; an
 *    unknown consent or form is not found.
 *
 * The role check of every action and the routes of every screen and printed
 * document are also in access-matrix.spec.ts, derived from the same rules.
 * WRITES DATA: two patients, two pending general consents, a surgery with a
 * pending procedure consent, refusal events.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const NO_ACCESS = "No access to this screen";
const ADDRESS = "No. 18, Kamarajar Salai, Madurai 625009";
let a: Registered;
let b: Registered;
let ca = "";
let cb = "";
let sa = "";
let pa = "";
let sa2 = "";
let va = "";
let rd = "";

async function as(browser: Browser, role: Role): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, role);
  return page;
}

test("set-up: two synthetic patients, each with a pending general consent", async ({ page }) => {
  await signInAs(page, "front_desk");
  a = await registerPatient(page, { name: `Anitha Selvaraj ${RUN.slice(-4)}`, age: "34", sex: "Female", phone: `83${RUN}`, address: ADDRESS });
  b = await registerPatient(page, { name: `Bharath Elangovan ${RUN.slice(-4)}`, age: "51", sex: "Male", phone: `84${RUN}`, address: ADDRESS });
  ca = await createGeneralConsent(page, a.id);
  cb = await createGeneralConsent(page, b.id);
  // Phase 3: a doctor plans a surgery for A and writes its procedure consent.
  await signInAs(page, "doctor");
  sa = await planSurgery(page, a.id, `Diagnostic laparoscopy ${RUN.slice(-4)}`);
  pa = await writeProcedureConsent(page, a.id, sa);
  // A second surgery with no consent yet: its New Procedure Consent form is the one the crafted posts start from.
  sa2 = await planSurgery(page, a.id, `Hysteroscopy ${RUN.slice(-4)}`);
});

test("set-up, Phase 4: the front desk records a valuables declaration for A, with an item in custody", async ({ page }) => {
  await signInAs(page, "front_desk");
  va = await recordValuablesDeclaration(
    page,
    a.id,
    [{ type: "cash", description: "Rs 500 in notes", disposition: "hospital_custody" }],
    { signer: "patient", name: a.name, witness: "Lakshmi Narayanan" }
  );
});

test("set-up, Phase 7: the front desk records a report delivery preference for A", async ({ page }) => {
  await signInAs(page, "front_desk");
  rd = await recordReportDelivery(page, a.id, { scope: "all", signer: "patient", name: a.name });
});

for (const role of ["lab", "radiology", "pharmacy", "billing", "insurance"] as const) {
  // Phase 5 (OD-12, owner 31 Oct 2026): pharmacy is shown the tab, with the allergy list and the medication history only.
  const allergiesOnly = role === "pharmacy";
  test(`${role}: ${allergiesOnly ? "Consents & History with allergies and medications only" : "no Consents & History tab"}, and no consent, printed form or New General Consent by address`, async ({ browser }) => {
    const page = await as(browser, role);
    await page.goto(`/patients/${a.id}`);
    await pageShown(page);
    const tabs = page.getByRole("navigation", { name: "Patient record" });
    await expect(tabs.getByRole("link", { name: /^Consents & History/ })).toHaveCount(allergiesOnly ? 1 : 0);

    await page.goto(`/patients/${a.id}?tab=consents`);
    await pageShown(page);
    await expect(tabs.locator('[aria-current="page"]')).toHaveText(allergiesOnly ? /^Consents & History/ : /^Overview/);
    if (allergiesOnly) {
      await expect(page.getByRole("heading", { name: "Allergies", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Current & Past Medications" })).toBeVisible();
      await expect(page.getByRole("heading", { name: /^(Procedure Consents|Valuables|Report Delivery)$/ })).toHaveCount(0);
    }
    await expect(page.getByRole("heading", { name: "General Consent" })).toHaveCount(0);
    await expect(page.locator("[data-current-consent], [data-general-consents]")).toHaveCount(0);

    // OD-12b: the History tab (the record's corrections) is not shown to the lab,
    // radiology, billing or insurance desks; pharmacy keeps it, without consent entries.
    const keepsHistory = role === "pharmacy";
    await expect(tabs.getByRole("link", { name: /^History/ })).toHaveCount(keepsHistory ? 1 : 0);
    await page.goto(`/patients/${a.id}?tab=history`);
    await pageShown(page);
    await expect(tabs.locator('[aria-current="page"]')).toHaveText(keepsHistory ? /^History/ : /^Overview/);
    if (keepsHistory) await expect(page.getByText(/General consent GC-/)).toHaveCount(0);
    else await expect(page.getByRole("heading", { name: "History", exact: true })).toHaveCount(0);

    for (const path of [
      `/consents/general/${ca}`,
      `/print/consent-general/${ca}`,
      `/patients/${a.id}/consents/general/new`,
      `/consents/procedure/${pa}`,
      `/print/consent-procedure/${pa}`,
      `/patients/${a.id}/consents/procedure/new`,
      `/valuables/${va}`,
      `/print/valuables-receipt/${va}`,
      `/patients/${a.id}/valuables/new`,
      `/report-delivery/${rd}`,
      `/print/report-delivery/${rd}`,
      `/patients/${a.id}/report-delivery/new`,
    ]) {
      await page.goto(path);
      await expect(page.getByText(NO_ACCESS), path).toBeVisible();
      expect(await page.content(), `${path}: no UHID`).not.toContain(a.uhid);
    }
    await page.context().close();
  });
}

for (const role of ["admin", "mrd"] as const) {
  test(`${role}: reads and prints a consent, is offered no form, and cannot open New General Consent`, async ({ browser }) => {
    const page = await as(browser, role);
    await page.goto(`/patients/${a.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator(`[data-current-consent="${ca}"]`)).toBeVisible();
    await expect(page.getByRole("link", { name: "Create General Consent" })).toHaveCount(0);

    await page.goto(`/consents/general/${ca}`);
    await pageShown(page);
    await expect(statusOn(page)).toHaveText("Pending");
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(acceptForm(page)).toHaveCount(0);
    await expect(page.locator('form[data-decision-form], form[data-revoke-form], form[data-reconsent-form]')).toHaveCount(0);

    await page.goto(`/print/consent-general/${ca}`);
    await pageShown(page);
    await expect(page.locator("[data-print-wording]")).toBeVisible();

    await page.goto(`/patients/${a.id}/consents/general/new`);
    await expect(page.getByText(NO_ACCESS)).toBeVisible();

    // The procedure consent (B5): read and printed, with no form.
    await page.goto(`/patients/${a.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator(`[data-procedure-consent-row="${pa}"]`)).toBeVisible();
    await page.goto(`/consents/procedure/${pa}`);
    await pageShown(page);
    await expect(procedureStatusOn(page)).toHaveText("Pending");
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(page.locator("form[data-sign-form], form[data-decision-form], form[data-revoke-form]")).toHaveCount(0);
    await page.goto(`/print/consent-procedure/${pa}`);
    await pageShown(page);
    await expect(page.locator("[data-print-explanation]")).toBeVisible();
    await page.goto(`/patients/${a.id}/consents/procedure/new?surgery=${sa}`);
    await expect(page.getByText(NO_ACCESS)).toBeVisible();

    // The valuables declaration (Phase 4, B5): read and printed, with no form.
    await page.goto(`/patients/${a.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator(`[data-valuables-row="${va}"]`)).toBeVisible();
    await expect(page.getByRole("link", { name: "Record Valuables" })).toHaveCount(0);
    await page.goto(`/valuables/${va}`);
    await pageShown(page);
    await expect(valuablesStatusOn(page)).toHaveText("Recorded");
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(page.locator("form[data-return-form], form[data-void-form]")).toHaveCount(0);
    await page.goto(`/print/valuables-receipt/${va}`);
    await pageShown(page);
    await expect(page.locator("[data-print-items]")).toContainText("Rs 500 in notes");
    await page.goto(`/patients/${a.id}/valuables/new`);
    await expect(page.getByText(NO_ACCESS)).toBeVisible();

    // The report delivery consent (Phase 7, B5): read and printed, with no form.
    await page.goto(`/patients/${a.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator(`[data-report-delivery-row="${rd}"]`)).toBeVisible();
    await expect(page.getByRole("link", { name: "Record Preference" })).toHaveCount(0);
    await page.goto(`/report-delivery/${rd}`);
    await pageShown(page);
    await expect(deliveryStatusOn(page)).toHaveText("Active");
    await expect(page.locator("[data-read-only-notice]")).toBeVisible();
    await expect(page.locator("form[data-revoke-delivery-form]")).toHaveCount(0);
    await page.goto(`/print/report-delivery/${rd}`);
    await pageShown(page);
    await expect(page.locator("[data-print-delivery-methods]")).toContainText("Collect in person");
    await page.goto(`/patients/${a.id}/report-delivery/new`);
    await expect(page.getByText(NO_ACCESS)).toBeVisible();
    await page.context().close();
  });
}

test("front desk: records the general consent, and sees no procedure consent anywhere (B5)", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${a.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator(`[data-current-consent="${ca}"]`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Procedure Consents" })).toHaveCount(0);
  await expect(page.locator("[data-procedure-consent-row]")).toHaveCount(0);
  await page.goto(`/surgeries/${sa}`);
  await pageShown(page);
  await expect(page.locator("[data-surgery-consent]"), "no Consent panel on the surgery").toHaveCount(0);
  for (const path of [`/consents/procedure/${pa}`, `/print/consent-procedure/${pa}`, `/patients/${a.id}/consents/procedure/new?surgery=${sa}`]) {
    await page.goto(path);
    await expect(page.getByText(NO_ACCESS), path).toBeVisible();
  }
});

test("procedure consent: a nurse and the administrator cannot sign or write one; their crafted posts write nothing", async ({ browser, page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/consents/procedure/${pa}`);
  await pageShown(page);
  const signForm = page.locator("form[data-sign-form]");
  await signForm.locator('input[name="explainedByMe"]').check();
  const signing = await fieldsOf(signForm);
  const writing = await fieldsOf(await fillProcedureConsent(page, a.id, sa2));

  const nurse = await as(browser, "nurse");
  await nurse.goto(`/consents/procedure/${pa}`);
  await pageShown(nurse);
  await expect(nurse.locator("form[data-sign-form]")).toHaveCount(0);
  await expect(nurse.locator("[data-awaiting-doctor]")).toBeVisible();
  expect((await send(nurse, `/consents/procedure/${pa}`, signing)).flash).toBe("Your role does not allow that action.");
  await nurse.goto(`/patients/${a.id}/consents/procedure/new?surgery=${sa}`);
  await expect(nurse.getByText(NO_ACCESS)).toBeVisible();
  await nurse.context().close();

  const admin = await as(browser, "admin");
  await admin.goto(`/consents/procedure/${pa}`);
  await pageShown(admin);
  expect((await send(admin, `/consents/procedure/${pa}`, signing)).flash).toBe("Your role does not allow that action.");
  expect((await send(admin, `/patients/${a.id}/consents/procedure/new?surgery=${sa2}`, writing)).flash).toBe("Your role does not allow that action.");
  await admin.context().close();

  expect(await procedureEventsOn(page, pa)).toEqual(["created"]);
  await page.goto(`/patients/${a.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-procedure-consent-row]")).toHaveCount(1);
});

test("procedure consent, cross-patient: a form posted for another patient, or another patient's surgery, is refused and writes nothing", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/consents/procedure/${pa}`);
  await pageShown(page);
  const declineForm = page.locator('form[data-decision-form="decline"]');
  await declineForm.locator('textarea[name="declineReason"]').fill("Wishes to think it over");
  const declining = await fieldsOf(declineForm);
  expect((await send(page, `/consents/procedure/${pa}`, withField(declining, "patientId", b.id))).flash).toBe(PROCEDURE_MESSAGES.notFound);
  // A's surgery written for B.
  const writing = await fieldsOf(await fillProcedureConsent(page, a.id, sa2));
  expect((await send(page, `/patients/${b.id}/consents/procedure/new?surgery=${sa2}`, withField(writing, "patientId", b.id))).flash).toBe(
    PROCEDURE_MESSAGES.surgeryNotFound
  );
  // And A's surgery under B's address is not found.
  const res = await page.request.get(`/patients/${b.id}/consents/procedure/new?surgery=${sa}`, { failOnStatusCode: false });
  expect(res.status() === 404 || (await res.text()).includes("NEXT_HTTP_ERROR_FALLBACK;404"), String(res.status())).toBe(true);

  expect(await procedureEventsOn(page, pa)).toEqual(["created"]);
  await expect(procedureStatusOn(page)).toHaveText("Pending");
  await page.goto(`/patients/${b.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-procedure-consent-row]")).toHaveCount(0);
});

test("an unknown consent or printed form is not found", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/consents/general/2147483646", "/print/consent-general/2147483646", "/print/consent-general/abc"]) {
    const res = await page.request.get(path, { failOnStatusCode: false });
    const body = await res.text();
    // Not found: a 404, or (streamed after the shell) Next's not-found marker.
    expect(res.status() === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"), `${path}: ${res.status()}`).toBe(true);
    expect(body, path).not.toMatch(/RFH\/\d{4}\/\d{5}/);
  }
  // A procedure consent (Phase 3), as a doctor: the front desk opens none.
  await signInAs(page, "doctor");
  for (const path of ["/consents/procedure/2147483646", "/print/consent-procedure/2147483646", "/print/consent-procedure/abc"]) {
    const res = await page.request.get(path, { failOnStatusCode: false });
    const body = await res.text();
    expect(res.status() === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"), `${path}: ${res.status()}`).toBe(true);
    expect(body, path).not.toMatch(/RFH\/\d{4}\/\d{5}/);
  }
});

test("the administrator's crafted acceptance is refused and writes nothing (OD-2b)", async ({ browser, page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/consents/general/${cb}`);
  await pageShown(page);
  const fields = await fieldsOf(await fillAcceptance(page, { signer: "patient", name: b.name, witness: "Lakshmi Narayanan" }));

  const admin = await as(browser, "admin");
  await admin.goto(`/consents/general/${cb}`);
  await pageShown(admin);
  const refused = await send(admin, `/consents/general/${cb}`, fields);
  expect(refused.flash).toBe("Your role does not allow that action.");
  await admin.context().close();

  expect(await eventsOn(page, cb)).toEqual(["created"]);
  await expect(statusOn(page)).toHaveText("Pending");
});

test("cross-patient: a consent's form posted for another patient is refused and writes nothing", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/consents/general/${cb}`);
  await pageShown(page);
  const fields = await fieldsOf(await fillAcceptance(page, { signer: "patient", name: b.name, witness: "Lakshmi Narayanan" }));
  const crafted = await send(page, `/consents/general/${cb}`, withField(fields, "patientId", a.id));
  expect(crafted.flash).toBe(CONSENT_MESSAGES.notFound);
  // The same with A's own consent id under B's form: still not B's, still refused.
  const swapped = withField(withField(fields, "consentId", ca), "patientId", b.id);
  expect((await send(page, `/consents/general/${cb}`, swapped)).flash).toBe(CONSENT_MESSAGES.notFound);

  expect(await eventsOn(page, cb)).toEqual(["created"]);
  await expect(statusOn(page)).toHaveText("Pending");
  expect(await eventsOn(page, ca)).toEqual(["created"]);
});

test("valuables: the administrator's and a doctor's crafted posts are refused; a form posted for another patient is refused; nothing is written", async ({ browser, page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/valuables/${va}`);
  await pageShown(page);
  const returnForm = page.locator("form[data-return-form]");
  await returnForm.locator('input[name="returnedTo"]').fill(a.name);
  await returnForm.locator('input[name="attested"]').check();
  const returning = await fieldsOf(returnForm);
  const voidForm = page.locator("form[data-void-form]");
  await voidForm.locator('textarea[name="voidReason"]').fill("Recorded in error");
  const voiding = await fieldsOf(voidForm);

  // Cross-patient (in place of hospital A vs B, OD-1): A's declaration posted as B's.
  expect((await send(page, `/valuables/${va}`, withField(returning, "patientId", b.id))).flash).toBe(VALUABLES_MESSAGES.notFound);
  expect((await send(page, `/valuables/${va}`, withField(voiding, "patientId", b.id))).flash).toBe(VALUABLES_MESSAGES.notFound);

  for (const role of ["admin", "doctor"] as const) {
    const other = await browser.newContext();
    const op = await other.newPage();
    await signInAs(op, role);
    await op.goto(`/valuables/${va}`);
    await pageShown(op);
    await expect(op.locator("form[data-return-form], form[data-void-form]"), role).toHaveCount(0);
    expect((await send(op, `/valuables/${va}`, returning)).flash, `${role} returns`).toBe("Your role does not allow that action.");
    expect((await send(op, `/valuables/${va}`, voiding)).flash, `${role} voids`).toBe("Your role does not allow that action.");
    await op.goto(`/patients/${a.id}/valuables/new`);
    await expect(op.getByText(NO_ACCESS), role).toBeVisible();
    await other.close();
  }

  await page.goto(`/valuables/${va}`);
  await pageShown(page);
  await expect(valuablesStatusOn(page)).toHaveText("Recorded");
  await expect(page.locator("[data-valuables-item]").first()).toHaveAttribute("data-item-state", "hospital_custody");
  expect(await valuablesHistoryOn(page, va)).toEqual(["Created"]);
  await page.goto(`/patients/${b.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-valuables-row]")).toHaveCount(0);
});

test("valuables: an unknown declaration or receipt is not found", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/valuables/2147483646", "/print/valuables-receipt/2147483646", "/print/valuables-receipt/abc"]) {
    const res = await page.request.get(path, { failOnStatusCode: false });
    const body = await res.text();
    expect(res.status() === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"), `${path}: ${res.status()}`).toBe(true);
    expect(body, path).not.toMatch(/RFH\/\d{4}\/\d{5}/);
  }
});

test("report delivery: the administrator's and a nurse's crafted posts are refused; a revocation posted for another patient is refused; nothing is written", async ({ browser, page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/report-delivery/${rd}`);
  await pageShown(page);
  const revokeForm = page.locator("form[data-revoke-delivery-form]");
  await revokeForm.locator('textarea[name="revokeReason"]').fill("Asked by the patient");
  const revoking = await fieldsOf(revokeForm);
  await page.goto(`/patients/${b.id}/report-delivery/new`);
  await pageShown(page);
  const recordForm = page.locator("form[data-report-delivery-form]");
  await recordForm.locator('input[name="signerName"]').fill(b.name);
  await recordForm.locator('input[name="attested"]').check();
  const recording = await fieldsOf(recordForm);

  // Cross-patient (in place of hospital A vs B, OD-1): A's consent revoked as B's.
  expect((await send(page, `/report-delivery/${rd}`, withField(revoking, "patientId", b.id))).flash).toBe(REPORT_DELIVERY_MESSAGES.notFound);

  for (const role of ["admin", "nurse"] as const) {
    const other = await browser.newContext();
    const op = await other.newPage();
    await signInAs(op, role);
    expect((await send(op, `/report-delivery/${rd}`, revoking)).flash, `${role} revokes`).toBe("Your role does not allow that action.");
    expect((await send(op, `/patients/${b.id}/report-delivery/new`, recording)).flash, `${role} records`).toBe("Your role does not allow that action.");
    await other.close();
  }

  await page.goto(`/report-delivery/${rd}`);
  await pageShown(page);
  await expect(deliveryStatusOn(page)).toHaveText("Active");
  expect(await deliveryHistoryOn(page, rd)).toEqual(["Created"]);
  await page.goto(`/patients/${b.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-report-delivery-row]")).toHaveCount(0);
});

test("report delivery: an unknown consent or form is not found", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/report-delivery/2147483646", "/print/report-delivery/2147483646", "/print/report-delivery/abc"]) {
    const res = await page.request.get(path, { failOnStatusCode: false });
    const body = await res.text();
    expect(res.status() === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"), `${path}: ${res.status()}`).toBe(true);
    expect(body, path).not.toMatch(/RFH\/\d{4}\/\d{5}/);
  }
});

// OD-1 (owner, 31 Oct 2026): RF Health is one hospital per deployment; there is
// no hospital entity, so a "hospital A cannot see hospital B's consents" test
// has nothing to run against. Separate hospitals are separate deployments and
// databases. The cross-patient and role tests above stand in for it.
test.skip("hospital A vs hospital B isolation (OD-1: one hospital per deployment; see the cross-patient and role tests)", () => {});
