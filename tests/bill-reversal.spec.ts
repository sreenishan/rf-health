import { expect, test, type Locator, type Page } from "@playwright/test";
import { control, fillField, fillRemainingRequired, pageShown, panel, selectField, settlementAmount } from "./support/ui";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs, type NewPatient } from "./support/journey";
import { submitClaim } from "./support/submit-claim";

/**
 * GAP-010, owner decision: a wrong charge on a voided bill is corrected by a
 * reversal entry. While the bill is voided (the visit reopened for billing), a
 * billing user reverses one charge line with a reason: a NEW negative line that
 * names the original is added, nothing is deleted or edited, both lines stay on
 * the bill, the screen, the revised (-R) bill and any claim carry the net
 * amount, and the reversal is audited.
 *
 * Refusals are sent the way a form posted without JavaScript would be (React's
 * `$ACTION_ID_<id>` field, read off a Reverse form on the screen), from the
 * signed-in page with its cookies, so the server, not the screen, is what
 * refuses: a non-billing role, a billed visit, a line already reversed, a
 * reversal entry, a line of another visit, a reason off the list, a note over
 * 300 characters, and two reversals of one line sent at the same moment (only
 * one is written). A Consultation line reversed at the moment the final bill is
 * generated: one lands first, and the visit is never billed without its
 * consultation. The pure rule (`reversalOpen`) is in bill-reversal-rules.spec.ts.
 *
 * WRITES DATA (three patients with an OPD visit, a signed note and bills each,
 * and one insured bill voided, corrected and reissued with a claim: a seeded
 * one, or a fourth patient's visit billed to a TPA when there is none):
 * run it against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";

/** The charges posted by mistake, as a billing user would type them. */
const WRONG = { description: "Nebulisation with Salbutamol", category: "Procedure", rate: 450 };
const WRONG_TOO = { description: "Wound dressing, minor", category: "Nursing", rate: 300 };
const MANUAL_CONSULT = { description: "General physician consultation", category: "Consultation", rate: 600 };

const REASON = "Charge posted in error";
const NOTE = "Nebulisation was advised, not given";
/** One character over the 300 kept with a reversal, none of it whitespace the server trims. */
const LONG_NOTE =
  "Nebulisation was advised on the evening round but never given; the nursing chart shows no dose and the patient confirms it. "
    .repeat(3)
    .slice(0, 301);

/** The insurer a new insured visit is billed to: a TPA with a 10% patient co-pay, so the payer shares each line. */
const INSURER = "Arogya TPA Services";

const patients: Record<"main" | "consult" | "race" | "insured", NewPatient> = {
  main: {
    name: "Kalaivani Sundaresan",
    age: "47",
    sex: "Female",
    phone: `88${RUN}`,
    address: "No. 14, Gandhi Road, Tambaram, Chennai 600045",
  },
  consult: {
    name: "Murali Venkatesan",
    age: "58",
    sex: "Male",
    phone: `89${RUN}`,
    address: "No. 31, Nehru Street, Chromepet, Chennai 600044",
  },
  race: {
    name: "Revathi Natarajan",
    age: "39",
    sex: "Female",
    phone: `87${RUN}`,
    address: "No. 7, Kamarajar Salai, Pallavaram, Chennai 600043",
  },
  insured: {
    name: "Senthil Kumaran",
    age: "52",
    sex: "Male",
    phone: `86${RUN}`,
    address: "No. 22, Anna Nagar 2nd Avenue, Chennai 600040",
  },
};

/* ── Screen pieces ───────────────────────────────────────────────────────── */

const postedPanel = (page: Page) => panel(page, /^Posted Charges/);
const lineRow = (page: Page, text: string) => postedPanel(page).locator("tr[data-line-id]").filter({ hasText: text });
const generate = (page: Page) => page.getByRole("button", { name: "Generate Final Bill" });

/** A signed rupee figure: "₹1,250" → 1250, "-₹450" → -450. */
function rupees(text: string): number {
  const m = text.match(/(-?)₹\s*([\d,]+)/);
  if (!m) throw new Error(`No rupee figure in ${JSON.stringify(text)}`);
  return (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, ""));
}

/** The Posted Charges totals row on the billing screen: gross, payer and patient. */
async function screenTotals(page: Page): Promise<{ gross: number; payer: number; patient: number }> {
  const cells = postedPanel(page).locator("tfoot td");
  return {
    gross: rupees(await cells.nth(4).innerText()),
    payer: rupees(await cells.nth(5).innerText()),
    patient: rupees(await cells.nth(6).innerText()),
  };
}

const screenGross = async (page: Page) => (await screenTotals(page)).gross;

/** The cells of a posted line: qty, rate, amount, payer, patient. */
async function lineFigures(row: Locator): Promise<{ qty: number; amount: number; payer: number; patient: number }> {
  const cells = row.locator("td");
  return {
    qty: Number((await cells.nth(2).innerText()).trim()),
    amount: rupees(await cells.nth(4).innerText()),
    payer: rupees(await cells.nth(5).innerText()),
    patient: rupees(await cells.nth(6).innerText()),
  };
}

async function lineId(row: Locator): Promise<string> {
  const id = await row.getAttribute("data-line-id");
  expect(id, "the line's id").toBeTruthy();
  return id!;
}

/** Add a manual line through the Add Charge form. */
async function addManualLine(page: Page, line: { description: string; category: string; rate: number }) {
  const addCharge = panel(page, /^Add Charge$/);
  await fillField(addCharge, /^Description/, line.description);
  await selectField(addCharge, /^Category/, line.category);
  await control(addCharge, /^Qty/).fill("1");
  await control(addCharge, /^Rate/).fill(String(line.rate));
  await addCharge.getByRole("button", { name: "Add Charge" }).click();
  await expect(lineRow(page, line.description)).toHaveCount(1);
}

/** Void the final bill from its billing screen. */
async function voidBill(page: Page) {
  await page.locator('select[name="reason"]').selectOption("Incorrect charges posted");
  await page.getByRole("button", { name: "Void Bill" }).click();
  await expect(page.getByText(/voided\. Correct the charges/)).toBeVisible();
}

/** Reverse a posted line (its row) through its own Reverse control. */
async function reverseRow(page: Page, row: Locator, description: string, reason: string, note = "") {
  await row.getByText("Reverse", { exact: true }).click();
  const form = row.locator("form");
  await form.locator('select[name="reason"]').selectOption(reason);
  if (note) await form.locator('input[name="note"]').fill(note);
  await form.getByRole("button", { name: "Reverse Charge" }).click();
  await expect(page.getByText(`Charge reversed: ${description}.`)).toBeVisible();
}

/** Reverse the one line with this description. */
async function reverseOnScreen(page: Page, description: string, reason: string, note = "") {
  await reverseRow(page, lineRow(page, description).filter({ hasNotText: "Reversal of" }), description, reason, note);
}

/* ── Crafted calls ───────────────────────────────────────────────────────── */

/**
 * A form's `$ACTION_ID_<id>` field on the page as served: what a no-JavaScript
 * submission carries. Only server-rendered forms have it, so read it off a page
 * loaded afresh (after a client-side navigation React renders the forms
 * without it).
 */
async function actionFieldOf(form: Locator, what: string): Promise<string> {
  const name = await form.locator('input[type="hidden"][name^="$ACTION_ID_"]').first().getAttribute("name");
  expect(name, what).toBeTruthy();
  return name!;
}

/** The Reverse forms' action field, from the page reloaded. */
async function reverseActionField(page: Page): Promise<string> {
  await page.reload();
  await pageShown(page);
  return actionFieldOf(page.locator('form:has(input[name="lineId"])'), "a Reverse form's action field");
}

/** The flash message the last action left for the next page, or null. */
async function flashLeft(page: Page): Promise<string | null> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_flash");
  if (!cookie) return null;
  // flash() URI-encodes the JSON and the cookie header encodes it again.
  let value = cookie.value;
  while (value.startsWith("%")) value = decodeURIComponent(value);
  return (JSON.parse(value) as { message: string }).message;
}

type CraftedPost = { actionField: string; fields: Record<string, string> };

/**
 * Post server actions as forms without JavaScript would, each to its visit's
 * billing path, from the current page with its cookies, all at the same moment.
 * Returns the flash message left behind.
 */
async function craftedPosts(page: Page, ...posts: CraftedPost[]): Promise<string | null> {
  await page.context().clearCookies({ name: "rf_flash" });
  await page.evaluate(async (posts) => {
    await Promise.all(
      posts.map(({ actionField, fields }) => {
        const body = new FormData();
        body.append(actionField, "");
        for (const [k, v] of Object.entries(fields)) body.append(k, v);
        return fetch(`/billing/${fields.encounterId}`, { method: "POST", body, cache: "no-store" });
      })
    );
  }, posts);
  return flashLeft(page);
}

/** Post reverseBillLine this way; several bodies are sent at the same moment. */
async function craftedReverse(page: Page, actionField: string, ...bodies: Record<string, string>[]): Promise<string | null> {
  return craftedPosts(page, ...bodies.map((fields) => ({ actionField, fields })));
}

/* ── Setup ───────────────────────────────────────────────────────────────── */

/**
 * A new patient's General Medicine walk-in, consulted and signed off, on the
 * billing screen as Billing. Billed to `payer` when given, else the booking
 * form's default. Returns the encounter id.
 */
async function consultedVisit(page: Page, p: NewPatient, payer?: string): Promise<string> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await bookWalkIn(page, patient.id, DEPARTMENT, undefined, payer);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const form = noteForm(page);
  await form.locator('[name="f_chief_complaint"]').fill("Cough with wheeze for four days.");
  await form.locator('[name="f_provisional_diagnosis"]').fill("Acute bronchitis.");
  await fillRemainingRequired(form, "Cough with wheeze for four days.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await page.goto(`/billing/${encounterId}`);
  await expect(page.getByRole("heading", { name: "Post Charges" })).toBeVisible();
  return encounterId;
}

/** The billed visits in the bill history whose payer is not a cash payer, by the payer named on each row. */
async function insuredBills(page: Page): Promise<string[]> {
  await page.goto("/billing/history");
  await pageShown(page);
  const billed = await page
    .locator("tbody tr")
    .filter({ has: page.locator('a[href^="/print/bill/"]') })
    .evaluateAll((rows) =>
      rows
        .filter((r) => !/cash/i.test(r.textContent ?? ""))
        .map((r) => r.querySelector('a[href^="/print/bill/"]')!.getAttribute("href")!.split("/").pop()!)
    );
  return [...new Set(billed)];
}

/**
 * On an insured billed visit with no claim yet: the id of its first line that
 * is not a consultation, not already reversed and not a reversal entry, and
 * carries a payer share, or null. Leaves the page on the visit's billing
 * screen when it finds one.
 */
async function lineToCorrect(page: Page, candidate: string): Promise<string | null> {
  await page.goto(`/insurance/claims/${candidate}`);
  const notFound = page.getByRole("heading", { name: "This page could not be found" });
  await expect(page.getByRole("heading", { level: 1 }).or(notFound).first()).toBeVisible();
  if ((await notFound.count()) > 0) return null;
  if ((await panel(page, "Raise Claim").count()) === 0) return null;
  await page.goto(`/billing/${candidate}`);
  await pageShown(page);
  if ((await page.getByRole("button", { name: "Void Bill" }).count()) === 0) return null;
  const rows = postedPanel(page).locator("tr[data-line-id]");
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    const text = await row.innerText();
    // "Reversed" marks a line reversed before, "Reversal" an entry: neither can be reversed.
    if (text.includes("Consultation") || text.includes("Reversed") || text.includes("Reversal")) continue;
    if ((await lineFigures(row)).payer > 0) return lineId(row);
  }
  return null;
}

/**
 * A new patient's visit billed to INSURER: consulted, every charge posted, a
 * procedure added and the final bill raised. Returns the encounter id; ends
 * signed in as Billing.
 */
async function newInsuredBill(page: Page): Promise<string> {
  const id = await consultedVisit(page, patients.insured, INSURER);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.")).toBeVisible();
  await addManualLine(page, WRONG);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${id}$`));
  return id;
}

/* ── The journey ─────────────────────────────────────────────────────────── */

let encounterId = "";
/** The first final bill's gross, wrong charges included. */
let firstGross = 0;
let actionField = "";

test("a wrong charge on a voided bill is reversed with a reason, refusing every other request", async ({ page }) => {
  encounterId = await consultedVisit(page, patients.main);

  // Charges posted, two of them by mistake, and the final bill raised.
  await page.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.")).toBeVisible();
  await addManualLine(page, WRONG);
  await addManualLine(page, WRONG_TOO);
  // No Reverse anywhere before a void: the bill is not final yet, nothing to correct by reversal.
  await expect(postedPanel(page).getByText("Reverse", { exact: true })).toHaveCount(0);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  firstGross = await settlementAmount(page, /^Gross Total$/);
  expect(firstGross).toBeGreaterThanOrEqual(WRONG.rate + WRONG_TOO.rate);

  // A final bill offers no Reverse.
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(postedPanel(page).getByText("Reverse", { exact: true })).toHaveCount(0);

  // Voided: every line now offers Reverse.
  await voidBill(page);
  await expect(page.locator("[data-reversal-hint]")).toBeVisible();
  const lines = await postedPanel(page).locator("tr[data-line-id]").count();
  await expect(postedPanel(page).getByText("Reverse", { exact: true })).toHaveCount(lines);
  actionField = await reverseActionField(page);
  const wrong = lineRow(page, WRONG.description);
  const wrongId = await lineId(wrong);
  const wrongFigures = await lineFigures(wrong);
  expect(wrongFigures.amount).toBe(WRONG.rate);

  // A role other than billing is refused by the server, and nothing is written.
  await signInAs(page, "nurse");
  expect(await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: REASON })).toBe(
    "Your role does not allow that action."
  );
  await signInAs(page, "doctor");
  expect(await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: REASON })).toBe(
    "Your role does not allow that action."
  );
  await signInAs(page, "billing");
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(lineRow(page, "Reversal of")).toHaveCount(0);
  expect(await screenGross(page)).toBe(firstGross);

  // A reason is required, and only one from the list.
  expect(await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: "Clerk changed mind" })).toBe(
    "Choose a reason for reversing the charge."
  );
  expect(await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: "" })).toBe(
    "Choose a reason for reversing the charge."
  );

  // A note over 300 characters is refused, never cut, and nothing is written.
  expect(LONG_NOTE.trim()).toHaveLength(301);
  expect(
    await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: REASON, note: LONG_NOTE })
  ).toBe("Nothing was reversed. Keep the note to 300 characters.");
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(lineRow(page, "Reversal of")).toHaveCount(0);
  expect(await screenGross(page)).toBe(firstGross);
  await expect(panel(page, "Bill History").getByText(`Charge reversed: ${WRONG.description}`)).toHaveCount(0);

  // Reversed on the screen, with a reason and a note.
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await reverseOnScreen(page, WRONG.description, REASON, NOTE);

  // Both lines stay: the original marked reversed, the entry negative beneath it.
  const original = lineRow(page, WRONG.description).filter({ hasNotText: "Reversal of" });
  const entry = lineRow(page, `Reversal of ${WRONG.description}`);
  await expect(original).toHaveCount(1);
  await expect(original).toContainText("Reversed");
  await expect(entry).toHaveCount(1);
  await expect(entry.locator("[data-reversal-detail]")).toContainText(REASON);
  await expect(entry.locator("[data-reversal-detail]")).toContainText(NOTE);
  const neg = (n: number) => (n === 0 ? 0 : -n);
  expect(await lineFigures(entry)).toEqual({
    qty: neg(wrongFigures.qty),
    amount: neg(wrongFigures.amount),
    payer: neg(wrongFigures.payer),
    patient: neg(wrongFigures.patient),
  });
  expect(await screenGross(page)).toBe(firstGross - WRONG.rate);
  // Neither the reversed line nor its entry can be reversed again.
  await expect(original.getByText("Reverse", { exact: true })).toHaveCount(0);
  await expect(entry.getByText("Reverse", { exact: true })).toHaveCount(0);
  // The bill's own history shows the reversal, who and why.
  const history = panel(page, "Bill History");
  await expect(history).toContainText(`Charge reversed: ${WRONG.description}`);
  await expect(history).toContainText(`Reason: ${REASON}. ${NOTE}`);

  // The same line again, its reversal entry, and another visit's line: refused, nothing written.
  const entryId = await lineId(entry);
  expect(await craftedReverse(page, actionField, { encounterId, lineId: wrongId, reason: REASON })).toBe(
    "That charge has already been reversed."
  );
  expect(await craftedReverse(page, actionField, { encounterId, lineId: entryId, reason: REASON })).toBe(
    "That line is a reversal entry. A reversal cannot itself be reversed."
  );
  // A line of another visit: the newest billed visit in the bill history.
  await page.goto("/billing/history");
  await pageShown(page);
  const otherId = await page
    .locator('a[href^="/print/bill/"]')
    .evaluateAll((as, mine) => as.map((a) => a.getAttribute("href")!.split("/").pop()!).find((id) => id !== mine), encounterId);
  expect(otherId, "another billed visit").toBeTruthy();
  await page.goto(`/billing/${otherId}`);
  await pageShown(page);
  const otherLine = await lineId(postedPanel(page).locator("tr[data-line-id]").first());
  const otherGross = await screenGross(page);
  expect(await craftedReverse(page, actionField, { encounterId, lineId: otherLine, reason: REASON })).toBe(
    "That charge is not on this bill."
  );
  // ...and on that visit itself, which is billed: refused too.
  expect(await craftedReverse(page, actionField, { encounterId: otherId!, lineId: otherLine, reason: REASON })).toBe(
    "This bill is final. Void it before reversing a charge."
  );
  await page.goto(`/billing/${otherId}`);
  await pageShown(page);
  expect(await screenGross(page)).toBe(otherGross);
  await expect(lineRow(page, "Reversal of")).toHaveCount(0);

  // Two reversals of one line sent at the same moment: exactly one is written.
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  const tooId = await lineId(lineRow(page, WRONG_TOO.description));
  const body = { encounterId, lineId: tooId, reason: "Service not provided" };
  await craftedReverse(page, actionField, body, body, body);
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(lineRow(page, `Reversal of ${WRONG_TOO.description}`)).toHaveCount(1);
  expect(await screenGross(page)).toBe(firstGross - WRONG.rate - WRONG_TOO.rate);
  await expect(panel(page, "Bill History").getByText(`Charge reversed: ${WRONG_TOO.description}`)).toHaveCount(1);
});

test("the revised bill nets the reversed charges and prints both lines; a billed visit refuses a reversal", async ({ page }) => {
  expect(encounterId, "the visit from the previous test").not.toBe("");
  await signInAs(page, "billing");
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));

  await expect(page.getByText(/-R1$/).first()).toBeVisible();
  const net = firstGross - WRONG.rate - WRONG_TOO.rate;
  expect(await settlementAmount(page, /^Gross Total$/)).toBe(net);
  // Original and reversal both printed, each saying what it is.
  const printed = (text: string) => page.locator("tbody tr").filter({ hasText: text });
  await expect(printed(WRONG.description).filter({ hasNotText: "Reversal of" })).toContainText("Reversed: see Sl.");
  const entry = printed(`Reversal of ${WRONG.description}`);
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(`Reverses Sl.`);
  await expect(entry).toContainText(REASON);
  await expect(entry).toContainText(`-₹${WRONG.rate}`);
  await expect(printed(`Reversal of ${WRONG_TOO.description}`)).toHaveCount(1);

  // The visit is billed again: a reversal sent now is refused and writes nothing.
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(postedPanel(page).getByText("Reverse", { exact: true })).toHaveCount(0);
  const consultation = await lineId(lineRow(page, `${DEPARTMENT} Consultation`));
  const lines = await postedPanel(page).locator("tr[data-line-id]").count();
  expect(await craftedReverse(page, actionField, { encounterId, lineId: consultation, reason: REASON })).toBe(
    "This bill is final. Void it before reversing a charge."
  );
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await expect(postedPanel(page).locator("tr[data-line-id]")).toHaveCount(lines);
  expect(await screenGross(page)).toBe(net);
});

test("the administrator's Audit Log shows the reversals", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/audit?entity=bill");
  await pageShown(page);
  const row = page.locator("tbody tr").filter({ hasText: `Charge reversed: ${WRONG.description}` }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("Reversed");
  await expect(row).toContainText(REASON);
});

test("reversing a manual Consultation line makes the visit consultation outstanding again", async ({ page }) => {
  const id = await consultedVisit(page, patients.consult);
  // The consultation charged by hand: the tariff's item is then possibly charged, not outstanding.
  await addManualLine(page, MANUAL_CONSULT);
  await expect(page.locator("[data-possibly-charged]")).toHaveCount(1);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${id}$`));

  await page.goto(`/billing/${id}`);
  await pageShown(page);
  await voidBill(page);
  await reverseOnScreen(page, MANUAL_CONSULT.description, "Wrong rate or quantity");

  // The reversed line charges nothing, so the visit's consultation is outstanding and holds up the bill.
  await expect(page.locator("[data-possibly-charged]")).toHaveCount(0);
  const unbilled = panel(page, "Unbilled Items");
  const tariffRow = unbilled.getByRole("row").filter({ hasText: `${DEPARTMENT} Consultation` });
  await expect(tariffRow).toHaveCount(1);
  const tariff = rupees(await tariffRow.locator("td").nth(4).innerText());
  await expect(generate(page)).toHaveCount(0);
  await expect(page.getByText("Post every outstanding charge before generating the final bill.")).toBeVisible();

  await unbilled.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.")).toBeVisible();
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${id}$`));
  await expect(page.getByText(/-R1$/).first()).toBeVisible();
  // The manual line and its reversal net to nothing: the bill is the consultation, once.
  expect(await settlementAmount(page, /^Gross Total$/)).toBe(tariff);
});

test("a Consultation line reversed as the final bill is generated: the visit is never billed without its consultation", async ({
  page,
}) => {
  const id = await consultedVisit(page, patients.race);
  // The consultation charged by hand, the bill raised and voided: Reverse and Generate Final Bill are both offered.
  await addManualLine(page, MANUAL_CONSULT);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${id}$`));
  await page.goto(`/billing/${id}`);
  await pageShown(page);
  await voidBill(page);
  const reverseField = await reverseActionField(page);
  await expect(generate(page)).toHaveCount(1);
  const generateField = await actionFieldOf(
    page.locator("form").filter({ has: generate(page) }),
    "the Generate Final Bill form's action field"
  );
  const consultation = await lineId(lineRow(page, MANUAL_CONSULT.description));

  // The manual consultation reversed and the final bill generated at the same moment.
  await craftedPosts(
    page,
    { actionField: reverseField, fields: { encounterId: id, lineId: consultation, reason: "Charged to the wrong patient or visit" } },
    { actionField: generateField, fields: { encounterId: id } }
  );

  // One landed first. Bill first: the reversal was refused. Reversal first: the
  // visit consultation is outstanding again and the bill was refused.
  await page.goto(`/billing/${id}`);
  await pageShown(page);
  const reversals = await lineRow(page, `Reversal of ${MANUAL_CONSULT.description}`).count();
  const billed = (await page.getByRole("button", { name: "Void Bill" }).count()) > 0;
  if (billed) {
    expect(reversals, "billed first, so the reversal is refused").toBe(0);
  } else {
    expect(reversals, "reversed first, so the bill is refused").toBe(1);
    await expect(generate(page)).toHaveCount(0);
    // Said in place of the button (and in the refusal's own toast).
    await expect(
      page.locator("#main-content").getByText("Post every outstanding charge before generating the final bill.")
    ).toBeVisible();
  }
});

test("an insured bill: the claim raised on the revised bill is the payer share net of the reversal", async ({ page }) => {
  // The billing desk throughout (not the administrator): the bill history, the
  // claim screen, the void, the reversal, the revised bill and the claim.
  await signInAs(page, "billing");
  let id = "";
  let targetId: string | null = null;
  for (const candidate of await insuredBills(page)) {
    if (candidate === encounterId) continue;
    targetId = await lineToCorrect(page, candidate);
    if (targetId) {
      id = candidate;
      break;
    }
  }
  if (!targetId) {
    // None in this database: raise one, a new patient's visit billed to a TPA.
    id = await newInsuredBill(page);
    targetId = await lineToCorrect(page, id);
  }
  expect(targetId, "an insured bill with no claim, carrying a non-consultation line the payer shares").toBeTruthy();
  const target = postedPanel(page).locator(`tr[data-line-id="${targetId}"]`);
  const payerBefore = (await screenTotals(page)).payer;
  const description = (await target.locator("td").nth(1).locator("span span").first().innerText()).trim();
  const figures = await lineFigures(target);

  // Billing voids it and reverses the line.
  await voidBill(page);
  await reverseRow(page, postedPanel(page).locator(`tr[data-line-id="${targetId}"]`), description, "Duplicate charge");
  await expect(postedPanel(page).locator(`tr[data-line-id="${targetId}"]`)).toContainText("Reversed");
  expect((await screenTotals(page)).payer).toBe(payerBefore - figures.payer);
  await generate(page).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${id}$`));
  const covered = await settlementAmount(page, /^Less: Covered by /);
  expect(covered).toBe(payerBefore - figures.payer);

  // The claim screen marks the reversed line and its entry as the billing screen does.
  await page.goto(`/insurance/claims/${id}`);
  await pageShown(page);
  const claimLine = page.locator(`tr[data-line-id="${targetId}"]`);
  await expect(claimLine).toContainText("Reversed");
  const sl = (await claimLine.locator("td").first().innerText()).trim();
  const claimEntry = page.locator("tr[data-line-id]").filter({ hasText: `Reversal of ${description}` });
  await expect(claimEntry).toHaveCount(1);
  await expect(claimEntry).toContainText("Reversal");
  await expect(claimEntry.locator("[data-reversal-detail]")).toContainText(`Reverses line ${sl} · Duplicate charge`);

  // The claim is raised for exactly that net payer share.
  const submit = page.getByRole("button", { name: /^Submit Claim · / });
  await expect(submit).toHaveText(new RegExp(`₹${covered.toLocaleString("en-IN")}$`));
  // Submit Claim asks once, inline, then Confirm submits (owner decision D-43 A).
  await submitClaim(page);
  await expect(page.getByText("Claim submitted to the payer.")).toBeVisible();
  await expect(page.locator("main")).toContainText(`₹${covered.toLocaleString("en-IN")}`);

  // So does the insurance desk's pre-authorisation screen.
  await signInAs(page, "insurance");
  await page.goto(`/insurance/${id}`);
  await pageShown(page);
  await expect(page.locator(`tr[data-line-id="${targetId}"]`)).toContainText("Reversed");
  const preauthEntry = page.locator("tr[data-line-id]").filter({ hasText: `Reversal of ${description}` });
  await expect(preauthEntry).toHaveCount(1);
  await expect(preauthEntry.locator("[data-reversal-detail]")).toContainText(`Reverses line ${sl} · Duplicate charge`);
});
