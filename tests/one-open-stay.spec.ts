import { expect, test, type Page } from "@playwright/test";
import { fillRemainingRequired } from "./support/ui";
import {
  RUN,
  bookLatestFreeSlot,
  bookWalkIn,
  isoDay,
  noteForm,
  openConsultation,
  registerPatient,
  signInAs,
  type NewPatient,
  type Registered,
} from "./support/journey";

/**
 * One open inpatient stay per patient (P0-13: HMIS-011), in the browser.
 *
 * A patient with two visits that were both advised admission (two clinics the
 * same day) used to be admitted twice, into two beds. Now:
 *
 *  1. Admitting the second visit after the first is admitted is refused: from
 *     a form opened before the first admission, nothing is saved, and the desk
 *     is told the ward and bed the patient is in. Opened afterwards, the admit
 *     screen offers no bed at all.
 *  2. The OPD walk-in, appointment arrival and casualty screens warn that the
 *     patient is an inpatient, naming the bed; they do not refuse.
 *  3. No bed is reserved for the other request of an admitted patient: the bed
 *     page does not offer it, and a posted reservation is refused, naming the
 *     bed. A bed reserved for it before the stay opened is shown on its admit
 *     screen, with a Release action.
 *  4. Two front desk sessions admitting the two visits at the same moment
 *     open one stay, not two.
 *
 * Each test that admits registers its own patient (a fresh mobile number per
 * run). WRITES DATA (three patients, six OPD visits, six signed notes, three
 * admissions, one bed reserved and released, up to one appointment per run;
 * the admitted patients stay in their beds): reset the demo afterwards for a
 * clean demo.
 */

test.describe.configure({ mode: "serial" });

type Advised = { patient: Registered; first: string; second: string };

/** The department links on the book-OPD screen, in the order shown. */
async function departments(page: Page, patientId: string): Promise<string[]> {
  await page.goto(`/patients/${patientId}/book-opd`);
  const links = page.locator('a[href*="/book-opd?department="]');
  return (await links.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))).filter(Boolean);
}

/**
 * A new patient with two OPD visits today, in two departments, each advised
 * admission by the doctor. Returns the two encounter ids, first booked first.
 */
async function twoAdvisedVisits(page: Page, p: NewPatient): Promise<Advised> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  const [deptA, deptB] = await departments(page, patient.id);
  expect(deptB, "at least two bookable departments").toBeTruthy();
  await bookWalkIn(page, patient.id, deptA);
  // The second clinic the same day: booked on the desk's confirmation.
  await page.goto(`/patients/${patient.id}/book-opd?department=${encodeURIComponent(deptB)}`);
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/book-opd\?.*confirmSecond=1/);
  await page.getByRole("button", { name: "Book second visit" }).click();
  await page.waitForURL(/\/opd$/);

  await signInAs(page, "doctor");
  const ids: string[] = [];
  for (const dept of [deptA, deptB]) {
    ids.push(await openConsultation(page, patient.uhid, dept));
    await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous fluids.");
    await page.getByRole("button", { name: "Advise Admission" }).click();
    await page.waitForURL(/\/doctor$/);
  }
  return { patient, first: ids[0], second: ids[1] };
}

/** On an open admit form: choose the n-th vacant bed and fill the attendant. Returns the bed number. */
async function fillAdmitForm(page: Page, encounterId: string, nthVacant: number): Promise<string> {
  await page.goto(`/admissions/${encounterId}/admit`);
  const tile = page.locator('label:has(input[name="bedId"])').nth(nthVacant);
  await expect(tile, "a vacant bed to choose").toBeVisible();
  const bedNumber = (await tile.innerText()).split("\n")[0].trim();
  await tile.click();
  await expect(tile.locator('input[name="bedId"]')).toBeChecked();
  await page.locator('input[name="attendantName"]').fill("Murali Krishnan");
  await page.locator('input[name="attendantPhone"]').fill("9840012345");
  // The admission type starts empty and is required (UI-B2-PREFILL): chosen as the old default was.
  await page.locator('select[name="admissionType"]').selectOption("Planned");
  return bedNumber;
}

let first: Advised | undefined;
let admittedBed = "";

test("a second admission for an admitted patient is refused, naming the bed", async ({ page }) => {
  first = await twoAdvisedVisits(page, {
    name: `Saravanan Pillai ${RUN}`,
    age: "61",
    sex: "Male",
    phone: `89${RUN}`,
    address: "33, Gandhi Road, Tambaram, Chennai",
  });

  await signInAs(page, "front_desk");
  // The second visit's admit form, opened while the patient holds no bed yet.
  await fillAdmitForm(page, first.second, 1);

  // Meanwhile, another tab admits the first visit.
  const other = await page.context().newPage();
  admittedBed = await fillAdmitForm(other, first.first, 0);
  await other.getByRole("button", { name: "Confirm Admission" }).click();
  await other.waitForURL(/\/beds\?admitted=\d+/);
  await other.close();

  // The stale form is refused: nothing saved, and the desk is told where the patient is.
  await page.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(new RegExp(`/admissions/${first.second}/admit\\?stay=open$`));
  const refusal = page.locator("[data-open-stay]");
  await expect(refusal).toContainText(`Not admitted: ${first.patient.name} is already admitted`);
  await expect(refusal).toContainText(admittedBed);
  await expect(refusal).toContainText("Nothing was saved and no bed was allotted.");
  await expect(page.getByRole("button", { name: "Confirm Admission" })).toHaveCount(0);

  // Opened afresh, the second visit's admit screen offers no bed.
  await page.goto(`/admissions/${first.second}/admit`);
  await expect(page.locator("[data-open-stay]")).toContainText(admittedBed);
  await expect(page.locator('input[name="bedId"]')).toHaveCount(0);

  // One stay: the banner places the patient in the first bed only.
  await page.goto(`/patients/${first.patient.id}`);
  await expect(page.locator("[data-patient-banner]")).toContainText(admittedBed);
});

test("OPD walk-in, appointment arrival and casualty warn that the patient is admitted, without refusing", async ({ page }) => {
  expect(first, "the patient admitted by the previous test").toBeTruthy();
  const p = first!.patient;
  await signInAs(page, "front_desk");

  await page.goto(`/patients/${p.id}/book-opd`);
  const opd = page.locator("[data-inpatient-warning]");
  await expect(opd).toContainText(`${p.name} is currently admitted`);
  await expect(opd).toContainText(admittedBed);
  await expect(opd.locator("li"), "one open stay").toHaveCount(1);
  // A warning, not a refusal: the booking form is still offered.
  await expect(page.getByRole("button", { name: "Book OPD Visit" }).last()).toBeEnabled();

  await page.goto(`/emergency/new?patientId=${p.id}`);
  await expect(page.locator("[data-inpatient-warning]")).toContainText(admittedBed);
  await expect(page.getByRole("button", { name: "Register Arrival" })).toBeVisible();

  // Today's appointment for the inpatient: its arrival screen warns as well.
  await page.goto(`/patients/${p.id}/book-opd`);
  const consultantId = await page.locator('input[name="consultantId"]:not([disabled])').first().inputValue();
  const appointmentId = await bookLatestFreeSlot(page, isoDay(new Date()), consultantId, p.id, "Review of knee pain");
  test.skip(!appointmentId, "no free slot left today to book an appointment for the arrival check");
  await page.goto(`/appointments/${appointmentId}`);
  await expect(page.locator("[data-inpatient-warning]")).toContainText(admittedBed);
  await expect(page.getByRole("button", { name: /Mark Arrived/ }).last()).toBeVisible();
});

test("no bed is reserved for the admitted patient's other request", async ({ page }) => {
  expect(first, "the patient admitted by the first test").toBeTruthy();
  const { second } = first!;
  await signInAs(page, "front_desk");
  await page.goto("/beds");
  const href = (await page.locator('a[href^="/beds/"][title$=" · Vacant"]').first().getAttribute("href")) ?? "";
  expect(href, "a vacant bed on the board").toMatch(/^\/beds\/\d+$/);
  await page.goto(href);
  const reserve = () => page.locator('form:has(input[name="bedId"])').filter({ hasText: "Reserve for an admission" });
  await expect(reserve()).toBeVisible();

  // The bed page does not offer the request.
  await expect(reserve().locator(`option[value="${second}"]`)).toHaveCount(0);

  // Posted anyway (a bed page opened before the first admission): refused, naming the bed.
  await reserve().evaluate((f, id) => {
    const form = f as HTMLFormElement;
    form.querySelector('[name="encounterId"]')?.remove();
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "encounterId";
    input.value = id;
    form.appendChild(input);
    form.noValidate = true;
    form.requestSubmit();
  }, second);
  const refusal = page.getByText(/^Not reserved\. This patient is already admitted/).first();
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText(admittedBed);
  await expect(page.getByText("Bed reserved for this admission.")).toHaveCount(0);

  // The bed is still vacant, and nothing is held for the request.
  await page.goto(href);
  await expect(reserve()).toBeVisible();
  await page.goto(`/admissions/${second}/admit`);
  await expect(page.locator("[data-open-stay]")).toBeVisible();
  await expect(page.locator("[data-held-bed]")).toHaveCount(0);
});

test("a bed reserved before the other stay opened is shown on the blocked request and can be released", async ({ page }) => {
  const advised = await twoAdvisedVisits(page, {
    name: `Meenakshi Raman ${RUN}`,
    age: "57",
    sex: "Female",
    phone: `80${RUN}`,
    address: "21, Ranganathan Street, T. Nagar, Chennai",
  });

  await signInAs(page, "front_desk");
  // A bed held for the second visit while the patient is in no bed yet.
  const heldBed = await fillAdmitForm(page, advised.second, 1);
  await page.getByRole("button", { name: "Reserve Selected Bed" }).click();
  await expect(page.getByText("Bed reserved for this admission.").first()).toBeVisible();

  // Then the first visit is admitted.
  await fillAdmitForm(page, advised.first, 0);
  await page.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+/);

  // The second request is blocked, and says which bed it still holds.
  await page.goto(`/admissions/${advised.second}/admit`);
  await expect(page.locator("[data-open-stay]")).toBeVisible();
  const held = page.locator("[data-held-bed]");
  await expect(held).toHaveCount(1);
  await expect(held).toContainText(`${heldBed} is still reserved for this request`);

  await page.getByRole("button", { name: `Release ${heldBed}` }).click();
  await expect(page.getByText("Reservation released. The bed is vacant.").first()).toBeVisible();
  await page.goto(`/admissions/${advised.second}/admit`);
  await expect(page.locator("[data-open-stay]")).toBeVisible();
  await expect(page.locator("[data-held-bed]")).toHaveCount(0);
});

test("two desks admitting the patient's two visits at the same moment open one stay", async ({ page, browser }, testInfo) => {
  const advised = await twoAdvisedVisits(page, {
    name: `Kalaivani Sekar ${RUN}`,
    age: "49",
    sex: "Female",
    phone: `88${RUN}`,
    address: "8, Pillaiyar Koil Street, Saidapet, Chennai",
  });

  // Two sessions, as two clerks at two counters.
  const sessions = await Promise.all(
    [0, 1].map(async () => (await browser.newContext({ baseURL: testInfo.project.use.baseURL })).newPage())
  );
  try {
    for (const s of sessions) await signInAs(s, "front_desk");
    await fillAdmitForm(sessions[0], advised.first, 0);
    await fillAdmitForm(sessions[1], advised.second, 1);

    await Promise.all(sessions.map((s) => s.getByRole("button", { name: "Confirm Admission" }).click()));
    const outcomes = await Promise.all(
      sessions.map(async (s) => {
        await s.waitForURL(/\/beds\?admitted=\d+|\/admit\?stay=open$/);
        return s.url().includes("/beds?admitted=") ? "admitted" : "refused";
      })
    );
    expect([...outcomes].sort(), "one admitted, one refused").toEqual(["admitted", "refused"]);
    const refused = sessions[outcomes.indexOf("refused")];
    await expect(refused.locator("[data-open-stay]")).toContainText("Not admitted:");
    await expect(refused.locator("[data-open-stay]")).toContainText("Nothing was saved and no bed was allotted.");
  } finally {
    for (const s of sessions) await s.context().close();
  }

  // The invariant: the patient has exactly one open stay.
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${advised.patient.id}/book-opd`);
  await expect(page.locator("[data-inpatient-warning] li"), "exactly one open stay").toHaveCount(1);
});
