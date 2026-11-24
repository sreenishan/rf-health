import { expect, test, type Locator, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { generateFinalBill } from "./support/final-bill";
import { fillField, fillRemainingRequired, loginAs, panel, pickProfile, selectField, switchRole } from "./support/ui";
import {
  formatBillNo,
  formatClaimNo,
  formatPreauthNo,
  formatUhid,
  istYear,
} from "../src/lib/numbering";

/**
 * Laboratory bench, administrator protection and record-date numbering.
 *
 *  1. Numbering (no browser, no database): the year in a UHID, bill, pre-auth
 *     or claim number is the IST year of the record's own date, with the
 *     31 December / 1 January boundary at 18:30 UTC, and every 2026 record
 *     keeps exactly the number the fixed 2026 constant gave it.
 *  2. The only active administrator cannot be demoted (here, by themselves),
 *     and an unknown role value is refused rather than defaulted. Nothing is
 *     written: both saves are refused.
 *  3. A visit billed before its sample was drawn still has the order on the
 *     lab bench, marked "Visit closed", and the bench collects it.
 *     WRITES DATA (one patient, one OPD visit, one lab order, one bill and one
 *     sample per run), like the demo journey: reset the demo afterwards for a
 *     clean demo.
 *  4. A printed lab report's Lab No is the sample number stored when the tube
 *     was labelled, the one the bench lists. Read-only.
 */

/* ── 1 · Numbering ───────────────────────────────────────────────────────── */

test.describe("record-date numbering", () => {
  test("istYear turns over at midnight India time, not UTC or server time", () => {
    // 31 Dec 2026 23:59:59.999 IST is 18:29:59.999 UTC; one millisecond later it is 2027 in India.
    expect(istYear(new Date("2026-12-31T18:29:59.999Z"))).toBe(2026);
    expect(istYear(new Date("2026-12-31T18:30:00.000Z"))).toBe(2027);
    expect(istYear(new Date("2026-12-31T23:59:59+05:30"))).toBe(2026);
    expect(istYear(new Date("2027-01-01T00:00:00+05:30"))).toBe(2027);
    // 01:30 IST on 1 January is still 31 December in UTC: the year is India's.
    expect(istYear(new Date("2026-12-31T20:00:00Z"))).toBe(2027);
    // The year before, the same boundary.
    expect(istYear(new Date("2025-12-31T18:29:59.999Z"))).toBe(2025);
    expect(istYear(new Date("2025-12-31T18:30:00.000Z"))).toBe(2026);
    // Mid-year and the first instant of the year.
    expect(istYear(new Date("2026-07-01T12:00:00+05:30"))).toBe(2026);
    expect(istYear(new Date("2026-01-01T00:00:00+05:30"))).toBe(2026);
    expect(() => istYear(new Date("not a date"))).toThrow();
  });

  test("each number takes the year of its own record date", () => {
    const lastOf2026 = new Date("2026-12-31T23:59:00+05:30");
    const firstOf2027 = new Date("2027-01-01T00:01:00+05:30");

    expect(formatUhid(42, lastOf2026)).toBe("RFH/2026/00042");
    expect(formatUhid(42, firstOf2027)).toBe("RFH/2027/00042");

    expect(formatBillNo(42, lastOf2026, 0)).toBe("RFH/B/2026/00042");
    expect(formatBillNo(42, lastOf2026, 1)).toBe("RFH/B/2026/00042-R1");
    expect(formatBillNo(42, firstOf2027, 2)).toBe("RFH/B/2027/00042-R2");

    expect(formatPreauthNo(7, lastOf2026)).toBe("RFH/PA/2026/00007");
    expect(formatPreauthNo(7, firstOf2027)).toBe("RFH/PA/2027/00007");
    expect(formatClaimNo(7, lastOf2026)).toBe("RFH/CL/2026/00007");
    expect(formatClaimNo(7, firstOf2027)).toBe("RFH/CL/2027/00007");

    // A serial past five digits is not cut.
    expect(formatUhid(123456, lastOf2026)).toBe("RFH/2026/123456");
  });

  test("every record dated in 2026 (IST) keeps the number the fixed 2026 year gave it", () => {
    // The numbers before this change, built from the removed UHID_YEAR = 2026.
    const legacy = {
      uhid: (n: number) => `RFH/2026/${String(n).padStart(5, "0")}`,
      bill: (id: number, r: number) => `RFH/B/2026/${String(id).padStart(5, "0")}${r > 0 ? `-R${r}` : ""}`,
      preauth: (id: number) => `RFH/PA/2026/${String(id).padStart(5, "0")}`,
      claim: (id: number) => `RFH/CL/2026/${String(id).padStart(5, "0")}`,
    };
    const from = new Date("2026-01-01T00:00:00+05:30").getTime();
    const to = new Date("2026-12-31T23:59:59.999+05:30").getTime();
    const instants = [from, to];
    for (let t = from; t < to; t += 5 * 3_600_000 + 7 * 60_000) instants.push(t);

    for (const t of instants) {
      const at = new Date(t);
      for (const id of [1, 42, 60, 9999, 12345]) {
        expect(formatUhid(id, at)).toBe(legacy.uhid(id));
        expect(formatBillNo(id, at, 0)).toBe(legacy.bill(id, 0));
        expect(formatBillNo(id, at, 1)).toBe(legacy.bill(id, 1));
        expect(formatPreauthNo(id, at)).toBe(legacy.preauth(id));
        expect(formatClaimNo(id, at)).toBe(legacy.claim(id));
      }
    }
  });
});

/* ── 2 · The last active administrator ───────────────────────────────────── */

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL(/\/dashboard/);
}

/** The edit form for the signed-in administrator's own login. */
async function editOwnLogin(page: Page): Promise<Locator> {
  await page.goto("/masters/users");
  await page.getByRole("link", { name: "Edit Hospital Administrator" }).click();
  // The edit form replaces the add form (keyed by the user); wait for it.
  await page.waitForURL(/\/masters\/users\?edit=\d+(?:#edit-form)?$/);
  const form = panel(page, "Edit Hospital Administrator").locator("form");
  await expect(form.getByRole("button", { name: "Save Changes" })).toBeVisible();
  return form;
}

function ownRow(page: Page): Locator {
  return panel(page, /^Logins \(/).getByRole("row").filter({ hasText: "Hospital Administrator" });
}

test("demoting the only active administrator is refused, and an unknown role is not defaulted", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  // count() does not wait: let the streamed table appear before counting its rows.
  await expect(ownRow(page)).toBeVisible();
  const activeAdmins = await panel(page, /^Logins \(/)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: "Administrator", exact: true }) })
    .filter({ hasNotText: "Disabled" })
    .count();
  expect(activeAdmins, "at least the signed-in administrator").toBeGreaterThanOrEqual(1);

  // Role changed away from Administrator, on your own (and here the only) admin login.
  let form = await editOwnLogin(page);
  if (activeAdmins === 1) {
    await expect(form).toContainText("The only active administrator");
  }
  await form.locator('select[name="role"]').selectOption({ label: "Front Desk" });
  await form.getByRole("button", { name: "Save Changes" }).click();
  await expect(
    page.getByText(
      activeAdmins === 1
        ? "You are the only active administrator, so your role cannot be changed. Add another administrator first."
        : "You cannot change your own role. Another administrator can change it."
    )
  ).toBeVisible();
  await expect(page).toHaveURL(/\/masters\/users\?edit=\d+$/);
  await page.goto("/masters/users");
  await expect(ownRow(page).getByRole("cell", { name: "Administrator", exact: true })).toBeVisible();

  // A role value the form never offered is refused, not saved as some default.
  form = await editOwnLogin(page);
  await form.locator('select[name="role"]').evaluate((el) => {
    const select = el as HTMLSelectElement;
    select.add(new Option("Superuser", "superuser"));
    select.value = "superuser";
  });
  await form.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Choose a role from the list. Nothing was saved.")).toBeVisible();
  await page.goto("/masters/users");
  await expect(ownRow(page).getByRole("cell", { name: "Administrator", exact: true })).toBeVisible();

  // Still an administrator: the masters screens still open.
  await page.goto("/masters");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toHaveCount(0);
});

/* ── 3 · The lab bench after the visit is billed ─────────────────────────── */

/**
 * A patient of this run's own, so no other spec's open visits or appointments
 * (same-day visit rules) stand in the way of booking. A fresh mobile number per
 * run keeps the duplicate-patient warning away.
 */
const PATIENT = {
  name: "Meenakshi Sundararajan",
  age: "38",
  sex: "Female",
  phone: `96${String(Date.now()).slice(-8)}`,
  address: "Door No. 14, Gandhi Street, Tambaram, Chennai",
};
/** The investigation to order, when the service master carries it. */
const PREFERRED_TEST = "Erythrocyte Sedimentation Rate (ESR)";
/** Imaging is performed by Radiology, never on the lab bench. */
const IMAGING = /X-Ray|Ultrasound|CT |MRI|Electrocardiogram|Echocardiography/;
/** The order pad's panel: "Lab Orders", or "Investigations" where imaging is ordered from it too. */
const ORDER_PAD = /^(Lab Orders|Investigations)$/;

/** The lab service master as the "Investigation" select renders it, imaging groups left out. */
async function labServiceOptions(labPanel: Locator) {
  const raw = await labPanel
    .getByRole("combobox", { name: /investigation/i })
    .locator("option:not([disabled])")
    .evaluateAll((els) =>
      els
        .filter((el) => !(el.closest("optgroup")?.getAttribute("label") ?? "").startsWith("Imaging"))
        .map((el) => ({ value: (el as HTMLOptionElement).value, label: (el as HTMLOptionElement).textContent ?? "" }))
    );
  // Option text is "<service name> · ₹<rate>".
  return raw
    .filter((o) => o.value !== "")
    .map((o) => ({ value: o.value, name: o.label.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim() }));
}

test("a billed visit's uncollected order stays on the lab bench and is collected", async ({ page }) => {
  let uhid = "";
  let encounterId = "";
  let testName = "";

  await test.step("front desk registers a patient and opens an OPD visit", async () => {
    await loginAs(page, /, Front Desk$/, /\/opd$/);
    await page.goto("/patients/new");
    const form = page.locator("form");
    await fillField(form, /^Full Name/, PATIENT.name);
    await fillField(form, /^Age/, PATIENT.age);
    await selectField(form, /^Sex/, PATIENT.sex);
    await fillField(form, /^Mobile Number/, PATIENT.phone);
    await fillField(form, /^Address/, PATIENT.address);
    // Required, and unique across patients: a fresh number per registration.
    const aadhaar = testAadhaar();
    await fillField(form, /^Aadhaar Number/, aadhaar);
    await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
    await page.getByRole("button", { name: "Register Patient" }).click();
    await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
    if (page.url().includes("duplicate=")) {
      // The warning brings the form back without the Aadhaar number: type it again.
      await fillField(form, /^Aadhaar Number/, aadhaar);
      await page.getByRole("button", { name: "Register as a new patient" }).click();
    }
    await page.waitForURL(/\/patients\/\d+$/);
    const patientId = page.url().match(/\/patients\/(\d+)$/)![1];
    uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
    expect(uhid, "the new patient's UHID").toMatch(/^RFH\/\d{4}\/\d{5}$/);

    await page.goto(`/patients/${patientId}/book-opd`);
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    await page.waitForURL(/\/opd$/);
  });

  await test.step("doctor orders an investigation and signs the note", async () => {
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
    await page.goto("/doctor");
    const row = page
      .getByRole("row")
      .filter({ hasText: uhid })
      .filter({ has: page.getByText("Waiting", { exact: true }) })
      .last();
    await row.getByRole("button", { name: "Open Consultation" }).click();
    await page.waitForURL(/\/doctor\/consult\/\d+$/);
    encounterId = page.url().match(/\/doctor\/consult\/(\d+)/)![1];

    const labPanel = panel(page, ORDER_PAD);
    const options = (await labServiceOptions(labPanel)).filter((o) => !IMAGING.test(o.name));
    const chosen = options.find((o) => o.name === PREFERRED_TEST) ?? options[0];
    expect(chosen, "a laboratory (not imaging) service on the master").toBeTruthy();
    testName = chosen.name;
    await labPanel.getByRole("combobox", { name: /investigation/i }).selectOption(chosen.value);
    await labPanel.getByRole("button", { name: "Add", exact: true }).click();
    // The running count ("1 raised", or "1 ordered" on the Investigations pad).
    await expect(labPanel).toContainText(/(?:^|\D)1 (?:raised|ordered)\b/);

    // The note is written after the order: raising it reloads the page.
    const form = panel(page, /Consultation Note/).locator("form");
    await fillRemainingRequired(form, "Review with the investigation report.");
    await page.getByRole("button", { name: /Sign & Save Note/ }).click();
    await expect(page.getByText(/^Signed by /)).toBeVisible();
  });

  await test.step("billing posts the charges and closes the visit before any sample is drawn", async () => {
    await switchRole(page, /Billing/, /\/billing$/);
    await page.goto(`/billing/${encounterId}`);
    await page.getByRole("button", { name: /^Post All/ }).click();
    await expect(page.getByText("Everything is posted")).toBeVisible();
    await generateFinalBill(page);
    await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  });

  await test.step("the order is still on the bench, marked Visit closed, and is collected", async () => {
    await page.goto("/billing");
    await switchRole(page, /Laboratory/, /\/lab$/);
    const awaiting = panel(page, "Awaiting Collection");
    // Oldest first, so this run's order is the last match.
    const row = awaiting
      .getByRole("row")
      .filter({ hasText: uhid })
      .filter({ hasText: testName })
      .filter({ hasText: "Visit closed" })
      .last();
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByText("Sample collected.")).toBeVisible();

    await page.goto("/lab/results");
    await expect(
      panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: uhid }).filter({ hasText: testName }).first()
    ).toBeVisible();
  });
});

/* ── 4 · The printed report's Lab No ─────────────────────────────────────── */

/**
 * Every released report prints, as its Lab No, the number stored on the sample
 * when it was collected: the one Released Reports (and the bench) list. Never a
 * number recomputed from the sample's id and the year the report is printed in;
 * the demo's seeded samples are numbered on another basis, so a recomputed
 * number would not match theirs. Reads only.
 */
test("a printed lab report's Lab No is the stored sample number the laboratory lists", async ({ page }) => {
  await loginAs(page, /, Laboratory$/, /\/lab$/);
  await page.goto("/lab/reports");
  // D-39 (UI-24): the list's panel says Released, as the page and the menu do.
  const rows = panel(page, "Released Reports")
    .getByRole("row")
    .filter({ has: page.locator('a[href^="/print/lab-report/"]') });
  // count() does not wait: let the streamed table appear before counting its rows.
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  expect(count, "at least one released report (the demo seeds them)").toBeGreaterThan(0);

  const reports: { href: string; sampleNo: string }[] = [];
  for (let i = 0; i < Math.min(count, 8); i++) {
    const row = rows.nth(i);
    reports.push({
      href: (await row.locator('a[href^="/print/lab-report/"]').getAttribute("href")) ?? "",
      // The sample number, the investigation's second line.
      sampleNo: (await row.locator("[data-sample-no]").innerText()).trim(),
    });
  }

  for (const r of reports) {
    expect(r.sampleNo, `the stored sample number listed for ${r.href}`).toMatch(/^LAB\/\d{4}\/\d{5,}$/);
    await page.goto(r.href);
    const labNo = page
      .locator("dl > div")
      .filter({ has: page.locator("dt", { hasText: /^Lab No:/ }) })
      .locator("dd");
    await expect(labNo, `Lab No printed on ${r.href}`).toHaveText(r.sampleNo);
  }
});
