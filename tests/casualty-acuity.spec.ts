import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, registerPatient, signInAs, type NewPatient, type Registered } from "./support/journey";
import { rowFor } from "./support/ui";
import { chooseReceiverAndMode } from "./support/casualty";

/**
 * Casualty acuity reaches the doctor (P0-4: HMIS-004), in the browser.
 *
 * The front desk registers a red and an amber casualty arrival through the
 * casualty intake. Then:
 *
 *  1. On the doctor's queue and on the nurse's queue, the red arrival sits in
 *     the leading block of red cases, with a "Red: immediate" badge, and the
 *     amber one comes after every red case and before anyone else; the first
 *     row is a red case, and Next up (doctor) and Next to triage (nurse) name
 *     a red case.
 *  2. The doctor opens the casualty board, read only: no Register Arrival, and
 *     the intake screen is refused.
 *  3. The red arrival raises a critical casualty alert for the doctor and the
 *     nurse (/api/alerts and the header bell), by UHID, never by name; the
 *     amber one does not. The administrator's dashboard counts it.
 *  4. Once the doctor calls the red patient in, the alert clears, and the
 *     patient stays at the head of the doctor's queue until the note is signed,
 *     but Next up moves on to a patient not yet called in (the amber one is
 *     still waiting), never the one already in the room.
 *
 * Midnight carry-over (HMIS-005) is not driven here: the app stamps every
 * arrival with the server's clock, so an arrival dated yesterday cannot be
 * created through the screens. casualty-rules.spec.ts holds that date rule
 * with a fixed clock, through the same helpers the board, the queues, the
 * dashboard and the alerts use.
 *
 * Other red cases may already be waiting (the demo seeds two), so the checks
 * are about blocks of acuity, not absolute row numbers.
 *
 * WRITES DATA (two patients, two casualty arrivals; the red one is left in
 * consultation): reset the demo afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

const RED_PATIENT: NewPatient = {
  name: "Suresh Babu Natarajan",
  age: "58",
  sex: "Male",
  phone: `78${RUN}`,
  address: "14, Pillaiyar Koil Street, Saidapet, Chennai 600015",
};
const AMBER_PATIENT: NewPatient = {
  name: "Kavitha Raghunathan",
  age: "34",
  sex: "Female",
  phone: `79${RUN}`,
  address: "7, Gandhi Nagar Second Street, Adyar, Chennai 600020",
};

let red: Registered | undefined;
let amber: Registered | undefined;
/** The red arrival's triage row, as the board's `?arrived=` names it. */
let redTriageId = "";

type Note = { key: string; severity: string; text: string; href: string };

/** Triage a registered patient at the casualty door; returns the triage id. */
async function registerArrival(
  page: Page,
  p: Registered,
  level: "Red: immediate" | "Amber: urgent",
  complaint: string
): Promise<string> {
  await page.goto(`/emergency/new?patientId=${p.id}`);
  const form = page.locator('form:has(input[name="level"])');
  // Nothing clinical is pre-filled: the acuity starts unselected.
  await expect(form.locator('input[name="level"]:checked')).toHaveCount(0);
  await form.locator("label").filter({ hasText: level }).click();
  await form.locator('input[name="complaint"]').fill(complaint);
  // The consultant and the arrival mode start empty too (D-35, CR-P1).
  await chooseReceiverAndMode(form);
  await page.getByRole("button", { name: "Register Arrival" }).click();
  await page.waitForURL(/\/emergency\?arrived=\d+$/);
  const id = new URL(page.url()).searchParams.get("arrived") ?? "";
  expect(id, "the new arrival on the board").toMatch(/^\d+$/);
  return id;
}

/** Each row of the screen's queue table, top to bottom, with its acuity (null: no triage). */
async function queueRows(page: Page): Promise<{ level: string | null; text: string }[]> {
  const rows = page.locator("table tbody tr");
  await expect(rows.first()).toBeVisible();
  return rows.evaluateAll((trs) =>
    trs.map((tr) => ({
      level: tr.querySelector("[data-acuity]")?.getAttribute("data-acuity") ?? null,
      text: tr.textContent ?? "",
    }))
  );
}

/** A figure of the queue's stat strip, found by its label. */
function figure(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .first()
    .locator("xpath=..");
}

/** The red arrival in the leading block of red cases, the amber one right after every red case. */
async function expectAcuityFirst(page: Page, screen: string): Promise<number> {
  const rows = await queueRows(page);
  const r = rows.findIndex((x) => x.text.includes(red!.uhid));
  const a = rows.findIndex((x) => x.text.includes(amber!.uhid));
  expect(r, `${screen}: the red arrival is on the queue`).toBeGreaterThanOrEqual(0);
  expect(a, `${screen}: the amber arrival is on the queue, below the red one`).toBeGreaterThan(r);
  expect(
    rows.slice(0, r + 1).map((x) => x.level),
    `${screen}: only red cases at or above the red arrival`
  ).toEqual(Array(r + 1).fill("red"));
  expect(
    rows.slice(0, a + 1).every((x) => x.level === "red" || x.level === "amber"),
    `${screen}: only red or amber cases at or above the amber arrival`
  ).toBe(true);
  await expect(page.locator("table tbody tr").first().locator('[data-acuity="red"]')).toBeVisible();
  await expect(rowFor(page, red!.uhid)).toContainText("Red: immediate");
  await expect(rowFor(page, amber!.uhid)).toContainText("Amber: urgent");
  return r;
}

async function alertsFor(page: Page): Promise<Note[]> {
  const res = await page.request.get("/api/alerts");
  expect(res.ok(), "/api/alerts answers").toBe(true);
  return ((await res.json()).alerts ?? []) as Note[];
}

test("the front desk registers a red and an amber casualty arrival", async ({ page }) => {
  await signInAs(page, "front_desk");
  red = await registerPatient(page, RED_PATIENT);
  amber = await registerPatient(page, AMBER_PATIENT);

  redTriageId = await registerArrival(
    page,
    red,
    "Red: immediate",
    "Crushing central chest pain for 30 minutes, sweating"
  );
  await registerArrival(page, amber, "Amber: urgent", "Fall from a two-wheeler, swollen right wrist");

  // The board: red above amber, each acuity named in full and the red one
  // marked as waiting in words (D-41: one acuity label, never "Red · now").
  const rows = await queueRows(page);
  const r = rows.findIndex((x) => x.text.includes(red!.uhid));
  const a = rows.findIndex((x) => x.text.includes(amber!.uhid));
  expect(r).toBeGreaterThanOrEqual(0);
  expect(a).toBeGreaterThan(r);
  expect(rows[r].level, "the board names the red arrival's acuity").toBe("red");
  const redRow = rowFor(page, red.uhid);
  await expect(redRow).toContainText("Red: immediate");
  await expect(redRow).toContainText(/Waiting \d+ min/);
  await expect(redRow).not.toContainText("· now");
  await expect(rowFor(page, amber.uhid)).toContainText("Amber: urgent");
});

test("the doctor's queue puts the red arrival first with its badge, and Next up is a red case", async ({ page }) => {
  expect(red && amber, "the arrivals registered by the first test").toBeTruthy();
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  const r = await expectAcuityFirst(page, "doctor's queue");
  const nextUp = figure(page, "Next up");
  await expect(nextUp).toContainText("Red: immediate");
  // With no other red case ahead of it, Next up names this patient.
  if (r === 0) await expect(nextUp).toContainText(red!.name);
});

test("the nurse's queue puts the red arrival first with its badge, and Next to triage is a red case", async ({ page }) => {
  expect(red && amber, "the arrivals registered by the first test").toBeTruthy();
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  const r = await expectAcuityFirst(page, "nurse's queue");
  const next = figure(page, "Next to triage");
  await expect(next).toContainText("Red: immediate");
  if (r === 0) await expect(next).toContainText(red!.name);
  // The red patient is still waiting: the nurse is offered vitals for them.
  await expect(rowFor(page, red!.uhid).getByRole("link", { name: "Record Vitals" })).toBeVisible();
});

test("the doctor reads the casualty board, without the intake", async ({ page }) => {
  expect(red && amber, "the arrivals registered by the first test").toBeTruthy();
  await signInAs(page, "doctor");
  await expect(page.locator('nav a[href="/emergency"]').first()).toBeAttached();

  await page.goto("/emergency");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Casualty", exact: true })).toBeVisible();
  await expect(rowFor(page, red!.uhid)).toContainText("Red");
  await expect(rowFor(page, amber!.uhid)).toContainText("Amber");
  // Read only: the doctor is not offered the intake, and cannot open it.
  await expect(page.getByRole("link", { name: "Register Arrival" })).toHaveCount(0);
  await page.goto("/emergency/new");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
});

test("the red arrival raises a casualty alert for the doctor and the nurse; the amber one does not", async ({ page }) => {
  expect(red && amber && redTriageId, "the arrivals registered by the first test").toBeTruthy();
  for (const role of ["nurse", "doctor"] as const) {
    await signInAs(page, role);
    const alerts = await alertsFor(page);
    const mine = alerts.find((a) => a.key === `casualty-red-${redTriageId}`);
    expect(mine, `${role}: the red arrival's alert`).toBeTruthy();
    expect(mine!.severity).toBe("critical");
    expect(mine!.text).toContain(red!.uhid);
    expect(mine!.text, "header alerts carry the UHID, never the name").not.toContain(red!.name);
    expect(mine!.href, `${role}: the alert opens the casualty board`).toBe("/emergency");
    expect(alerts.some((a) => a.text.includes(amber!.uhid)), `${role}: no alert for amber`).toBe(false);
  }

  // The doctor's header bell lists it.
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toContainText(red!.uhid);
});

test("the administrator's dashboard counts the red case waiting", async ({ page }) => {
  expect(red, "the red arrival registered by the first test").toBeTruthy();
  await signInAs(page, "admin");
  // The Right now figure cards are on the dashboard's Analytics tab (#54); the strip is on both.
  await page.goto("/dashboard?tab=analytics");
  await expect(page.locator('[data-figure="casualty-waiting"]')).toContainText(/[1-9]\d* red/);
  await expect(page.getByText(/[1-9]\d* red (case|cases) waiting in Casualty/).first()).toBeVisible();
  const alerts = await alertsFor(page);
  expect(alerts.some((a) => a.key === `casualty-red-${redTriageId}`), "admin: the red arrival's alert").toBe(true);
});

test("once the doctor calls the red patient in, the alert clears and the patient stays first", async ({ page }) => {
  expect(red && amber && redTriageId, "the arrivals registered by the first test").toBeTruthy();
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await rowFor(page, red!.uhid).getByRole("button", { name: "Open Consultation" }).click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);

  const alerts = await alertsFor(page);
  expect(alerts.some((a) => a.key === `casualty-red-${redTriageId}`), "the alert has cleared").toBe(false);

  // In consultation still needs the doctor: the red block still holds it.
  await page.goto("/doctor");
  await expectAcuityFirst(page, "doctor's queue, red patient in consultation");
  await expect(rowFor(page, red!.uhid)).toContainText("In Consultation");

  // Next up names a patient not yet called in: never the red patient already
  // in the room, while the amber one is still waiting.
  const nextUp = figure(page, "Next up");
  await expect(nextUp).toBeVisible();
  await expect(nextUp).not.toContainText(red!.name);
  const rows = await queueRows(page);
  const waitingRed = rows.filter((x) => x.level === "red" && /Waiting|Vitals Done/.test(x.text)).length;
  // With no other red case waiting, the next urgent patient is an amber one.
  if (waitingRed === 0) await expect(nextUp).toContainText("Amber: urgent");
});
