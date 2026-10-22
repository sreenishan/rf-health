import { expect, test, type Page } from "@playwright/test";
import { generateFinalBill } from "./support/final-bill";
import { control, fillField, fillRemainingRequired, panel, selectField } from "./support/ui";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs, type NewPatient } from "./support/journey";

/**
 * The visit consultation is never charged twice by accident.
 *
 * Billing derives one "<Department> Consultation" item per visit from the
 * service master. A billing user may already have charged the consultation by
 * hand, as a manual line in category Consultation (how a visit is charged while
 * its specialty has no tariff); or the manual line may be a separate, second
 * consultation. So once a Consultation line is on the bill, the derived
 * consultation is flagged "Possibly already charged", is not outstanding, does
 * not hold up the final bill, and is posted only with the billing user's
 * explicit confirmation, which the server enforces. A visit with no manual
 * Consultation line bills exactly as before.
 *
 * Uses General Medicine, whose tariff the demo seeds, so the tariff is present
 * whichever way round the manual line and the tariff arrived: the derivation
 * looks only at what is on the bill and in the master now.
 *
 * WRITES DATA (three patients, three OPD visits, three signed notes and three
 * final bills per run), like the demo journey: run it against a disposable
 * server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
/** The derived item's description: the service-master tariff it is priced from. */
const TARIFF = `${DEPARTMENT} Consultation`;
/** A consultation charged by hand, in category Consultation. */
const MANUAL = { description: "General physician consultation", rate: "600" };

const NOT_CONFIRMED = /^Not posted\. This bill already has a line in category Consultation/;

const patients: Record<"normal" | "flagged" | "confirmed", NewPatient> = {
  normal: {
    name: "Selvaraj Murugesan",
    age: "61",
    sex: "Male",
    phone: `85${RUN}`,
    address: "No. 8, Bharathi Street, Mylapore, Chennai 600004",
  },
  flagged: {
    name: "Revathi Chandrasekaran",
    age: "44",
    sex: "Female",
    phone: `86${RUN}`,
    address: "No. 23, Kamarajar Salai, Velachery, Chennai 600042",
  },
  confirmed: {
    name: "Ganesan Palaniappan",
    age: "53",
    sex: "Male",
    phone: `87${RUN}`,
    address: "No. 5, Thiruvalluvar Nagar, Adyar, Chennai 600020",
  },
};

/**
 * A new patient's General Medicine walk-in, consulted and signed off, so it is
 * on the billing worklist. Leaves the page signed in as Billing on the visit's
 * Post Charges screen, and returns the encounter id.
 */
async function consultedVisit(page: Page, p: NewPatient): Promise<string> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const form = noteForm(page);
  await form.locator('[name="f_chief_complaint"]').fill("Fever with body ache for three days.");
  await form.locator('[name="f_provisional_diagnosis"]').fill("Acute viral fever.");
  await fillRemainingRequired(form, "Fever with body ache for three days.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await page.goto(`/billing/${encounterId}`);
  await expect(page.getByRole("heading", { name: "Post Charges" })).toBeVisible();
  return encounterId;
}

const unbilledPanel = (page: Page) => panel(page, "Unbilled Items");
const postedPanel = (page: Page) => panel(page, /^Posted Charges/);
const flagged = (page: Page) => page.locator("[data-possibly-charged]");
const generate = (page: Page) => page.getByRole("button", { name: "Generate Final Bill" });

/** Add a manual Consultation line through the Add Charge form. */
async function addManualConsultation(page: Page) {
  const addCharge = panel(page, /^Add Charge$/);
  await fillField(addCharge, /^Description/, MANUAL.description);
  await selectField(addCharge, /^Category/, "Consultation");
  await control(addCharge, /^Qty/).fill("1");
  await control(addCharge, /^Rate/).fill(MANUAL.rate);
  await addCharge.getByRole("button", { name: "Add Charge" }).click();
  await expect(postedPanel(page).getByRole("cell", { name: MANUAL.description, exact: true })).toBeVisible();
}

test("a visit with no manual Consultation line: the consultation is outstanding, posts and bills as before", async ({ page }) => {
  const encounterId = await consultedVisit(page, patients.normal);

  const row = unbilledPanel(page).getByRole("row").filter({ hasText: TARIFF });
  await expect(row, "the derived consultation is an ordinary unbilled item").toHaveCount(1);
  await expect(flagged(page)).toHaveCount(0);
  await expect(page.getByText("Possibly already charged")).toHaveCount(0);
  // It holds up the final bill until it is posted.
  await expect(generate(page)).toHaveCount(0);
  await expect(page.getByText("Post every outstanding charge before generating the final bill.")).toBeVisible();

  // Posted with the plain Post button, no confirmation asked.
  await row.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByText("Charge posted to the bill.")).toBeVisible();
  await expect(postedPanel(page).getByRole("cell", { name: TARIFF, exact: true })).toHaveCount(1);
  await expect(page.getByText("Everything is posted")).toBeVisible();

  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await expect(page.getByRole("cell", { name: TARIFF, exact: true })).toHaveCount(1);
});

test("a manual Consultation line flags the derived consultation; posting it unconfirmed is refused, and the bill closes without it", async ({ page }) => {
  const encounterId = await consultedVisit(page, patients.flagged);
  await addManualConsultation(page);

  // Flagged, explained, and no longer outstanding.
  const item = flagged(page);
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(TARIFF);
  await expect(item).toContainText("Possibly already charged");
  await expect(item).toContainText(MANUAL.description);
  await expect(item).toContainText("does not hold up the final bill");
  // Asked about the line already on the bill, so a cross-consult there is not
  // read as the separate consultation and the visit's own left uncharged.
  await expect(item).toContainText(`If that line is this visit’s own ${TARIFF}`);
  await expect(item).toContainText("leave this item unposted");
  await expect(item).toContainText("If it is a different consultation, such as a cross-consultation, tick the box and post this one too.");
  await expect(unbilledPanel(page).getByRole("row").filter({ hasText: TARIFF })).toHaveCount(0);
  await expect(unbilledPanel(page)).toContainText("nothing outstanding");
  await expect(page.getByRole("button", { name: /^Post All/ })).toHaveCount(0);

  // The browser asks for the confirmation first...
  const confirm = item.getByRole("checkbox", { name: /This is a separate consultation/ });
  await expect(confirm).not.toBeChecked();
  await expect(confirm).toHaveAttribute("required", "");
  // ...and the server refuses without it, writing nothing.
  await confirm.evaluate((el) => el.removeAttribute("required"));
  await item.getByRole("button", { name: "Post Consultation" }).click();
  await expect(page.getByText(NOT_CONFIRMED)).toBeVisible();
  await expect(postedPanel(page).getByRole("cell", { name: TARIFF, exact: true })).toHaveCount(0);
  await expect(postedPanel(page)).toContainText("1 line in 1 category");
  await expect(flagged(page)).toHaveCount(1);

  // The final bill is not held up by it.
  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await expect(page.getByRole("cell", { name: MANUAL.description, exact: true })).toHaveCount(1);
  await expect(page.getByRole("cell", { name: TARIFF, exact: true }), "the visit consultation is charged once").toHaveCount(0);
});

test("a separate consultation is posted on top of a Consultation line once the billing user confirms it", async ({ page }) => {
  await consultedVisit(page, patients.confirmed);
  await addManualConsultation(page);

  const item = flagged(page);
  await item.getByRole("checkbox", { name: /This is a separate consultation/ }).check();
  await item.getByRole("button", { name: "Post Consultation" }).click();
  await expect(page.getByText("Charge posted to the bill.")).toBeVisible();
  await expect(postedPanel(page).getByRole("cell", { name: TARIFF, exact: true })).toHaveCount(1);
  await expect(postedPanel(page).getByRole("cell", { name: MANUAL.description, exact: true })).toHaveCount(1);
  await expect(flagged(page)).toHaveCount(0);
  await expect(page.getByText("Everything is posted")).toBeVisible();
});
