import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type Registered } from "./support/journey";
import { fillField, pageShown, rowFor } from "./support/ui";

/**
 * D-36 (owner decision A, CD-2 / D3-2), the nurse's half: on the nurse's OPD
 * queue, tapping a waiting patient's name opens Record Vitals, as the row's
 * own Record Vitals button does, and the UHID beside it opens the patient's
 * record (UI-06). Nothing else moves:
 *
 *  1. Waiting, as the nurse: the name (the row's first link) points at the
 *     visit's /nurse/vitals/<id>, the same address as Record Vitals, and
 *     opens the vitals form; the UHID links to /patients/<id>.
 *  2. Once vitals are on file (Vitals Done), the name points at the record
 *     again and the UHID is plain text: only a waiting visit sends the name
 *     to the vitals form.
 *  3. The administrator, who records no vitals (D-09), keeps the name on the
 *     record and has no UHID link.
 *  4. The rule in the source: the name goes to the vitals form exactly when
 *     the row offers Record Vitals (takesVitals and waiting).
 *
 * The doctor's half of D-36 (a name tap marks In Consultation) lives on
 * /doctor and is not driven here.
 *
 * WRITES DATA (one patient, one walk-in visit, one vitals set): run it on a
 * disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const REPO = path.resolve(__dirname, "..");

let patient: Registered;
let vitalsHref = "";

test("set up: a waiting walk-in on the nurse's queue", async ({ page }) => {
  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Muthulakshmi Arumugam ${RUN.slice(-4)}`,
    age: "41",
    sex: "Female",
    phone: `69${RUN}`,
    address: "No. 3, Anna Salai, Tiruchirappalli 620001",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);
});

test("a waiting patient's name opens Record Vitals for the nurse; the UHID opens the record", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  const row = rowFor(page, patient.uhid);
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Waiting", { exact: true })).toBeVisible();

  vitalsHref = (await row.getByRole("link", { name: "Record Vitals" }).getAttribute("href")) ?? "";
  expect(vitalsHref).toMatch(/^\/nurse\/vitals\/\d+$/);
  const name = row.getByRole("link").first();
  await expect(name).toHaveText(patient.name);
  await expect(name).toHaveAttribute("href", vitalsHref);
  await expect(row.getByRole("link", { name: patient.uhid, exact: true })).toHaveAttribute("href", `/patients/${patient.id}`);

  await name.click();
  await page.waitForURL(new RegExp(`${vitalsHref}$`));
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Record Vitals" })).toBeVisible();
  await expect(page.locator('form:has(input[name="bp"])')).toHaveCount(1);
});

test("once vitals are on file the name opens the record again", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(vitalsHref);
  await pageShown(page);
  const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
  await fillField(form, /^BP/, "126/82");
  await fillField(form, /^Pulse/, "80");
  await form.getByRole("button", { name: "Save Vitals" }).click();
  await page.waitForURL(/\/nurse$/);

  const row = rowFor(page, patient.uhid);
  await expect(row).toContainText("Vitals Done");
  await expect(row.getByRole("link").first()).toHaveAttribute("href", `/patients/${patient.id}`);
  await expect(row.getByRole("link", { name: patient.uhid, exact: true })).toHaveCount(0);
});

test("the administrator's name link stays on the record", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/nurse");
  await pageShown(page);
  const row = rowFor(page, patient.uhid);
  await expect(row.getByRole("link").first()).toHaveAttribute("href", `/patients/${patient.id}`);
  await expect(row.getByRole("link", { name: patient.uhid, exact: true })).toHaveCount(0);
});

test("the name goes to the vitals form exactly when the row offers Record Vitals", () => {
  const queue = fs.readFileSync(path.join(REPO, "src/app/(app)/nurse/page.tsx"), "utf8").replace(/\r\n/g, "\n");
  expect(queue).toContain("const nameToVitals = takesVitals && r.status === WAITING;");
  expect(queue).toContain("href={nameToVitals ? `/nurse/vitals/${r.encounterId}` : `/patients/${r.patientId}`}");
  expect(queue).toContain("uhidHref={nameToVitals ? `/patients/${r.patientId}` : undefined}");
  // Record Vitals itself is still offered on the same condition (void-reopen-rules.spec.ts holds the chain).
  expect(queue).toContain(") : !takesVitals ? null : r.status === WAITING ? (");
});
