import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, rowFor } from "./support/ui";
import { RUN, registerPatient, signInAs, type NewPatient, type Registered } from "./support/journey";
import { chooseReceiverAndMode } from "./support/casualty";

/**
 * Casualty Arrival: the receiving consultant is chosen on the page (D-35,
 * owner decision C; UI-13, CD-3), and nothing consequential starts chosen
 * (CR-P1), in the browser.
 *
 *  1. The intake opens with no acuity, no consultant and no arrival mode
 *     chosen; every department's consultants are on screen ("All
 *     departments"); no department or consultant is a link that reloads the
 *     page. The payer default is unchanged (the owner's choice is still open).
 *  2. Choosing a department and a consultant after the acuity and the
 *     complaint never reloads the page and never changes its address: the
 *     acuity and the complaint stay as entered. A consultant chosen in one
 *     department stays chosen when another department is shown, and the panel
 *     and the closing sentence name them.
 *  3. Without a consultant, or without an arrival mode, the form is not valid,
 *     so the browser sends nothing.
 *  4. Sent anyway (a crafted post, or a form without JavaScript): an arrival
 *     mode off the list, no arrival mode, or no consultant, is refused and
 *     nothing is registered; the intake it comes back to has the acuity and the
 *     consultant chosen again, and the arrival mode still empty.
 *  5. Registered with a consultant and an arrival mode chosen: the board shows
 *     the arrival under that consultant, with that mode.
 *
 * WRITES DATA (one patient, one green casualty arrival under a consultant
 * chosen here): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });

type Fields = [string, string][];

const COMPLAINT = "Fall from a ladder at work, pain in the left ankle";
const PERSON: NewPatient = {
  name: "Arulmozhi Chinnasamy",
  age: "47",
  sex: "Female",
  phone: `99${RUN}`,
  address: "No. 9, Kamarajar Salai, Madurai 625009",
};

let p: Registered;

const arrivalForm = (page: Page) => page.locator('form:has(input[name="level"])');
const departments = (page: Page) => page.getByRole("group", { name: "Department" });

async function openIntake(page: Page, query = `patientId=${p.id}`): Promise<Locator> {
  await page.goto(`/emergency/new?${query}`);
  await pageShown(page);
  const form = arrivalForm(page);
  await expect(form).toHaveCount(1);
  return form;
}

/** Every field the form sends, as the browser would send it. */
async function fieldsOf(form: Locator): Promise<Fields> {
  return form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
}

/** One post of the fields to the intake, from the signed-in page; the redirect it answers with (not followed). */
async function send(page: Page, fields: Fields): Promise<string> {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const res = await page.request.post("/emergency/new", {
    multipart: body,
    maxRedirects: 0,
    failOnStatusCode: false,
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(res.status()).toBe(303);
  return res.headers()["location"] ?? "";
}

const formIsValid = (form: Locator) => form.evaluate((f) => (f as HTMLFormElement).checkValidity());

test("setup: one patient", async ({ page }) => {
  await signInAs(page, "front_desk");
  p = await registerPatient(page, PERSON);
});

test("the intake opens with no acuity, no consultant and no arrival mode chosen, every department on screen", async ({ page }) => {
  await signInAs(page, "front_desk");
  const form = await openIntake(page);

  await expect(form.locator('input[name="level"]:checked')).toHaveCount(0);
  await expect(form.locator('input[name="consultantId"]')).not.toHaveCount(0);
  await expect(form.locator('input[name="consultantId"]:checked')).toHaveCount(0);
  await expect(form.locator('input[type="hidden"][name="consultantId"]')).toHaveCount(0);
  await expect(form.locator('select[name="arrivalMode"]')).toHaveValue("");
  await expect(page.locator("[data-receiving-consultant]")).toHaveText("No consultant chosen");

  // "All departments" is the view it opens on: every consultant is on screen.
  await expect(departments(page).getByRole("button", { name: "All departments" })).toHaveAttribute("aria-pressed", "true");
  const all = await form.locator('input[name="consultantId"]').count();
  await expect(form.locator('label:visible:has(input[name="consultantId"])')).toHaveCount(all);

  // No department or consultant is a link that reloads the page (the old chips carried the form in the address).
  await expect(page.locator('a[href^="/emergency/new?"][href*="department="]')).toHaveCount(0);
  await expect(page.locator('a[href^="/emergency/new?"][href*="consultantId="]')).toHaveCount(0);

  // The payer default is the owner's still-open choice (D-35): unchanged, the cash payer.
  await expect(form.locator('select[name="payerId"]')).not.toHaveValue("");

  // No page breadcrumb under the header's own: one breadcrumb navigation on the page.
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
});

test("choosing a department and a consultant keeps the acuity and the complaint, with no reload and no address change", async ({ page }) => {
  await signInAs(page, "front_desk");
  const form = await openIntake(page);
  await form.locator("label").filter({ hasText: "Red: immediate" }).click();
  await form.locator('input[name="complaint"]').fill(COMPLAINT);

  // A marker on the window: a reload would clear it.
  await page.evaluate(() => ((window as unknown as { __intake?: number }).__intake = 1));
  const address = page.url();

  const chips = departments(page).getByRole("button");
  expect(await chips.count(), "All departments and at least two departments").toBeGreaterThanOrEqual(3);
  const first = (await chips.nth(1).innerText()).trim();
  const second = (await chips.nth(2).innerText()).trim();

  // One department shown: only its consultants are on screen.
  await departments(page).getByRole("button", { name: first, exact: true }).click();
  await expect(departments(page).getByRole("button", { name: first, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(form.locator("fieldset:visible:has(input[name='consultantId'])")).toHaveCount(1);
  const chosen = await chooseReceiverAndMode(form);
  await expect(page.locator("[data-receiving-consultant]")).toHaveText(`${chosen}, ${first}`);

  // Another department shown: the consultant chosen stays chosen, and is named.
  await departments(page).getByRole("button", { name: second, exact: true }).click();
  await expect(form.locator('input[name="consultantId"]:checked')).toHaveCount(1);
  await expect(page.locator("[data-receiving-consultant]")).toHaveText(`${chosen}, ${first}`);
  await expect(form).toContainText(`under ${chosen} at Waiting`);

  // Choosing there replaces the choice: still exactly one.
  const other = await chooseReceiverAndMode(form);
  expect(other).not.toBe(chosen);
  await expect(form.locator('input[name="consultantId"]:checked')).toHaveCount(1);
  await expect(page.locator("[data-receiving-consultant]")).toHaveText(`${other}, ${second}`);
  await expect(form).toContainText(`under ${other} at Waiting`);

  // Nothing reloaded, nothing went into the address, nothing entered was lost.
  expect(await page.evaluate(() => (window as unknown as { __intake?: number }).__intake)).toBe(1);
  expect(page.url()).toBe(address);
  await expect(form.locator('input[name="level"][value="red"]')).toBeChecked();
  await expect(form.locator('input[name="complaint"]')).toHaveValue(COMPLAINT);
});

test("without a consultant or an arrival mode the form is not valid, so nothing is sent", async ({ page }) => {
  await signInAs(page, "front_desk");
  const form = await openIntake(page);
  await form.locator("label").filter({ hasText: "Amber: urgent" }).click();
  await form.locator('input[name="complaint"]').fill(COMPLAINT);
  expect(await formIsValid(form), "no consultant, no arrival mode").toBe(false);
  await expect(form.locator('input[name="consultantId"]:invalid').first()).toBeAttached();
  await expect(form.locator('select[name="arrivalMode"]:invalid')).toHaveCount(1);

  await form.locator('label:visible:has(input[name="consultantId"])').first().click();
  expect(await formIsValid(form), "a consultant, no arrival mode").toBe(false);

  await form.locator('select[name="arrivalMode"]').selectOption("Ambulance");
  expect(await formIsValid(form), "everything chosen").toBe(true);
});

test("an arrival mode off the list or missing, or no consultant, is refused and nothing is registered (CR-P1)", async ({ page }) => {
  await signInAs(page, "front_desk");
  const form = await openIntake(page);
  await form.locator("label").filter({ hasText: "Green: standard" }).click();
  await form.locator('input[name="complaint"]').fill(COMPLAINT);
  await chooseReceiverAndMode(form, { mode: "Ambulance" });
  const fields = await fieldsOf(form);
  const consultantId = fields.find(([k]) => k === "consultantId")?.[1] ?? "";
  expect(consultantId, "the consultant chosen is sent").toMatch(/^\d+$/);

  const crafted: [string, Fields][] = [
    ["an arrival mode off the list", fields.map(([k, v]) => [k, k === "arrivalMode" ? "Ambulancee" : v])],
    ["no arrival mode", fields.filter(([k]) => k !== "arrivalMode")],
    ["an empty arrival mode", fields.map(([k, v]) => [k, k === "arrivalMode" ? "" : v])],
    ["no consultant", fields.filter(([k]) => k !== "consultantId")],
  ];
  for (const [what, f] of crafted) {
    await test.step(what, async () => {
      const back = new URL(await send(page, f), page.url());
      expect(back.pathname, `${what}: back to the intake`).toBe("/emergency/new");
      expect(back.searchParams.get("refused")).toBe("1");
      expect(back.searchParams.get("patientId")).toBe(p.id);
    });
  }

  await page.goto("/emergency");
  await pageShown(page);
  await expect(rowFor(page, p.uhid), "nothing registered").toHaveCount(0);

  // Back at the intake from a refusal: the acuity and the consultant it carried are chosen again; the mode is not.
  const back = await openIntake(page, `refused=1&patientId=${p.id}&consultantId=${consultantId}&level=green`);
  await expect(back.locator('input[name="level"][value="green"]')).toBeChecked();
  await expect(back.locator(`input[name="consultantId"][value="${consultantId}"]`)).toBeChecked();
  await expect(back.locator('input[name="consultantId"]:checked')).toHaveCount(1);
  await expect(back.locator('select[name="arrivalMode"]')).toHaveValue("");
  await expect(back.locator('input[name="complaint"]')).toHaveValue(COMPLAINT);
});

test("registered with a consultant and an arrival mode chosen, the board shows both", async ({ page }) => {
  await signInAs(page, "front_desk");
  const form = await openIntake(page);
  await form.locator("label").filter({ hasText: "Green: standard" }).click();
  await form.locator('input[name="complaint"]').fill(COMPLAINT);
  // A consultant of the last department, after narrowing to it: the choice is the form's, not the first on the list.
  const chips = departments(page).getByRole("button");
  const last = (await chips.nth((await chips.count()) - 1).innerText()).trim();
  await departments(page).getByRole("button", { name: last, exact: true }).click();
  const chosen = await chooseReceiverAndMode(form, { mode: "Police case" });

  await page.getByRole("button", { name: "Register Arrival" }).click();
  await page.waitForURL((u) => u.pathname === "/emergency" && u.searchParams.has("arrived"));
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Green: standard");
  await expect(row).toContainText(chosen);
  await expect(row).toContainText("Police case");
});
