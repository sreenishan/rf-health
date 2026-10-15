import { expect, test, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";

/**
 * Audited corrections: patient details, a reschedule, a note addendum and a
 * voided-then-reissued bill, each checked on the record's own history and on
 * the administrator's Audit Log.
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

test("appointment: reschedule to a free slot, recorded on its history", async ({ page }) => {
  await asAdmin(page);
  await page.goto(`/appointments?date=${isoIn(1)}`);
  await page.locator('a[href^="/appointments/"][title]').filter({ hasNotText: "Book" }).first().click();
  await page.waitForURL(/\/appointments\/\d+$/);
  await page.locator('input[name="date"]').fill(isoIn(5));
  await page.locator('select[name="slot"]').selectOption("12:45");
  await page.locator('select[name="reason"]').last().selectOption("Patient requested another time");
  await page.getByRole("button", { name: "Move Appointment" }).click();
  await expect(page.getByText(/Appointment moved to/).first()).toBeVisible();
  const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "History" }) });
  await expect(history).toContainText("Rescheduled");
  await expect(history).toContainText("12:45 pm");
});

test("clinical note: a signed addendum appears beneath the unchanged note", async ({ page }) => {
  await asAdmin(page);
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
  await expect(page.getByText(/Signed by Hospital Administrator/).first()).toBeVisible();
});

test("bill: void with a reason, then reissue as a revision", async ({ page }) => {
  await asAdmin(page);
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
