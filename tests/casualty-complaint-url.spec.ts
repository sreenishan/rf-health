import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";
import { RUN, registerPatient, signInAs, type NewPatient, type Registered } from "./support/journey";
import { chooseReceiverAndMode } from "./support/casualty";

/**
 * The casualty complaint never travels in a URL (HMIS-106 residual, CR-D2;
 * owner decision D-21, option A). A refused arrival comes back to the intake
 * with the complaint in a short-lived http-only cookie tied to the patient, as
 * the booking reason does, and the page puts it back in the form and in none
 * of its links.
 *
 * Each refusal is forced with a post the way a form without JavaScript (or a
 * crafted request) sends it, the arrival form's own fields with one changed:
 * an acuity off the list, a consultant that does not exist, an arrival mode
 * off the list (CR-P1), a patient that does not exist. For each: no
 * `complaint` in the redirect; on the page it leads to, the complaint is back
 * in its box and in no link, hidden field or address. A department chosen
 * after the refusal keeps it (since D-35 it is chosen on the page, with no
 * reload and nothing in the address); another patient's intake never gets it;
 * a successful arrival clears it.
 *
 * Not forced here: the inactive-specialty refusal (it needs a specialty
 * deactivated with a consultant in it, which other specs would see) and the
 * deadlock retry; both go back through the same backToIntake as the four
 * forced here.
 *
 * WRITES DATA (two patients, one casualty arrival): run it against a
 * disposable server.
 */

test.describe.configure({ mode: "serial" });

type Fields = [string, string][];

const COMPLAINT = "Assaulted with a wooden stick, scalp laceration, bleeding";
const PEOPLE: Record<"arrival" | "other", NewPatient> = {
  arrival: { name: "Velmurugan Krishnasamy", age: "29", sex: "Male", phone: `85${RUN}`, address: "No. 3, Pillaiyar Koil Street, Cuddalore 607001" },
  other: { name: "Thenmozhi Palanivel", age: "45", sex: "Female", phone: `86${RUN}`, address: "No. 18, Anna Nagar, Villupuram 605602" },
};

let arrival: Registered;
let other: Registered;

/** Every field the form sends, as the browser would send it. */
async function fieldsOf(form: Locator): Promise<Fields> {
  await expect(form).toHaveCount(1);
  return form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
}

const withValue = (f: Fields, key: string, value: string): Fields => f.map(([k, v]) => [k, k === key ? value : v]);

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

/** The intake for `p`, filled: acuity Red, the complaint typed, a consultant and the arrival mode chosen. */
async function filledArrival(page: Page, p: Registered): Promise<Locator> {
  await page.goto(`/emergency/new?patientId=${p.id}`);
  await pageShown(page);
  const form = page.locator('form:has(input[name="level"])');
  await form.locator("label").filter({ hasText: "Red: immediate" }).click();
  await form.locator('input[name="complaint"]').fill(COMPLAINT);
  // Both start empty since D-35 and CR-P1.
  await chooseReceiverAndMode(form);
  return form;
}

const complaintBox = (page: Page) => page.locator('form:has(input[name="level"]) input[name="complaint"]');

/** The complaint is in no address on the page: its own, any link, any GET form's hidden field. */
async function expectNotInAnyAddress(page: Page) {
  const words = ["complaint", ...COMPLAINT.split(/[\s,]+/).filter((w) => w.length > 4)];
  const addresses = await page.evaluate(() => [
    location.href,
    ...[...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href),
    ...[...document.querySelectorAll('form[method="get"] input[type="hidden"]')].map(
      (i) => `${(i as HTMLInputElement).name}=${(i as HTMLInputElement).value}`
    ),
  ]);
  for (const a of addresses) {
    const plain = decodeURIComponent(a.replace(/\+/g, " ")).toLowerCase();
    for (const w of words) expect(plain, `"${w}" in ${a}`).not.toContain(w.toLowerCase());
  }
}

function expectCleanRedirect(location: string) {
  const plain = decodeURIComponent(location.replace(/\+/g, " ")).toLowerCase();
  expect(plain).not.toContain("complaint");
  expect(plain).not.toContain("assaulted");
  expect(plain).not.toContain("laceration");
}

test("setup: two patients", async ({ page }) => {
  await signInAs(page, "front_desk");
  arrival = await registerPatient(page, PEOPLE.arrival);
  other = await registerPatient(page, PEOPLE.other);
});

test("each forced refusal comes back without the complaint in any address, and with it in the form", async ({ page }) => {
  await signInAs(page, "front_desk");
  const fields = await fieldsOf(await filledArrival(page, arrival));
  expect(fields).toContainEqual(["complaint", COMPLAINT]);

  expect(fields.map(([k]) => k), "the form sends the consultant and the arrival mode chosen").toEqual(
    expect.arrayContaining(["consultantId", "arrivalMode"])
  );

  const refusals: [string, Fields][] = [
    ["an acuity off the list", withValue(fields, "level", "purple")],
    ["a consultant that does not exist", withValue(fields, "consultantId", "987654")],
    // CR-P1 (with D-35): refused, never recorded as a walk-in.
    ["an arrival mode off the list", withValue(fields, "arrivalMode", "Ambulancee")],
  ];
  for (const [what, crafted] of refusals) {
    await test.step(what, async () => {
      const location = await send(page, crafted);
      expectCleanRedirect(location);
      const back = new URL(location, page.url());
      expect(back.pathname).toBe("/emergency/new");
      expect(back.searchParams.get("refused")).toBe("1");
      expect(back.searchParams.get("patientId")).toBe(arrival.id);

      await page.goto(back.pathname + back.search);
      await pageShown(page);
      await expect(complaintBox(page)).toHaveValue(COMPLAINT);
      await expectNotInAnyAddress(page);
    });
  }

  await test.step("a patient that does not exist", async () => {
    const location = await send(page, withValue(fields, "patientId", "987654"));
    expectCleanRedirect(location);
    expect(new URL(location, page.url()).pathname).toBe("/emergency/new");
  });

  // The kept cookie is the server's alone, scoped to the intake.
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_casualty_complaint");
  expect(cookie, "the complaint is kept in a cookie").toBeTruthy();
  expect(cookie!.httpOnly).toBe(true);
  expect(cookie!.path).toBe("/emergency/new");
});

test("after a refusal, choosing another department keeps the complaint; another patient's intake never gets it", async ({ page }) => {
  await signInAs(page, "front_desk");
  const fields = await fieldsOf(await filledArrival(page, arrival));
  const location = await send(page, withValue(fields, "level", "purple"));
  await page.goto(location);
  await pageShown(page);
  await expect(complaintBox(page)).toHaveValue(COMPLAINT);

  // D-35: a department is chosen on the page, never by a link that reloads it.
  await expect(page.locator('a[href^="/emergency/new?"][href*="department="]')).toHaveCount(0);
  const before = page.url();
  const departments = page.getByRole("group", { name: "Department" });
  // The first department after "All departments".
  const name = (await departments.getByRole("button").nth(1).innerText()).trim();
  const chip = departments.getByRole("button", { name, exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  expect(page.url(), "no reload, nothing added to the address").toBe(before);
  await expect(complaintBox(page)).toHaveValue(COMPLAINT);
  await expectNotInAnyAddress(page);

  // The same refusal flag for someone else: their form starts empty.
  await page.goto(`/emergency/new?refused=1&patientId=${other.id}`);
  await pageShown(page);
  await expect(complaintBox(page)).toHaveValue("");
});

test("a registered arrival clears the kept complaint", async ({ page }) => {
  await signInAs(page, "front_desk");
  // A refusal first, so there is a kept complaint to clear: every test starts
  // in a new browser context (serial mode only fixes the order), with no
  // cookie from the tests above. page.request shares this context's cookies.
  const fields = await fieldsOf(await filledArrival(page, arrival));
  await send(page, withValue(fields, "level", "purple"));
  expect(
    (await page.context().cookies()).find((c) => c.name === "rf_casualty_complaint"),
    "the refusal kept the complaint"
  ).toBeTruthy();

  await filledArrival(page, arrival);
  await page.getByRole("button", { name: "Register Arrival" }).click();
  await page.waitForURL((u) => u.pathname === "/emergency" && u.searchParams.has("arrived"));
  expectCleanRedirect(page.url());
  expect(
    (await page.context().cookies()).find((c) => c.name === "rf_casualty_complaint"),
    "the registered arrival cleared it"
  ).toBeUndefined();

  await page.goto(`/emergency/new?refused=1&patientId=${arrival.id}`);
  await pageShown(page);
  await expect(complaintBox(page)).toHaveValue("");
});
