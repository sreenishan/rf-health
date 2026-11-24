import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { pageShown, panel } from "./support/ui";
import { RUN, signInAs } from "./support/journey";

/**
 * Register Patient's "Expected next number" (UI-19; D4-01, D4-02), in the
 * browser: T1 and T4 of the 19 Oct UHID review. The statement itself is
 * checked without a browser in uhid-allocation-rules.spec.ts (T2).
 *
 * RUN THIS FILE FIRST on a FRESH disposable clone, before any other spec
 * registers a patient there: a clone (test-schema.mjs create) or a restore
 * leaves the patient id sequence uncalled, the state in which the page used to
 * make one database round trip per UHID already taken (about 6-7 s). T1 then
 * measures that state, and T4's first registration checks the number in it.
 *
 *  T1 Timing. As the front desk, /patients/new shows a usable Full Name field
 *     within the budget, and within twice the time /patients takes in the same
 *     test (the median of three loads each). The budget is the owner's: D-47
 *     option A, approved 19 Oct 2026 (the OD-2 values in d4-uhid.md): 2 s on
 *     a fresh disposable clone, 1 s on the demo laptop. Default 2000 ms (the
 *     clone); HMS_REGISTER_BUDGET_MS=1000 for the demo laptop.
 *  T4 With no other saves at the same time, the expected number shown is the
 *     UHID the saved record gets: on the run's first registration (on a fresh
 *     clone, an uncalled sequence) and on the next one (a called sequence).
 *
 * WRITES DATA (two patients): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });

/** The approved budget (D-47 option A, 19 Oct 2026; the OD-2 values): 2 s on a fresh disposable clone, 1 s on the demo laptop. */
const BUDGET_MS = Number(process.env.HMS_REGISTER_BUDGET_MS) || 2000;

/** Milliseconds from navigating to `path` until `ready` resolves. */
async function timed(page: Page, path: string, ready: () => Promise<void>): Promise<number> {
  const t0 = Date.now();
  await page.goto(path);
  await ready();
  return Date.now() - t0;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const fullName = (page: Page) => page.locator('form:has(input[name="consent"]) input[name="name"]');
const expectedNumber = (page: Page) => panel(page, /^UHID Allocation$/).getByText(/^RFH\/\d{4}\/\d{5,}$/);

test("T1: Register Patient is usable within the approved budget (D-47 option A: 2 s fresh clone, 1 s demo), and within twice the patient list's time", async ({ page }) => {
  await signInAs(page, "front_desk");
  const list: number[] = [];
  const register: number[] = [];
  for (let i = 0; i < 3; i++) {
    list.push(await timed(page, "/patients", () => pageShown(page)));
    register.push(
      await timed(page, "/patients/new", async () => {
        await expect(fullName(page)).toBeEditable();
        await expect(expectedNumber(page)).toBeVisible();
      })
    );
  }
  const listMs = median(list);
  const registerMs = median(register);
  test.info().annotations.push({
    type: "timing",
    description: `/patients ${list.join(", ")} ms (median ${listMs}); /patients/new ${register.join(", ")} ms (median ${registerMs}); budget ${BUDGET_MS} ms (D-47 option A, approved 19 Oct 2026)`,
  });
  expect(registerMs, `Register Patient usable within ${BUDGET_MS} ms (D-47 option A budget)`).toBeLessThanOrEqual(BUDGET_MS);
  expect(registerMs, "within twice the patient list's time").toBeLessThanOrEqual(2 * listMs);
});

/** A new patient for this run: realistic details, a mobile number unique to the run. */
const PEOPLE = [
  { name: "Saraswathi Venkataraman", age: "52", sex: "Female", address: "No. 14, Second Cross, Gandhi Nagar, Vellore 632006", phone: `81${RUN}` },
  { name: "Raghavendra Kulkarni", age: "37", sex: "Male", address: "Flat 7, Shanti Apartments, Tilakwadi, Belagavi 590006", phone: `82${RUN}` },
] as const;

test("T4: the expected number shown is the UHID the saved record gets, on the run's first registration and the next", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const [i, p] of PEOPLE.entries()) {
    await test.step(i === 0 ? "first registration (a fresh clone: uncalled sequence)" : "next registration (called sequence)", async () => {
      await page.goto("/patients/new");
      await expect(expectedNumber(page)).toBeVisible();
      const expected = (await expectedNumber(page).innerText()).trim();

      const form = page.locator('form:has(input[name="consent"])');
      await fullName(page).fill(p.name);
      await form.locator('input[name="age"]').fill(p.age);
      await form.locator('select[name="sex"]').selectOption({ label: p.sex });
      await form.locator('input[name="phone"]').fill(p.phone);
      await form.locator('textarea[name="address"]').fill(p.address);
      // Required, and unique across patients: a fresh number per registration.
      const aadhaar = testAadhaar();
      await form.locator('input[name="aadhaar"]').fill(aadhaar);
      await form.locator('input[name="consent"]').check();
      await page.getByRole("button", { name: "Register Patient" }).click();
      await page.waitForURL(/\/patients\/\d+$/);
      await expect(page.getByRole("heading", { name: p.name })).toBeVisible();

      const saved = (await page.getByText(/^RFH\/\d{4}\/\d{5,}$/).first().innerText()).trim();
      expect(saved, `the number shown before saving (${expected}) is the saved record's UHID`).toBe(expected);
      // The UHID's serial is the record's id (the address of its page).
      const id = Number(page.url().match(/\/patients\/(\d+)$/)![1]);
      expect(Number(saved.split("/")[2])).toBe(id);
    });
  }
});
