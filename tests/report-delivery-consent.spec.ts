import { expect, test, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import {
  APPROVED_DELIVERY_METHODS,
  DELIVERY_METHODS,
  DELIVERY_RECORDED_LINE,
  DELIVERY_WATERMARK,
  DRAFT_MARK,
  NOT_AVAILABLE_YET,
  REPORT_DELIVERY_CONSENT,
  REPORT_DELIVERY_MESSAGES,
  canRevokeDelivery,
  freeScopes,
  isDraftWording,
  reportDeliveryNo,
  scopeCovers,
  scopesOverlap,
  signingTimeValue,
  validateDeliveryRevocation,
  validateReportDelivery,
  type ReportDeliveryInput,
} from "../src/lib/consents";
import { REPORT_DELIVERY_PRINT_ROLES, REPORT_DELIVERY_VIEW_ROLES, canAccess, consentTabSections, type Role } from "../src/lib/access";
import { canAct } from "../src/lib/action-roles";
import { RUN, bookWalkIn, openConsultation, orderInvestigation, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown } from "./support/ui";
import {
  deliveryHistoryOn,
  deliveryStatusOn,
  fieldsOf,
  fillReportDelivery,
  recordReportDelivery,
  send,
  withField,
} from "./support/consent";

/**
 * Report delivery consent (Phase 7 of the consents plan; OD-6, OD-7, B5, B9,
 * owner approval of 31 Oct 2026, "approve all recommendations"). The
 * patient's choice is recorded only: collect in person is the one method in
 * use, and SMS, email and a patient portal are shown as not available yet.
 * Nothing is sent anywhere. Synthetic patients only, registered by this spec.
 *
 *  Rules (no browser): the draft wording and its version; only approved
 *  methods pass, whatever is posted; scopes ("all" covers both kinds); a
 *  minor's choice is signed by a guardian; the roles of B5.
 *
 *  1. The front desk records a preference for laboratory reports: the form
 *     offers collect in person only, shows the other three as not available
 *     yet, and shows the registered mobile, which is kept with it. The same
 *     form sent twice records one. The screen says "Preference recorded –
 *     reports are handed over in person".
 *  2. A crafted post with each unapproved method is refused and writes
 *     nothing; so is an unknown method, and a second preference covering the
 *     same reports. Imaging is then recorded; every kind is covered.
 *  3. The printed form lists every method (three "Not available yet"), the
 *     draft wording and the lines to sign; opening it logs nothing, the Print
 *     button logs one print.
 *  4. The laboratory and radiology see the method, and nothing else of it, on
 *     the order's own screen.
 *  5. A nurse reads it only; a doctor revokes it with the reason (refused
 *     without one); it then prints REVOKED and the laboratory sees no
 *     preference.
 *  6. A minor's preference is signed by a guardian.
 *
 * WRITES DATA: two patients, one OPD visit with a lab and an imaging order,
 * four report delivery consents. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const ADDRESS = "No. 22, Anna Nagar, Tiruchirappalli 620017";
const DEPARTMENT = "General Medicine";
let p: Registered;
let m: Registered;
let phone = "";
let lab = "";
let imaging = "";
let rdLab = "";
let rdImaging = "";

async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/report-delivery/${id}`);
  await pageShown(page);
}

/* ── Rules ──────────────────────────────────────────────────────────────── */

test.describe("rules", () => {
  const now = new Date("2026-10-31T10:00:00+05:30");
  const input = (over: Partial<ReportDeliveryInput> = {}): ReportDeliveryInput => ({
    version: REPORT_DELIVERY_CONSENT.version,
    scope: "lab",
    method: "collect_in_person",
    signerType: "patient",
    signerName: "Meena Sundaram",
    guardianRelationship: "",
    guardianReason: "",
    cannotConsent: "",
    signedAt: signingTimeValue(new Date(now.getTime() - 10 * 60_000)),
    attested: "on",
    ...over,
  });

  test("the wording is a marked draft with its version (OD-19)", () => {
    expect(REPORT_DELIVERY_CONSENT.version).toBe("report-delivery-v1-draft");
    expect(REPORT_DELIVERY_CONSENT.text.startsWith(DRAFT_MARK)).toBe(true);
    expect(isDraftWording(REPORT_DELIVERY_CONSENT.text)).toBe(true);
    for (const t of [REPORT_DELIVERY_CONSENT.text, DELIVERY_RECORDED_LINE, ...Object.values(REPORT_DELIVERY_MESSAGES)]) expect(t).not.toContain("—");
    expect(DELIVERY_RECORDED_LINE).toBe("Preference recorded – reports are handed over in person");
    expect(reportDeliveryNo(7)).toBe("RD-000007");
  });

  test("OD-6: collect in person is the only approved method; every other is refused whatever is posted", () => {
    expect([...APPROVED_DELIVERY_METHODS]).toEqual(["collect_in_person"]);
    expect(DELIVERY_METHODS).toHaveLength(4);
    const ok = validateReportDelivery(input(), { patientAge: 40, now });
    expect(ok.ok && ok.value).toMatchObject({ scope: "lab", method: "collect_in_person", signerType: "patient" });
    for (const method of DELIVERY_METHODS.filter((x) => x !== "collect_in_person")) {
      const r = validateReportDelivery(input({ method }), { patientAge: 40, now });
      expect(r.ok, method).toBe(false);
      if (!r.ok) expect(r.errors.method, method).toBe(REPORT_DELIVERY_MESSAGES.methodNotAvailable);
    }
    for (const method of ["", "fax", "Collect_in_person"]) {
      const r = validateReportDelivery(input({ method }), { patientAge: 40, now });
      expect(r.ok, method).toBe(false);
      if (!r.ok) expect(r.errors.method).toBe("Choose how the reports are to be handed over.");
    }
  });

  test("the version, the scope, the signer, the time and the attestation are checked", () => {
    const err = (over: Partial<ReportDeliveryInput>, age = 40) => {
      const r = validateReportDelivery(input(over), { patientAge: age, now });
      return r.ok ? {} : r.errors;
    };
    expect(err({ version: "report-delivery-v0" }).version).toMatch(/wording has changed/);
    expect(err({ scope: "pharmacy" }).scope).toBe("Choose which reports this covers.");
    expect(err({ signerName: "" }).signerName).toBe("Enter the name of the person who signed.");
    expect(err({}, 15).signerType).toBe("The patient's recorded age is 15. Under 18, a guardian signs.");
    expect(err({ cannotConsent: "on" }).signerType).toBe("The patient is marked as unable to consent. A guardian signs.");
    expect(err({ signerType: "guardian" }, 15).guardianRelationship).toBe("Enter the guardian's relationship to the patient.");
    expect(err({ signerType: "guardian", guardianRelationship: "Mother", guardianReason: "minor" }, 15)).toEqual({});
    expect(err({ signerType: "guardian", guardianRelationship: "Son", guardianReason: "minor" }, 40).guardianReason).toMatch(/not a minor/);
    expect(err({ signedAt: signingTimeValue(new Date(now.getTime() + 60 * 60_000)) }).signedAt).toBe("The signing time cannot be in the future.");
    expect(err({ signedAt: signingTimeValue(new Date(now.getTime() - 3 * 86_400_000)) }).signedAt).toMatch(/more than a day ago/);
    expect(err({ attested: "" }).attested).toBe("Confirm that the form was signed in your presence.");
    expect(validateDeliveryRevocation({ reason: "" }).ok).toBe(false);
    expect(validateDeliveryRevocation({ reason: "Patient asked" }).ok).toBe(true);
    expect(canRevokeDelivery({ status: "active" })).toBe(true);
    expect(canRevokeDelivery({ status: "revoked" })).toBe(false);
  });

  test("scopes: all covers laboratory and imaging; one active consent per kind of report", () => {
    expect(scopesOverlap("lab", "lab")).toBe(true);
    expect(scopesOverlap("lab", "radiology")).toBe(false);
    expect(scopesOverlap("all", "radiology")).toBe(true);
    expect(scopeCovers("all", "lab")).toBe(true);
    expect(scopeCovers("radiology", "lab")).toBe(false);
    expect(freeScopes([])).toEqual(["lab", "radiology", "all"]);
    expect(freeScopes(["lab"])).toEqual(["radiology"]);
    expect(freeScopes(["lab", "radiology"])).toEqual([]);
    expect(freeScopes(["all"])).toEqual([]);
  });

  test("B5: who records, revokes, views and prints it; the tab section", () => {
    const all: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];
    expect([...REPORT_DELIVERY_VIEW_ROLES]).toEqual(["front_desk", "doctor", "nurse", "mrd", "admin"]);
    expect([...REPORT_DELIVERY_PRINT_ROLES]).toEqual(["front_desk", "doctor", "nurse", "mrd", "admin"]);
    for (const role of all) {
      const records = role === "front_desk" || role === "doctor";
      expect(canAct(role, "recordReportDeliveryConsent"), role).toBe(records);
      expect(canAct(role, "revokeReportDeliveryConsent"), role).toBe(records);
      expect(canAccess(role, "/patients/1/report-delivery/new"), role).toBe(records);
      const views = (REPORT_DELIVERY_VIEW_ROLES as readonly string[]).includes(role);
      expect(canAccess(role, "/report-delivery/1"), role).toBe(views);
      expect(canAccess(role, "/print/report-delivery/1"), role).toBe(views);
      expect(consentTabSections(role).reportDelivery, role).toBe(views);
    }
  });
});

/* ── End to end ─────────────────────────────────────────────────────────── */

test("set-up: an adult with a visit, a lab and an imaging order, and a minor; both synthetic", async ({ page }) => {
  await signInAs(page, "front_desk");
  phone = `86${RUN}`;
  p = await registerPatient(page, { name: `Meena Sundaram ${RUN.slice(-4)}`, age: "52", sex: "Female", phone, address: ADDRESS });
  m = await registerPatient(page, { name: `Arjun Prakash ${RUN.slice(-4)}`, age: "15", sex: "Male", phone: `85${RUN}`, address: ADDRESS });
  await bookWalkIn(page, p.id, DEPARTMENT);
  await signInAs(page, "doctor");
  await openConsultation(page, p.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", null);
  await orderInvestigation(page, "imaging", /^X-Ray Chest/, `Cough for two weeks (${RUN})`);

  await signInAs(page, "lab");
  await page.goto("/lab");
  await pageShown(page);
  lab = (await page.getByRole("row").filter({ hasText: p.uhid }).first().locator('input[name="labOrderId"]').getAttribute("value")) ?? "";
  expect(lab).not.toBe("");
  await signInAs(page, "radiology");
  await page.goto("/radiology");
  await pageShown(page);
  imaging = (await page.getByRole("row").filter({ hasText: p.uhid }).first().locator('input[name="orderId"]').getAttribute("value")) ?? "";
  expect(imaging).not.toBe("");
});

test("1: collect in person only; the other methods shown as not available yet; the registered mobile kept; sent twice, recorded once", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.getByRole("heading", { name: "Report Delivery", exact: true })).toBeVisible();
  await expect(page.getByText("No report delivery preference recorded")).toBeVisible();
  await page.getByRole("link", { name: "Record Preference" }).first().click();
  await page.waitForURL(new RegExp(`/patients/${p.id}/report-delivery/new$`));
  await pageShown(page);

  await expect(page.locator("[data-draft-wording]").first()).toContainText(DRAFT_MARK);
  await expect(page.locator("[data-report-delivery-wording]")).toContainText(REPORT_DELIVERY_CONSENT.version);
  await expect(page.locator("[data-delivery-method]")).toHaveCount(4);
  const inPerson = page.locator('[data-delivery-method="collect_in_person"]');
  await expect(inPerson).toHaveAttribute("data-available", "true");
  await expect(inPerson.locator('input[name="method"]')).toBeChecked();
  await expect(inPerson.locator('input[name="method"]')).toBeEnabled();
  for (const method of ["registered_mobile_sms_link", "registered_email", "patient_portal"]) {
    const tile = page.locator(`[data-delivery-method="${method}"]`);
    await expect(tile, method).toHaveAttribute("data-available", "false");
    await expect(tile, method).toContainText(NOT_AVAILABLE_YET);
    await expect(tile.locator('input[name="method"]'), method).toBeDisabled();
  }
  await expect(page.locator("[data-registered-mobile]")).toHaveText(phone);
  await expect(page.locator('input[name="phone"], input[name="contact"], input[type="tel"], input[type="email"]')).toHaveCount(0);

  const form = await fillReportDelivery(page, p.id, { scope: "lab", signer: "patient", name: p.name });
  const fields = await fieldsOf(form);
  expect(fields.filter(([k]) => k === "method").map(([, v]) => v), "only the approved method is posted").toEqual(["collect_in_person"]);
  await form.getByRole("button", { name: "Record Preference" }).click();
  await page.waitForURL(/\/report-delivery\/\d+$/);
  await pageShown(page);
  rdLab = /\/report-delivery\/(\d+)$/.exec(page.url())![1];
  await expect(page.getByText(REPORT_DELIVERY_MESSAGES.recorded)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `Report Delivery Consent ${reportDeliveryNo(Number(rdLab))}` })).toBeVisible();
  await expect(deliveryStatusOn(page)).toHaveText("Active");
  await expect(page.locator("[data-delivery-recorded-line]")).toHaveText(`${DELIVERY_RECORDED_LINE}.`);
  const facts = page.locator("[data-report-delivery-facts]");
  await expect(facts).toContainText("Laboratory reports");
  await expect(facts.locator("[data-report-delivery-method]")).toHaveText("Collect in person");
  await expect(facts).toContainText(phone);
  await expect(facts).toContainText(`${p.name} (Patient)`);
  await expect(facts).toContainText("Until revoked");
  await expect(page.locator("form[data-revoke-delivery-form]"), "the front desk revokes (B5)").toHaveCount(1);

  // The same form sent again, as it stood: one consent, not two.
  expect((await send(page, `/patients/${p.id}/report-delivery/new`, fields)).flash).toBe(ALREADY_SENT);
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-report-delivery-row]")).toHaveCount(1);
  await expect(page.locator(`[data-report-delivery-row="${rdLab}"]`)).toContainText("Collect in person");
  await expect(page.locator("[data-delivery-recorded-line]")).toBeVisible();
  expect(await deliveryHistoryOn(page, rdLab)).toEqual(["Created"]);
});

test("2: a crafted post with a method not available yet, an unknown method or reports already covered is refused and writes nothing", async ({ page }) => {
  await signInAs(page, "doctor");
  const form = await fillReportDelivery(page, p.id, { scope: "radiology", signer: "patient", name: p.name });
  await expect(form.locator('[data-delivery-scope="lab"] input'), "laboratory reports are covered already").toBeDisabled();
  await expect(form.locator('[data-delivery-scope="all"] input'), "all reports overlaps them").toBeDisabled();
  const fields = await fieldsOf(form);
  const path = `/patients/${p.id}/report-delivery/new`;
  for (const method of ["registered_mobile_sms_link", "registered_email", "patient_portal"]) {
    expect((await send(page, path, withField(fields, "method", method))).flash, method).toBe(REPORT_DELIVERY_MESSAGES.methodNotAvailable);
  }
  expect((await send(page, path, withField(fields, "method", "fax"))).flash).toBe("Not recorded. Choose how the reports are to be handed over.");
  // A second preference over the laboratory reports, directly or through "all".
  for (const scope of ["lab", "all"]) {
    expect((await send(page, path, withField(fields, "scope", scope))).flash, scope).toBe(REPORT_DELIVERY_MESSAGES.scopeOnFile);
  }
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-report-delivery-row]"), "nothing was written").toHaveCount(1);

  // Imaging, by a doctor (B5), is recorded; then every kind of report is covered.
  const imagingForm = await fillReportDelivery(page, p.id, { scope: "radiology", signer: "patient", name: p.name });
  await imagingForm.getByRole("button", { name: "Record Preference" }).click();
  await page.waitForURL(/\/report-delivery\/\d+$/);
  await pageShown(page);
  rdImaging = /\/report-delivery\/(\d+)$/.exec(page.url())![1];
  await expect(page.locator("[data-report-delivery-facts]")).toContainText("Imaging reports");
  await page.goto(path);
  await pageShown(page);
  await expect(page.locator("form[data-report-delivery-form]")).toHaveCount(0);
  // Both active preferences are named (newest first) as the ones to revoke.
  const onFile = page.locator("[data-delivery-on-file]");
  await expect(onFile).toContainText(`Revoke ${reportDeliveryNo(Number(rdImaging))} or ${reportDeliveryNo(Number(rdLab))} first`);
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-report-delivery-row]")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Record Preference" }), "nothing left to record").toHaveCount(0);
});

test("3: the printed form lists every method, the draft wording and the lines to sign; only the Print button logs a print", async ({ page, context }) => {
  await signInAs(page, "front_desk");
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/print/report-delivery/${rdLab}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]"), "an active consent prints clean").toHaveCount(0);
  const methods = page.locator("[data-print-delivery-methods]");
  await expect(methods).toContainText("Collect in person");
  await expect(methods.getByText(`(${NOT_AVAILABLE_YET})`)).toHaveCount(3);
  await expect(methods).toContainText(DELIVERY_RECORDED_LINE);
  await expect(page.locator("[data-print-delivery-scope]")).toContainText("Laboratory reports");
  await expect(page.locator("[data-print-wording]")).toContainText(DRAFT_MARK);
  await expect(page.getByText(REPORT_DELIVERY_CONSENT.version).first()).toBeVisible();
  for (const caption of ["Signature of patient or guardian", "Name of the person signing", "Staff name", "Date and time of signing"]) {
    await expect(page.locator(`[data-signature-line="${caption}"]`), caption).toHaveCount(1);
  }
  await expect(page.locator('[data-signature-line="Name of the person signing"]')).toContainText(p.name);
  await page.reload();
  await pageShown(page);

  const other = await context.newPage();
  expect(await deliveryHistoryOn(other, rdLab), "opening and refreshing it logged nothing").toEqual(["Created"]);
  await page.getByRole("button", { name: "Print" }).click();
  await expect.poll(() => deliveryHistoryOn(other, rdLab), { timeout: 20_000 }).toEqual(["Printed", "Created"]);
  await other.close();
});

test("4: the laboratory and radiology see the method only, on the order's own screen", async ({ browser }) => {
  for (const [role, path, active] of [
    ["lab", `/lab/results/${lab}`, rdLab],
    ["radiology", `/radiology/report/${imaging}`, rdImaging],
  ] as const) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signInAs(page, role);
    await page.goto(path);
    await pageShown(page);
    await expect(page.locator("[data-report-delivery]"), role).toHaveAttribute("data-report-delivery", "collect_in_person");
    await expect(page.locator("[data-report-delivery]"), role).toHaveText("Collect in person");
    // The method only: no consent number, signature or link to it.
    await expect(page.getByText(reportDeliveryNo(Number(active)))).toHaveCount(0);
    await expect(page.locator('a[href^="/report-delivery/"]')).toHaveCount(0);
    await page.goto(`/report-delivery/${active}`);
    await expect(page.getByText("No access to this screen"), role).toBeVisible();
    await ctx.close();
  }
});

test("5: a nurse reads it only; a doctor revokes it with the reason; it then prints REVOKED and the laboratory sees no preference", async ({ browser, page }) => {
  const ctx = await browser.newContext();
  const nurse = await ctx.newPage();
  await signInAs(nurse, "nurse");
  await open(nurse, rdLab);
  await expect(nurse.locator("[data-read-only-notice]")).toBeVisible();
  await expect(nurse.locator("form[data-revoke-delivery-form]")).toHaveCount(0);
  await nurse.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(nurse);
  await expect(nurse.locator(`[data-report-delivery-row="${rdLab}"]`)).toBeVisible();
  await expect(nurse.getByRole("link", { name: "Record Preference" })).toHaveCount(0);
  await nurse.goto(`/patients/${p.id}/report-delivery/new`);
  await expect(nurse.getByText("No access to this screen")).toBeVisible();
  await ctx.close();

  await signInAs(page, "doctor");
  await open(page, rdLab);
  const form = page.locator("form[data-revoke-delivery-form]");
  const empty = await fieldsOf(form);
  expect((await send(page, `/report-delivery/${rdLab}`, empty)).flash).toBe("Not revoked. Give the reason the consent is revoked.");
  await form.locator('textarea[name="revokeReason"]').fill("Patient will send her son to collect the reports instead");
  await form.getByRole("button", { name: "Revoke Consent" }).click();
  await expect(page.getByText(REPORT_DELIVERY_MESSAGES.revoked)).toBeVisible();
  await expect(deliveryStatusOn(page)).toHaveText("Revoked");
  await expect(page.locator("[data-delivery-recorded-line]")).toHaveCount(0);
  await expect(page.locator("[data-report-delivery-facts]")).toContainText("Patient will send her son to collect the reports instead");
  await expect(page.locator("form[data-revoke-delivery-form]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Record New Preference" })).toBeVisible();
  // Sent again as it stood: the token is spent, nothing changes.
  expect((await send(page, `/report-delivery/${rdLab}`, withField(empty, "revokeReason", "again"))).flash).toBe(ALREADY_SENT);
  expect(await deliveryHistoryOn(page, rdLab)).toEqual(["Revoked", "Printed", "Created"]);

  await page.goto(`/print/report-delivery/${rdLab}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", DELIVERY_WATERMARK.revoked!);
  await expect(page.locator("[data-print-recorded]")).toContainText("Patient will send her son");

  const labCtx = await browser.newContext();
  const labPage = await labCtx.newPage();
  await signInAs(labPage, "lab");
  await labPage.goto(`/lab/results/${lab}`);
  await pageShown(labPage);
  await expect(labPage.locator("[data-report-delivery]")).toHaveAttribute("data-report-delivery", "none");
  await expect(labPage.locator("[data-report-delivery]")).toHaveText("No preference recorded: hand over in person");
  await labCtx.close();
});

test("6: a minor's preference is signed by a guardian, not the patient", async ({ page }) => {
  await signInAs(page, "front_desk");
  const byPatient = await fillReportDelivery(page, m.id, { scope: "all", signer: "patient", name: m.name });
  await byPatient.getByRole("button", { name: "Record Preference" }).click();
  await expect(page.getByText("Not recorded. The patient's recorded age is 15. Under 18, a guardian signs.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/patients/${m.id}/report-delivery/new$`));

  const id = await recordReportDelivery(page, m.id, { scope: "all", signer: "guardian", name: "Prakash Raman", relationship: "Father", reason: "minor" });
  const facts = page.locator("[data-report-delivery-facts]");
  await expect(facts).toContainText("Prakash Raman (Guardian)");
  await expect(facts).toContainText("Father");
  await expect(facts).toContainText("Minor (under 18)");
  await expect(facts).toContainText("All reports (laboratory and imaging)");
  expect(await deliveryHistoryOn(page, id)).toEqual(["Created"]);
});
