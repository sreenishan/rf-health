import { test, expect, type Page } from "@playwright/test";
import { verhoeffCheckDigit } from "../src/lib/aadhaar";
import { RUN, signInAs } from "./support/journey";

/**
 * Aadhaar at registration, in the browser (owner decisions, 24 Nov 2026):
 *  - Register Patient refuses a missing or invalid number, and the form comes
 *    back with everything else typed but never the number (not in the URL,
 *    the page, a cookie);
 *  - a number already on another patient is refused naming that patient's
 *    UHID, linked;
 *  - the record shows it masked (XXXX XXXX 1234), the quick view's data too,
 *    and a patient without one "Aadhaar: not recorded";
 *  - the administrator alone sees "Show full Aadhaar", which shows it once and
 *    is on the record's history as "Aadhaar viewed"; the front desk has no
 *    such button;
 *  - the casualty quick registration still registers without a number and
 *    returns to the casualty intake, the record saying so;
 *  - Edit Details adds a number to a patient who has none.
 * Every number is generated for this run (valid, random), never a fixed one.
 */

test.describe.configure({ mode: "serial" });

function validAadhaar(): string {
  let body = String(2 + Math.floor(Math.random() * 8));
  for (let i = 0; i < 10; i++) body += String(Math.floor(Math.random() * 10));
  return body + verhoeffCheckDigit(body);
}
const grouped = (n: string) => `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
const masked = (n: string) => `XXXX XXXX ${n.slice(8)}`;

let seq = 0;
function person(label: string) {
  seq += 1;
  return {
    name: `Aadhaar ${label} ${RUN}`,
    phone: `7${RUN}${seq}`.slice(0, 10),
    address: "No. 21, Car Street, Triplicane, Chennai 600005",
  };
}

/** Fill Register Patient (the casualty one with `casualty`), consent ticked, and send it. */
async function submitRegistration(
  page: Page,
  p: { name: string; phone: string; address: string },
  aadhaar: string | null,
  opts: { casualty?: boolean; skipBrowserRequired?: boolean } = {}
) {
  if (!opts.casualty) await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(p.name);
  await form.locator('input[name="age"]').fill("44");
  await form.locator('select[name="sex"]').selectOption({ label: "Female" });
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('textarea[name="address"]').fill(p.address);
  if (aadhaar !== null) await page.getByLabel("Aadhaar Number").fill(aadhaar);
  if (opts.skipBrowserRequired) {
    // What a form without the browser's check (or a crafted post) sends: the server refuses it itself.
    await form.locator('input[name="aadhaar"]').evaluate((el) => el.removeAttribute("required"));
  }
  await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
}

async function landOnRecord(page: Page): Promise<{ id: string; uhid: string }> {
  await page.waitForURL(/\/patients\/\d+$/);
  const id = page.url().match(/\/patients\/(\d+)$/)![1];
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  return { id, uhid };
}

/** The typed number is nowhere: URL, page, cookies. */
async function expectNoEcho(page: Page, n: string) {
  expect(page.url()).not.toContain(n.slice(0, 6));
  expect(page.url()).not.toContain(n.slice(-4));
  const html = await page.content();
  expect(html).not.toContain(n);
  expect(html).not.toContain(grouped(n));
  for (const c of await page.context().cookies()) {
    const v = decodeURIComponent(c.value);
    expect(v, c.name).not.toContain(n);
    expect(v, c.name).not.toContain(n.slice(-4));
  }
  await expect(page.locator('input[name="aadhaar"]')).toHaveValue("");
}

const first = { n: validAadhaar(), p: person("First"), id: "", uhid: "" };
const casualty = { p: person("Casualty"), id: "" };

test("Register Patient: the field is there, required, numeric, with its placeholder; no OTP", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/patients/new");
  const field = page.getByLabel("Aadhaar Number");
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute("name", "aadhaar");
  await expect(field).toHaveAttribute("required", "");
  await expect(field).toHaveAttribute("inputmode", "numeric");
  await expect(field).toHaveAttribute("autocomplete", "off");
  await expect(field).toHaveAttribute("placeholder", "XXXX XXXX XXXX");
  await expect(page.getByRole("button", { name: /OTP/i })).toHaveCount(0);
});

test("a missing or invalid number is refused, and the form comes back without it", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = person("Refused");

  await submitRegistration(page, p, null, { skipBrowserRequired: true });
  await page.waitForURL(/\/patients\/new\?aadhaar=required/);
  await expect(page.locator("[data-aadhaar-error]")).toContainText("Aadhaar number is required");
  await expect(page.locator('input[name="name"]')).toHaveValue(p.name);
  await expect(page.locator('input[name="aadhaar"]')).toHaveValue("");

  const n = validAadhaar();
  const bad = n.slice(0, 11) + String((Number(n[11]) + 1) % 10);
  await submitRegistration(page, p, grouped(bad));
  await page.waitForURL(/\/patients\/new\?aadhaar=invalid/);
  await expect(page.locator("[data-aadhaar-error]")).toContainText("Enter a valid 12-digit Aadhaar number");
  // What else was typed comes back (cookie, never the URL); the number does not.
  await expect(page.locator('input[name="name"]')).toHaveValue(p.name);
  await expect(page.locator('input[name="phone"]')).toHaveValue(p.phone);
  await expectNoEcho(page, bad);

  // Starting with 1: refused too.
  const body = "1" + n.slice(1, 11);
  await submitRegistration(page, p, body + verhoeffCheckDigit(body));
  await page.waitForURL(/\/patients\/new\?aadhaar=invalid/);
  await expectNoEcho(page, body + verhoeffCheckDigit(body));
});

test("a valid number registers the patient; the record shows it masked, and the history says recorded", async ({ page }) => {
  await signInAs(page, "front_desk");
  await submitRegistration(page, first.p, grouped(first.n).replace(/ /g, "-"));
  Object.assign(first, await landOnRecord(page));
  await expect(page.locator("[data-aadhaar-status]")).toHaveText(`Aadhaar: ${masked(first.n)}`);
  const html = await page.content();
  expect(html).not.toContain(first.n);
  expect(html).not.toContain(grouped(first.n));
  // The front desk is offered no reveal.
  await expect(page.getByRole("button", { name: "Show full Aadhaar" })).toHaveCount(0);
  // The quick view's data: masked, never the number.
  const summary = await (await page.request.get(`/api/patients/${first.id}/summary`)).json();
  expect(summary.patient.aadhaar).toBe(masked(first.n));
  expect(JSON.stringify(summary)).not.toContain(first.n);

  await page.goto(`/patients/${first.id}?tab=history`);
  await expect(page.getByText("Aadhaar recorded").first()).toBeVisible();
});

test("the same number again is refused, naming and linking the patient who has it", async ({ page }) => {
  await signInAs(page, "front_desk");
  await submitRegistration(page, person("Duplicate"), first.n);
  await page.waitForURL(/\/patients\/new\?aadhaar=duplicate&holder=\d+/);
  const error = page.locator("[data-aadhaar-error]");
  await expect(error).toContainText(`A patient with this Aadhaar number is already registered: ${first.uhid}`);
  await expect(error.getByRole("link", { name: first.uhid })).toHaveAttribute("href", `/patients/${first.id}`);
  await expectNoEcho(page, first.n);
});

test("the administrator alone reveals the full number, once, and the view is on the history", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto(`/patients/${first.id}`);
  await expect(page.locator("[data-aadhaar-status]")).toHaveText(`Aadhaar: ${masked(first.n)}`);
  expect(await page.content()).not.toContain(grouped(first.n));
  await page.getByRole("button", { name: "Show full Aadhaar" }).click();
  await expect(page.locator("[data-aadhaar-full]")).toContainText(grouped(first.n));
  // Not kept: a reload shows it masked again.
  await page.reload();
  await expect(page.locator("[data-aadhaar-full]")).toHaveCount(0);
  expect(await page.content()).not.toContain(grouped(first.n));

  await page.goto(`/patients/${first.id}?tab=history`);
  await expect(page.getByText("Aadhaar viewed").first()).toBeVisible();
  expect(await page.content()).not.toContain(grouped(first.n));

  // Any other role: no button.
  for (const role of ["front_desk", "doctor"] as const) {
    await signInAs(page, role);
    await page.goto(`/patients/${first.id}`);
    await expect(page.locator("[data-aadhaar-status]")).toHaveText(`Aadhaar: ${masked(first.n)}`);
    await expect(page.getByRole("button", { name: "Show full Aadhaar" })).toHaveCount(0);
  }
});

test("casualty quick registration still registers without a number, back to the casualty intake", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/emergency/new?q=${encodeURIComponent(casualty.p.name)}`);
  const link = page.getByRole("main").getByRole("link", { name: "Register Patient" });
  await expect(link).toHaveAttribute("href", "/patients/new?casualty=1");
  await link.click();
  await page.waitForURL((u) => u.pathname === "/patients/new" && u.searchParams.get("casualty") === "1");
  await expect(page.getByLabel("Aadhaar Number")).not.toHaveAttribute("required", "");
  await submitRegistration(page, casualty.p, null, { casualty: true });
  await page.waitForURL(/\/emergency\/new\?patientId=\d+/);
  casualty.id = new URL(page.url()).searchParams.get("patientId")!;
  await expect(page.getByText(casualty.p.name).first()).toBeVisible();

  await page.goto(`/patients/${casualty.id}`);
  await expect(page.locator("[data-aadhaar-status]")).toHaveText("Aadhaar: not recorded — registered via Casualty");
  await page.goto(`/patients/${casualty.id}?tab=history`);
  await expect(page.getByText("Registered without Aadhaar (casualty)").first()).toBeVisible();
});

test("the casualty flag is not a way round the rule: a plain registration sent with it but no number is refused for the administrator", async ({ page }) => {
  // The administrator registers patients but not casualty arrivals: casualty=1 does not exempt it.
  await signInAs(page, "admin");
  await page.goto("/patients/new?casualty=1");
  await expect(page.getByLabel("Aadhaar Number")).toHaveAttribute("required", "");
  await submitRegistration(page, person("Admin casualty"), null, { casualty: true, skipBrowserRequired: true });
  await page.waitForURL(/\/patients\/new\?aadhaar=required/);
});

test("Edit Details adds a number to a patient who has none; a seeded patient shows not recorded", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/patients/1");
  await expect(page.locator("[data-aadhaar-status]")).toHaveText("Aadhaar: not recorded");

  const n = validAadhaar();
  await page.goto(`/patients/${casualty.id}/edit`);
  await expect(page.locator("[data-aadhaar-status]")).toHaveText("Aadhaar: not recorded");
  await expect(page.getByLabel("Aadhaar Number")).not.toHaveAttribute("required", "");
  // The number already on another patient is refused here too.
  await page.getByLabel("Aadhaar Number").fill(first.n);
  await page.locator('select[name="reason"]').selectOption({ label: "Patient provided updated details" });
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(new RegExp(`/patients/${casualty.id}/edit\\?aadhaar=duplicate`));
  await expect(page.locator("[data-aadhaar-error]")).toContainText(`A patient with this Aadhaar number is already registered: ${first.uhid}`);
  await expectNoEcho(page, first.n);

  await page.getByLabel("Aadhaar Number").fill(grouped(n));
  await page.locator('select[name="reason"]').selectOption({ label: "Patient provided updated details" });
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(new RegExp(`/patients/${casualty.id}\\?tab=history`));
  await expect(page.getByText("Aadhaar recorded").first()).toBeVisible();
  await page.goto(`/patients/${casualty.id}`);
  await expect(page.locator("[data-aadhaar-status]")).toHaveText(`Aadhaar: ${masked(n)}`);
  expect(await page.content()).not.toContain(n);
});
