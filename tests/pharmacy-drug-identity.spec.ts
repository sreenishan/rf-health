import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  chooseDrug,
  loginName,
  openConsultation,
  prescribe,
  registerPatient,
  signInAs,
} from "./support/journey";

/**
 * Drug identity from prescription to dispense (HMIS-002, 007, 023, 033).
 *
 * 1. The pad lists the drug master and starts unchosen; the quantity names the
 *    unit pharmacy issues in. Off-list values, a crafted quantity, free text
 *    naming a stocked drug and an unconfirmed second line of a drug are refused
 *    with nothing written.
 * 2. A drug prescribed from the pick list is dispensed as exactly that item:
 *    the counter names it, offers only its batches, and the batch falls by
 *    what went out.
 * 3. "Tab. Iron + Folic Acid" (not stocked) is never offered Folic Acid 5mg
 *    batches, and forged submits (its id on another line's form; another
 *    drug's batch on a line) are refused with nothing issued.
 * 4. An expired batch is never the suggested batch and is refused.
 * 5. An older prescription with no stock item cannot be issued until the
 *    pharmacist explicitly chooses one; the choice is stored and shown with
 *    who made it. Its quantity states no unit: the counter says so, does not
 *    fill in the issue quantity, and refuses an item whose form takes fewer
 *    than the line asks for.
 * 6. A drug-master item in use keeps its name, form and strength.
 *
 * WRITES DATA (run on a disposable copy): one patient, one OPD visit with five
 * prescription lines, a few dispenses, one mapping and dispense on a seeded
 * inpatient's older prescription, and one unchanged save of a drug-master item.
 */

test.describe.configure({ mode: "serial" });

const CETIRIZINE = "Tab. Cetirizine 10mg";
const FOLIC_ACID = "Tab. Folic Acid 5mg";
const AMOX_CLAV = "Tab. Amoxicillin + Clavulanate 625mg";
const PARACETAMOL = "Tab. Paracetamol 650mg";
/** Not in the drug master: written under "Not stocked here". */
const IRON_FOLIC = "Tab. Iron + Folic Acid";

let encounterId = "";
let pharmacist = "";

/** The prescription pad on the consultation screen. */
const pad = (page: Page) => panel(page, /^Prescription$/);

/** How many lines the pad lists, from its header ("3 drugs"). */
async function padCount(page: Page): Promise<number> {
  const header = await pad(page).locator("header").innerText();
  return Number(header.match(/(\d+) drugs?/)?.[1] ?? "0");
}

/** The dispensing sheet's row for one prescription line. */
function sheetRow(page: Page, drugName: string): Locator {
  return panel(page, /^Prescription$/).getByRole("row").filter({ hasText: drugName }).first();
}

/** Quantity left in a batch, read off its picker option ("B006A · exp … · 294 tablets"). */
function qtyIn(optionText: string): number {
  const m = optionText.match(/·\s*(\d+)\s+\w+\s*$/);
  if (!m) throw new Error(`no quantity in batch option ${JSON.stringify(optionText)}`);
  return Number(m[1]);
}

test("the pad prescribes from the drug master, names the unit, and refuses what it does not offer", async ({ page }) => {
  pharmacist = await loginName(page, "pharmacy");
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Dispensing Patient ${RUN}`,
    age: "47",
    sex: "Female",
    phone: `95${RUN}`,
    address: "Ward Road, Pune",
  });
  await bookWalkIn(page, patient.id, "General Medicine");

  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, patient.uhid, "General Medicine");

  await test.step("nothing starts chosen; the quantity names the dispensing unit once a drug is chosen", async () => {
    const drug = pad(page).getByRole("combobox", { name: "Drug", exact: true });
    await expect(drug).toHaveValue("");
    await expect(pad(page).getByRole("spinbutton", { name: "Quantity", exact: true })).toHaveValue("");
    await drug.selectOption({ label: CETIRIZINE });
    await expect(pad(page).getByRole("spinbutton", { name: "Quantity (tablets)", exact: true })).toBeVisible();
  });

  await test.step("five lines: four from the drug master, one written as not stocked", async () => {
    await prescribe(page, { name: CETIRIZINE, dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "6" });
    await prescribe(page, { name: FOLIC_ACID, dose: "1 tab", frequency: "1-0-0", duration: "1 month", quantity: "30" });
    await prescribe(page, { name: AMOX_CLAV, dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: "10" });
    await prescribe(page, { name: PARACETAMOL, dose: "1 tab", frequency: "SOS", duration: "3 days", quantity: "6" });
    await prescribe(page, { name: IRON_FOLIC, dose: "1 tab", frequency: "0-1-0", duration: "1 month", quantity: "30" });
    await expect(pad(page).getByRole("listitem").filter({ hasText: CETIRIZINE })).toContainText("Qty 6 tablets");
    expect(await padCount(page)).toBe(5);
  });

  const before = await padCount(page);
  /** A valid line for `drug`; a second line of a prescribed drug is confirmed unless `confirm` is false. */
  const fillLine = async (drug: string, confirm = true) => {
    // A refused line reloads the page; values typed before hydration are lost.
    await page.waitForLoadState("networkidle");
    await chooseDrug(pad(page), drug);
    await pad(page).getByRole("combobox", { name: "Dose", exact: true }).selectOption("1 tab");
    await pad(page).getByRole("combobox", { name: "Frequency", exact: true }).selectOption("1-0-1");
    await pad(page).getByRole("combobox", { name: "Duration", exact: true }).selectOption("5 days");
    await pad(page).getByRole("spinbutton", { name: /^Quantity/ }).fill("10");
    const again = pad(page).getByRole("checkbox", { name: "Add it again as a second line" });
    if (confirm && (await again.count()) > 0) await again.check();
  };
  const submitRefused = async (message: RegExp) => {
    await pad(page).getByRole("button", { name: "Add to pad" }).click();
    await expect(page.getByText(message).first()).toBeVisible();
    expect(await padCount(page), "nothing was added").toBe(before);
    // React resets the form when the refused action settles, which can land
    // after the message shows; filling before then would be wiped.
    await expect(pad(page).getByRole("combobox", { name: "Drug", exact: true })).toHaveValue("");
  };

  await test.step("a second line of a prescribed drug needs confirming; unconfirmed it is refused", async () => {
    await fillLine(CETIRIZINE, false);
    const again = pad(page).getByRole("checkbox", { name: "Add it again as a second line" });
    await expect(again).toBeVisible();
    await expect(again).not.toBeChecked();
    // Past the browser's own check, the server still refuses it.
    await again.evaluate((el) => el.removeAttribute("required"));
    await submitRefused(new RegExp(`${rx(CETIRIZINE)} is already on this prescription`));
  });

  await test.step("an off-list dose is refused", async () => {
    await fillLine(PARACETAMOL);
    await pad(page)
      .getByRole("combobox", { name: "Dose", exact: true })
      .evaluate((el) => {
        const s = el as HTMLSelectElement;
        s.add(new Option("17 tabs", "17 tabs"));
        s.value = "17 tabs";
      });
    await submitRefused(/^Choose the dose from the list\.$/);
  });

  await test.step("an implausible quantity is refused", async () => {
    await fillLine(AMOX_CLAV);
    const qty = pad(page).getByRole("spinbutton", { name: /^Quantity/ });
    await qty.evaluate((el) => el.removeAttribute("max"));
    await qty.fill("99999");
    await submitRefused(/^99999 tablets is more than one prescription line takes/);
  });

  await test.step("free text naming a stocked drug is refused: it must be chosen from the list", async () => {
    await fillLine("Tab. Paracetamol 650 mg (strip of 15)");
    await submitRefused(new RegExp(`^${rx(PARACETAMOL)} is stocked by the hospital pharmacy`));
  });
});

test("a drug prescribed from the pick list is dispensed as exactly that item", async ({ page }) => {
  expect(encounterId, "the prescribing test ran first").not.toBe("");
  await signInAs(page, "pharmacy");
  await page.goto(`/pharmacy/${encounterId}`);

  const row = sheetRow(page, CETIRIZINE);
  await expect(row).toContainText(`Prescribed from the drug master: ${CETIRIZINE}`);
  await expect(row).toContainText(`Batches of ${CETIRIZINE}`);
  await expect(row).toContainText("tablets");
  const picker = row.locator('select[name="batchId"]');
  const batchId = await picker.inputValue();
  const optionBefore = (await picker.locator("option:checked").textContent()) ?? "";
  expect(optionBefore, "the suggested batch is in date").not.toContain("EXPIRED");
  const batchNo = optionBefore.split("·")[0].trim();

  await row.locator('input[name="qty"]').fill("5");
  await row.getByRole("button", { name: "Issue" }).click();
  await expect(page.getByText("Medicine dispensed.").first()).toBeVisible();

  const issued = panel(page, /^Issued$/).getByRole("row").filter({ hasText: CETIRIZINE });
  await expect(issued).toHaveCount(1);
  await expect(issued).toContainText(batchNo);
  // One still due, from the same batch, which now holds five fewer.
  const after = sheetRow(page, CETIRIZINE).locator(`select[name="batchId"] option[value="${batchId}"]`);
  expect(qtyIn((await after.textContent()) ?? "")).toBe(qtyIn(optionBefore) - 5);
});

test("Iron + Folic Acid is never issued as Folic Acid 5mg, and forged submits issue nothing", async ({ page }) => {
  expect(encounterId, "the prescribing test ran first").not.toBe("");
  await signInAs(page, "pharmacy");
  await page.goto(`/pharmacy/${encounterId}`);

  const iron = sheetRow(page, IRON_FOLIC);
  await test.step("the line offers no batch and no stock item until the pharmacist chooses one", async () => {
    await expect(iron).toContainText("No stock item chosen");
    await expect(iron.locator('select[name="batchId"]')).toHaveCount(0);
    const choice = iron.getByRole("combobox", { name: `Stock item for ${IRON_FOLIC}` });
    await expect(choice).toHaveValue("");
    await expect(choice.locator('optgroup[label="Same name, form and strength"]')).toHaveCount(0);
    await expect(iron).toContainText("No drug-master item has this exact name, form and strength");
    // Written as free text, so its quantity is in no stated unit.
    await expect(iron.locator("td").nth(1)).toContainText("unit not stated by prescriber");
  });

  await test.step("a stock item whose line takes fewer than the unstated quantity is refused (HMIS-033)", async () => {
    // 30 written with no unit is not 30 bottles of syrup (a syrup line takes at most 20).
    const choice = iron.getByRole("combobox", { name: `Stock item for ${IRON_FOLIC}` });
    await choice.selectOption({ label: "Syp. Paracetamol 250mg/5ml" });
    await iron.getByRole("button", { name: "Use this item" }).click();
    await expect(page.getByText(/^This line asks for 30 in a unit the prescriber did not state/).first()).toBeVisible();
    await expect(sheetRow(page, IRON_FOLIC)).toContainText("No stock item chosen");
    await expect(sheetRow(page, IRON_FOLIC).locator('select[name="batchId"]')).toHaveCount(0);
  });

  const ironRxId = await iron.locator('input[name="prescriptionId"]').inputValue();
  const folic = sheetRow(page, FOLIC_ACID);
  const folicBatch = await folic.locator('select[name="batchId"]').inputValue();
  const folicBefore = (await folic.locator('select[name="batchId"] option:checked').textContent()) ?? "";
  const before = await panel(page, /^Issued$/).getByRole("row").filter({ hasText: FOLIC_ACID }).count();

  await test.step("a Folic Acid form re-pointed at the Iron + Folic Acid line is refused", async () => {
    await folic.locator("form").filter({ has: page.locator('select[name="batchId"]') }).evaluate((form, id) => {
      (form.querySelector('input[name="prescriptionId"]') as HTMLInputElement).value = id;
    }, ironRxId);
    await folic.locator('input[name="qty"]').fill("1");
    await folic.getByRole("button", { name: "Issue" }).click();
    await expect(page.getByText(/^Choose the stock item for this line first\./).first()).toBeVisible();
    await expect(sheetRow(page, IRON_FOLIC)).toContainText("No stock item chosen");
    await expect(panel(page, /^Issued$/).getByRole("row").filter({ hasText: FOLIC_ACID })).toHaveCount(before);
  });

  await test.step("another drug's batch submitted on the Cetirizine line is refused (HMIS-023)", async () => {
    const cet = sheetRow(page, CETIRIZINE);
    await cet.locator('select[name="batchId"]').evaluate((el, id) => {
      const s = el as HTMLSelectElement;
      s.add(new Option("forged", id));
      s.value = id;
    }, folicBatch);
    await cet.locator('input[name="qty"]').fill("1");
    await cet.getByRole("button", { name: "Issue" }).click();
    await expect(page.getByText(/is Tab\. Folic Acid 5mg, not the drug on this line\./).first()).toBeVisible();
    // Still one Cetirizine issue and one due; the Folic Acid batch untouched.
    await expect(panel(page, /^Issued$/).getByRole("row").filter({ hasText: CETIRIZINE })).toHaveCount(1);
    await expect(panel(page, /^Issued$/).getByRole("row").filter({ hasText: FOLIC_ACID })).toHaveCount(before);
    const folicAfter = await sheetRow(page, FOLIC_ACID)
      .locator(`select[name="batchId"] option[value="${folicBatch}"]`)
      .textContent();
    expect(qtyIn(folicAfter ?? "")).toBe(qtyIn(folicBefore));
  });
});

test("an expired batch is never suggested and is refused when chosen", async ({ page }) => {
  expect(encounterId, "the prescribing test ran first").not.toBe("");
  await signInAs(page, "pharmacy");
  await page.goto(`/pharmacy/${encounterId}`);

  const row = sheetRow(page, AMOX_CLAV);
  const picker = row.locator('select[name="batchId"]');
  await expect(picker.locator("option:checked")).not.toContainText("EXPIRED");
  // The demo seed keeps one expired batch of this drug on the shelf.
  const expired = picker.locator("option", { hasText: "EXPIRED" }).first();
  await expect(expired, "an expired batch of this drug on the shelf").toHaveCount(1);
  await picker.selectOption(await expired.getAttribute("value"));
  await row.locator('input[name="qty"]').fill("1");
  await row.getByRole("button", { name: "Issue" }).click();

  await expect(page.getByText(/^Batch \S+ expired on /)).toBeVisible();
  await expect(panel(page, /^Issued$/).getByRole("row").filter({ hasText: AMOX_CLAV })).toHaveCount(0);
  await expect(sheetRow(page, AMOX_CLAV).locator("td").nth(2)).not.toContainText(/\d/);
});

test("an older prescription is issued only after the pharmacist chooses its stock item, which is kept and shown", async ({
  page,
}) => {
  pharmacist ||= await loginName(page, "pharmacy");
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy");
  await pageShown(page);
  const sheets = await page
    .getByRole("link", { name: "Dispense", exact: true })
    .evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));

  // A seeded line written before prescriptions carried a drug-master item, whose
  // name is exactly one stocked item.
  let row: Locator | null = null;
  for (const href of sheets.slice(0, 25)) {
    await page.goto(href);
    await expect(panel(page, /^Prescription$/)).toBeVisible();
    const candidates = panel(page, /^Prescription$/)
      .getByRole("row")
      .filter({ has: page.locator('optgroup[label="Same name, form and strength"]') });
    if ((await candidates.count()) > 0) {
      row = candidates.first();
      break;
    }
  }
  expect(row, "a seeded prescription line with no stock item chosen").not.toBeNull();
  const line = row!;
  const written = (await line.locator("td").first().locator("div").first().innerText()).trim();

  await expect(line).toContainText("No stock item chosen");
  await expect(line.locator('select[name="batchId"]'), "no batch until a stock item is chosen").toHaveCount(0);
  const choice = line.locator('select[name="drugId"]');
  await expect(choice, "nothing chosen for the pharmacist").toHaveValue("");
  const exact = choice.locator('optgroup[label="Same name, form and strength"] option').first();
  const item = ((await exact.textContent()) ?? "").trim();
  await choice.selectOption(await exact.getAttribute("value"));
  await line.getByRole("button", { name: "Use this item" }).click();
  await expect(page.getByText(`Stock item recorded: ${item}.`).first()).toBeVisible();

  const mapped = panel(page, /^Prescription$/).getByRole("row").filter({ hasText: written }).first();
  await expect(mapped).toContainText(`Stock item: ${item}`);
  await expect(mapped).toContainText(`Chosen by ${pharmacist}`);
  await expect(mapped).toContainText(`Batches of ${item}`);
  // The line's quantity was written in no stated unit: the item chosen does not
  // supply one, and how many to issue is the pharmacist's to enter.
  await expect(mapped.locator("td").nth(1)).toContainText("unit not stated by prescriber");
  await expect(mapped.locator('input[name="qty"]')).toHaveValue("");

  await mapped.locator('input[name="qty"]').fill("1");
  await mapped.getByRole("button", { name: "Issue" }).click();
  await expect(page.getByText("Medicine dispensed.").first()).toBeVisible();
  await expect(panel(page, /^Issued$/).getByRole("row").filter({ hasText: item }).first()).toBeVisible();
});

/** The drug master's edit form (the page also holds the Add Drug form). */
const editForm = (page: Page) => page.locator("form").filter({ has: page.getByRole("button", { name: "Save Changes" }) });

test("a drug-master item in use keeps its name, form and strength", async ({ page }) => {
  // Cetirizine 10mg has batches on the shelf and lines prescribed against it.
  await signInAs(page, "admin");
  await page.goto("/masters/drugs");
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Edit Tab. Cetirizine", exact: true }) });
  await expect(row).toContainText("10mg");

  await test.step("a new strength is refused and nothing is saved", async () => {
    await row.getByRole("link", { name: "Edit Tab. Cetirizine", exact: true }).click();
    // The list page also carries the Add Drug form: wait for the edit form, then work inside it.
    await expect(page).toHaveURL(/[?&]edit=\d+/);
    const edit = editForm(page);
    await expect(edit).toBeVisible();
    await page.waitForLoadState("networkidle");
    await edit.locator('input[name="strength"]').fill("20mg");
    await edit.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText(/its name, form and strength cannot change\. Add the new product as a new item\./).first()).toBeVisible();
    await expect(row).toContainText("10mg");
    await expect(row).not.toContainText("20mg");
  });

  await test.step("saved as it is, the item saves: rate, reorder level and schedule stay editable", async () => {
    await page.goto("/masters/drugs");
    await row.getByRole("link", { name: "Edit Tab. Cetirizine", exact: true }).click();
    await expect(page).toHaveURL(/[?&]edit=\d+/);
    await expect(editForm(page).locator('input[name="strength"]')).toHaveValue("10mg");
    await page.waitForLoadState("networkidle");
    await editForm(page).getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Drug saved.").first()).toBeVisible();
    await expect(row).toContainText("10mg");
  });
});
