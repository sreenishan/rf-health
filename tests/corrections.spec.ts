import { expect, test, type Page } from "@playwright/test";
import { bookLatestFreeSlot, loginName, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Audited corrections: patient details, a reschedule, a note addendum and a
 * voided-then-reissued bill, each checked on the record's own history and on
 * the administrator's Audit Log. The addendum is the doctor's and the void the
 * billing desk's (D-09: the administrator authors neither).
 *
 * WRITES DATA, like the demo journey: reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

async function asAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /, Administrator$/ }).click();
  await page.waitForURL(/\/dashboard/);
}

function isoIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

test("patient details: edit with a reason, visible on the record's history", async ({ page }) => {
  await asAdmin(page);
  await page.goto("/patients/2");
  await page.getByRole("link", { name: "Edit Details" }).click();
  await page.waitForURL(/\/patients\/2\/edit$/);
  const phone = page.locator('input[name="phone"]');
  const before = await phone.inputValue();
  // Always a real change, even if an earlier run already edited this patient.
  const next = before === "9000012345" ? "9000054321" : "9000012345";
  await phone.fill(next);
  await page.locator('select[name="reason"]').selectOption("Patient provided updated details");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(/\/patients\/2\?tab=history$/);
  const entry = page.locator("li").filter({ hasText: "Registration details corrected" }).first();
  await expect(entry).toContainText("Mobile");
  await expect(entry).toContainText(before);
  await expect(entry).toContainText(next);
  await expect(entry).toContainText("Patient provided updated details");
});

/** A seeded patient (the one the details test edits), booked when tomorrow has no appointment to move. */
const SEEDED_PATIENT = "2";

/**
 * Tomorrow's first appointment still awaiting the patient (Booked or
 * Confirmed: the ones that can be moved), read off the day grid; "" when
 * tomorrow has none. A booked tile links to its appointment and names its
 * status in its title; a free tile links to the booking form.
 */
async function awaitingTomorrow(page: Page): Promise<string> {
  await page.goto(`/appointments?date=${isoIn(1)}`);
  await pageShown(page);
  const tiles = await page
    .locator('a[href^="/appointments/"][title]')
    .evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href") ?? "", title: a.getAttribute("title") ?? "" })));
  const tile = tiles.find((t) => /^\/appointments\/\d+$/.test(t.href) && / · (Booked|Confirmed) · /.test(t.title));
  return tile ? tile.href.split("/").pop()! : "";
}

/** Book the seeded patient tomorrow with the consultant the booking form starts on. The new appointment's id. */
async function bookTomorrow(page: Page): Promise<string> {
  await page.goto(`/appointments/new?date=${isoIn(1)}&patientId=${SEEDED_PATIENT}`);
  await pageShown(page);
  const consultant = page.locator('form input[type="hidden"][name="consultantId"]');
  await expect(consultant, "the booking form starts on a consultant").toHaveCount(1);
  return bookLatestFreeSlot(page, isoIn(1), await consultant.inputValue(), SEEDED_PATIENT, "Review of blood test reports");
}

/** The appointment's consultant, as its Reschedule form starts. */
async function consultantOf(page: Page, appointmentId: string): Promise<string> {
  await page.goto(`/appointments/${appointmentId}`);
  await pageShown(page);
  return page.locator('select[name="consultantId"]').inputValue();
}

/**
 * A slot free with the consultant on `date`, as the booking form shows their
 * day: 12:45 while it is free, else the first free slot. `label` is the time
 * as the screens print it ("12:45 pm"). null when the form is not on that
 * consultant (their specialty takes no new bookings) or has no free slot.
 */
async function freeSlot(page: Page, date: string, consultantId: string): Promise<{ value: string; label: string } | null> {
  await page.goto(`/appointments/new?date=${date}&consultantId=${consultantId}&patientId=${SEEDED_PATIENT}`);
  await pageShown(page);
  const on = page.locator('form input[type="hidden"][name="consultantId"]');
  if ((await on.count()) !== 1 || (await on.inputValue()) !== consultantId) return null;
  const free = page.locator('input[name="slot"]:not([disabled])');
  if ((await free.count()) === 0) return null;
  const preferred = page.locator('input[name="slot"][value="12:45"]:not([disabled])');
  const slot = (await preferred.count()) > 0 ? preferred : free.first();
  const value = (await slot.getAttribute("value")) ?? "";
  const label = (await slot.locator("xpath=..").locator(".tnum").innerText()).trim();
  return { value, label };
}

test("appointment: reschedule to a free slot, recorded on its history", async ({ page }) => {
  await asAdmin(page);
  // Seeded appointments sit on fixed dates, so as the days pass tomorrow can
  // have none to move: the test then books one itself. The slot it moves to,
  // five days ahead with the same consultant, is one their day has free.
  let appointmentId = await awaitingTomorrow(page);
  let slot = appointmentId ? await freeSlot(page, isoIn(5), await consultantOf(page, appointmentId)) : null;
  if (!slot) {
    appointmentId = await bookTomorrow(page);
    expect(appointmentId, "an appointment booked for tomorrow").not.toBe("");
    slot = await freeSlot(page, isoIn(5), await consultantOf(page, appointmentId));
  }
  expect(slot, "a free slot five days ahead with the appointment's consultant").not.toBeNull();

  await page.goto(`/appointments/${appointmentId}`);
  await pageShown(page);
  await page.locator('input[name="date"]').fill(isoIn(5));
  await page.locator('select[name="slot"]').selectOption(slot!.value);
  await page.locator('select[name="reason"]').last().selectOption("Patient requested another time");
  await page.getByRole("button", { name: "Move Appointment" }).click();
  await expect(page.getByText(/Appointment moved to/).first()).toBeVisible();
  const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "History" }) });
  await expect(history).toContainText("Rescheduled");
  await expect(history).toContainText(slot!.label);
});

test("clinical note: a signed addendum appears beneath the unchanged note", async ({ page }) => {
  const doctor = await loginName(page, "doctor");
  await signInAs(page, "doctor");
  await page.goto("/doctor/inpatients");
  await page.getByRole("link", { name: "Open Chart" }).first().click();
  await page.waitForURL(/\/doctor\/inpatients\/\d+$/);
  await page.getByText("Add addendum").first().click();
  const text = "Correction: the drug dose recorded above should read 500 mg twice daily.";
  const already = await page.getByText(text).count();
  await page.locator('textarea[name="text"]').first().fill(text);
  await page.getByRole("button", { name: "Sign Addendum" }).first().click();
  await expect(page.getByText("Addendum signed and added beneath the note.")).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(already + 1);
  await expect(page.getByText(`Signed by ${doctor}`).first()).toBeVisible();
});

test("bill: void with a reason, then reissue as a revision", async ({ page }) => {
  await signInAs(page, "billing");
  await page.goto("/billing/history");
  const bills = await page
    .locator('a[href^="/print/bill/"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")!.split("/").pop()!));

  // The first bill without an insurance claim filed against it.
  let voided: string | undefined;
  for (const id of bills) {
    await page.goto(`/billing/${id}`);
    await pageShown(page);
    if (await page.getByRole("button", { name: "Void Bill" }).count()) {
      voided = id;
      break;
    }
  }
  expect(voided, "a bill without a claim exists").toBeTruthy();
  const voidedPanel = page.getByText(/Voided Bills \(\d+\)/);
  const heading = (await voidedPanel.count()) ? await voidedPanel.textContent() : null;
  const priorVoids = Number(heading?.match(/\((\d+)\)/)?.[1] ?? 0);

  await page.locator('select[name="reason"]').selectOption("Incorrect charges posted");
  await page.getByRole("button", { name: "Void Bill" }).click();
  await expect(page.getByText(/voided\. Correct the charges/)).toBeVisible();
  await expect(page.getByText(`Voided Bills (${priorVoids + 1})`)).toBeVisible();

  await page.getByRole("button", { name: "Generate Final Bill" }).click();
  await page.waitForURL(new RegExp(`/print/bill/${voided}$`));
  await expect(page.getByText(`-R${priorVoids + 1}`).first()).toBeVisible();
});

test("audit log: the administrator sees every correction", async ({ page }) => {
  await asAdmin(page);
  await page.goto("/audit");
  for (const kind of ["Updated", "Rescheduled", "Addendum", "Voided"]) {
    await expect(page.getByRole("table").getByText(kind, { exact: true }).first()).toBeVisible();
  }
  await page.locator('select[name="entity"]').selectOption("bill");
  await page.getByRole("button", { name: "Apply" }).click();
  // Wait for the filtered page itself, not the loading skeleton in between.
  await page.waitForURL(/entity=bill/);
  await expect(page.getByRole("table")).toBeVisible();
  // Only bill records once filtered, every one of them a void or a charge
  // reversed on a voided bill (tests/bill-reversal.spec.ts).
  const rows = page.locator("tbody tr");
  expect(await rows.count()).toBeGreaterThan(0);
  for (const text of await rows.allInnerTexts()) expect(text).toMatch(/Voided|Reversed/);
});
