import { expect, test } from "@playwright/test";
import { loginAs, pageShown, panel, switchRole } from "./support/ui";
import { RUN, registerPatient } from "./support/journey";

/**
 * Follow-up management, end to end: the front desk opens an OPD visit, the
 * doctor records a follow-up on that consultation, it appears on /follow-ups,
 * the front desk books it from there, a second booking of the same follow-up
 * (from a tab opened before the first) is refused with nothing booked, and the
 * appointment and the follow-up both read Booked.
 *
 * Needs /follow-ups in the doctor's and the front desk's menus (NAV_BY_ROLE).
 *
 * WRITES DATA, like the demo journey: one OPD visit, one follow-up and one
 * appointment per run. Reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const INSTRUCTIONS = "Review in the clinic with the reports of this visit.";

test("a follow-up is recorded, listed, booked once, and a second booking is refused", async ({ page }) => {
  let uhid = "";
  let followUpId = "";
  let appointmentId = "";

  await test.step("front desk opens an OPD visit for a registered patient", async () => {
    await loginAs(page, /, Front Desk$/, /\/opd$/);
    // A fresh patient per run: the same-day visit rules would refuse a second
    // visit with the same consultant for a seeded patient an earlier spec used.
    const p = await registerPatient(page, {
      name: `Follow-up Patient ${RUN}`,
      age: "47",
      sex: "Female",
      phone: `95${RUN}`,
      address: "Test Road",
    });
    await page.goto(`/patients/${p.id}/book-opd`);
    await pageShown(page);
    uhid = (await page.locator("body").innerText()).match(/RFH\/\d{4}\/\d+/)?.[0] ?? "";
    expect(uhid, "the patient's UHID on the booking form").not.toBe("");
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    // Owner decision: while the patient has a visit open today with another
    // consultant (an earlier spec's), a second one needs the desk's confirmation.
    await page.waitForURL(/\/opd$|\/book-opd\?.*confirmSecond=1/);
    if (page.url().includes("confirmSecond=1")) {
      await page.getByRole("button", { name: "Book second visit" }).click();
      await page.waitForURL(/\/opd$/);
    }
  });

  await test.step("doctor records a follow-up on the consultation", async () => {
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
    await page.goto("/doctor");
    // The visit just opened is the newest waiting row for this patient.
    // Exact match on the status badge: "Waiting" as a substring also matches "Awaiting vitals".
    const row = page.getByRole("row").filter({ hasText: uhid }).filter({ has: page.getByText("Waiting", { exact: true }) }).last();
    await row.getByRole("button", { name: "Open Consultation" }).click();
    await page.waitForURL(/\/doctor\/consult\/\d+$/);

    const followUp = panel(page, /^Follow-up$/);
    await followUp.getByLabel("Due in").selectOption("14");
    await followUp.getByLabel("Instructions").fill(INSTRUCTIONS);
    await followUp.getByRole("button", { name: "Record Follow-up" }).click();

    await expect(page.getByText(/Follow-up recorded, due/)).toBeVisible();
    await expect(followUp).toContainText(INSTRUCTIONS);
    await expect(followUp).toContainText("Recommended");
    // One open follow-up per consultation: the form gives way to Cancel.
    await expect(followUp.getByRole("button", { name: "Record Follow-up" })).toHaveCount(0);
    await expect(followUp.getByRole("button", { name: "Cancel Follow-up" })).toBeVisible();

    const href = await followUp.getByRole("link", { name: "Open follow-up" }).getAttribute("href");
    followUpId = href?.match(/\/follow-ups\/(\d+)/)?.[1] ?? "";
    expect(followUpId, "link to the new follow-up").not.toBe("");
  });

  await test.step("it appears on the follow-up list", async () => {
    await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(uhid)}`);
    const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${followUpId}"]`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText(INSTRUCTIONS);
    await expect(row).toContainText("Recommended");
    // Booking is the front desk's: the doctor is not offered it.
    await expect(row.getByRole("link", { name: /^Book appointment for/ })).toHaveCount(0);
  });

  await test.step("front desk books it; a second booking of the same follow-up is refused", async () => {
    await switchRole(page, /Front Desk/, /\/opd$/);
    await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(uhid)}`);
    const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${followUpId}"]`) });
    await row.getByRole("link", { name: /^Book appointment for/ }).click();
    await page.waitForURL(new RegExp(`/appointments/new\\?.*followUpId=${followUpId}`));
    await expect(page.getByText("Booking a follow-up")).toBeVisible();
    await expect(page.locator('input[name="reason"]')).toHaveValue("Follow-up review");

    // A second tab on the same follow-up, opened before the first booking lands.
    const stale = await page.context().newPage();
    await stale.goto(page.url());
    await expect(stale.getByText("Booking a follow-up")).toBeVisible();

    await page.getByRole("button", { name: "Book Slot" }).click();
    await page.waitForURL(/\/appointments\?.*booked=\d+/);
    appointmentId = new URL(page.url()).searchParams.get("booked") ?? "";
    expect(appointmentId).not.toBe("");
    await expect(page.getByText(/Follow-up booked for/)).toBeVisible();

    // Another free slot, so only the follow-up rule can refuse it.
    await stale.locator('input[name="slot"]:not([disabled])').last().check({ force: true });
    await stale.getByRole("button", { name: "Book Slot" }).click();
    await expect(stale.getByText("This follow-up is already booked or cancelled. Nothing was booked.")).toBeVisible();
    await expect(stale).toHaveURL(/\/appointments\/new\?/);
    await expect(stale.getByText(/This follow-up is already booked\./)).toBeVisible();
    await expect(stale.getByRole("button", { name: "Book Slot" })).toBeDisabled();
    await stale.close();
  });

  await test.step("the appointment and the follow-up both read Booked", async () => {
    await page.goto(`/appointments/${appointmentId}`);
    await expect(page.getByText("Booked for the follow-up")).toBeVisible();
    // The wrapper that holds the "Status" microlabel and the appointment badge.
    const status = page.getByText("Status", { exact: true }).locator("..");
    await expect(status).toContainText("Booked");
    await expect(panel(page, /^Follow-up$/)).toContainText("Booked");

    await page.goto(`/follow-ups?view=booked&q=${encodeURIComponent(uhid)}`);
    const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${followUpId}"]`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Booked");
    await expect(row.getByRole("link", { name: /^Book appointment for/ })).toHaveCount(0);

    // Exactly one appointment carries it.
    await page.goto(`/follow-ups/${followUpId}`);
    await expect(page.locator(`a[href="/appointments/${appointmentId}"]`).first()).toBeVisible();
  });
});
