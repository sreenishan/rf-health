import { expect, test } from "@playwright/test";
import { loginAs, fillRemainingRequired, pageShown, panel, switchRole } from "./support/ui";
import { RUN, noteForm, registerPatient } from "./support/journey";

/**
 * Follow-up management, end to end: the front desk opens an OPD visit, the
 * doctor records a follow-up on that consultation and finishes it, the
 * follow-up appears on /follow-ups awaiting the patient, and the front desk
 * books the patient's next OPD visit with the same consultant from the
 * follow-up record. That later visit attends it (hospital feedback Step 2, 17
 * Nov 2026: patient appointments were retired; a follow-up counts as attended,
 * at read time, when the patient has a later OPD visit with the consultant):
 * the record and the list read Attended and Book OPD Visit is no longer offered.
 *
 * Needs /follow-ups in the doctor's and the front desk's menus (NAV_BY_ROLE).
 *
 * WRITES DATA, like the demo journey: one patient, two OPD visits, one signed
 * note and one follow-up per run. Reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const INSTRUCTIONS = "Review in the clinic with the reports of this visit.";

test("a follow-up is recorded, listed, and attended by the patient's next visit with the consultant", async ({ page }) => {
  let uhid = "";
  let followUpId = "";
  let patientId = "";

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
    patientId = p.id;
    await page.goto(`/patients/${p.id}/book-opd`);
    await pageShown(page);
    uhid = (await page.locator("body").innerText()).match(/RFH\/\d{4}\/\d+/)?.[0] ?? "";
    expect(uhid, "the patient's UHID on the booking form").not.toBe("");
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    await page.waitForURL(/\/opd$/);
  });

  await test.step("doctor records a follow-up on the consultation and signs the note", async () => {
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

    // The consultation ends with the signed note, so the visit is no longer open today
    // and the patient's next visit with this consultant may be booked.
    await fillRemainingRequired(noteForm(page), `Reviewed, follow-up advised (${RUN}).`);
    await page.getByRole("button", { name: /Sign & Save Note/ }).click();
    await expect(page.getByText("Consultation note signed and saved.")).toBeVisible();
  });

  await test.step("it appears on the follow-up list, awaiting the patient; the doctor is not offered the booking", async () => {
    await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(uhid)}`);
    const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${followUpId}"]`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText(INSTRUCTIONS);
    await expect(row).toContainText("Recommended");
    // Booking the visit is the front desk's: the doctor's record offers none.
    await page.goto(`/follow-ups/${followUpId}`);
    await pageShown(page);
    await expect(panel(page, /^Outcome$/)).toContainText("Awaiting a visit with the consultant");
    await expect(page.getByRole("link", { name: "Book OPD Visit" })).toHaveCount(0);
  });

  await test.step("front desk books the next visit from the follow-up; that visit attends it", async () => {
    await switchRole(page, /Front Desk/, /\/opd$/);
    await page.goto(`/follow-ups/${followUpId}`);
    await pageShown(page);
    const book = page.getByRole("link", { name: "Book OPD Visit" });
    await expect(book).toHaveAttribute("href", new RegExp(`^/patients/${patientId}/book-opd[?].*consultantId=[0-9]+`));
    await book.click();
    await page.waitForURL((url) => url.pathname === `/patients/${patientId}/book-opd` && url.searchParams.has("consultantId"));
    const consultantId = new URL(page.url()).searchParams.get("consultantId");
    // The follow-up's consultant is the one chosen on the form.
    await expect(page.locator(`input[name="consultantId"][value="${consultantId}"]`)).toBeChecked();
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    await page.waitForURL(/\/opd$/);
  });

  await test.step("the follow-up reads Attended on its record and in the Attended tab", async () => {
    await page.goto(`/follow-ups/${followUpId}`);
    await pageShown(page);
    // The wrapper that holds the "Status" microlabel and the follow-up's badges.
    const status = page.getByText("Status", { exact: true }).first().locator("..");
    await expect(status).toContainText("Attended");
    await expect(panel(page, /^Outcome$/)).toContainText(/Attended at the OPD visit of/);
    // Attended: no second booking is offered.
    await expect(page.getByRole("link", { name: "Book OPD Visit" })).toHaveCount(0);

    await page.goto(`/follow-ups?view=attended&q=${encodeURIComponent(uhid)}`);
    const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${followUpId}"]`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Attended");
  });
});
