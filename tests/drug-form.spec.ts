import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";
import { RUN } from "./support/journey";

/**
 * The drug master refuses a form outside the fixed list (DG-06, server part),
 * in the browser. The screen offers only DRUG_FORMS, so the off-list value is
 * sent the way a crafted post would send it: the Add Drug form (and the Edit
 * form of the seeded "Inhaler, Salbutamol") as the browser would send it,
 * with its form changed to "Inhaler". Each is refused and writes nothing: no
 * new item, and the seeded item keeps its form and rate. The pure rule is in
 * drug-form-rules.spec.ts.
 *
 * Writes nothing when the fix is in place (both posts are refused).
 */

type Fields = [string, string][];

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /, Administrator$/ }).click();
  await page.waitForURL((u) => u.pathname === "/dashboard");
}

/** Every field the form sends, as the browser would send it. */
async function fieldsOf(form: Locator): Promise<Fields> {
  await expect(form).toHaveCount(1);
  const fields = await form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
  expect(fields.some(([k]) => k.startsWith("$ACTION_ID_")), "the form posts a server action").toBe(true);
  return fields;
}

const withValue = (f: Fields, key: string, value: string): Fields => f.map(([k, v]) => [k, k === key ? value : v]);

/** One post of the fields, as a form without JavaScript sends it; redirects not followed. */
async function send(page: Page, path: string, fields: Fields): Promise<{ status: number; location: string }> {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const res = await page.request.post(path, {
    multipart: body,
    maxRedirects: 0,
    failOnStatusCode: false,
    headers: { Origin: new URL(page.url()).origin },
  });
  return { status: res.status(), location: res.headers()["location"] ?? "" };
}

const drugForm = (page: Page) => page.locator('form:has(select[name="form"])');
const row = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });

test("a new drug with a form outside the list is refused and not added", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/masters/drugs");
  await pageShown(page);
  const name = `Inhaler, Budesonide ${RUN}`;
  const form = drugForm(page);
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="strength"]').fill("200mcg/dose");
  await form.locator('input[name="unitRate"]').fill("310");
  const crafted = withValue(await fieldsOf(form), "form", "Inhaler");
  expect(crafted).toContainEqual(["form", "Inhaler"]);

  const sent = await send(page, "/masters/drugs", crafted);
  expect(sent.status).toBe(303);
  expect(new URL(sent.location, page.url()).pathname).toBe("/masters/drugs");

  await page.goto("/masters/drugs");
  await pageShown(page);
  await expect(row(page, name)).toHaveCount(0);
});

test("an existing drug edited to a form outside the list is refused: its form and rate stay as they were", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/masters/drugs");
  await pageShown(page);
  const name = "Inhaler, Salbutamol";
  const seeded = row(page, name);
  await expect(seeded).toHaveCount(1);
  const formBefore = (await seeded.locator("td").nth(1).innerText()).trim();
  const rateBefore = (await seeded.locator("td").nth(3).innerText()).trim();
  expect(formBefore).not.toBe("Inhaler");

  await page.getByRole("link", { name: `Edit ${name}`, exact: true }).click();
  // The Edit link jumps to the form (UI-38): ?edit=<id>#edit-form.
  await page.waitForURL(/\/masters\/drugs\?edit=\d+#edit-form$/);
  // The link is a client-side navigation, and a form React renders on the
  // client carries no `$ACTION_ID_` field (only server-rendered HTML does).
  // Load the edit form afresh, as a browser without script would receive it.
  // Without the #edit-form fragment: a goto to the same address with it is a
  // jump within the page, not a load.
  await page.goto(page.url().replace(/#.*$/, ""));
  await pageShown(page);
  const form = drugForm(page);
  // A different rate too, so a write of any kind would show.
  const rate = String(Number(rateBefore.replace(/[^\d]/g, "")) + 7);
  await form.locator('input[name="unitRate"]').fill(rate);
  const crafted = withValue(await fieldsOf(form), "form", "Inhaler");

  const sent = await send(page, page.url(), crafted);
  expect(sent.status).toBe(303);
  // Refused as a missing form is: back to the list. (An item in use refused for
  // changing what it is would come back to its own edit form instead.)
  const back = new URL(sent.location, page.url());
  expect(back.pathname).toBe("/masters/drugs");
  expect(back.search).toBe("");

  await page.goto("/masters/drugs");
  await pageShown(page);
  await expect(seeded.locator("td").nth(1)).toHaveText(formBefore);
  await expect(seeded.locator("td").nth(3)).toHaveText(rateBefore);
});
