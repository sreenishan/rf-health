import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { inr } from "../src/lib/money";
import { submitClaimPrompt } from "../src/app/(app)/insurance/_lib/confirm-prompts";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown, parseRupees, rx } from "./support/ui";
import { submitClaimForm } from "./support/submit-claim";

/**
 * Wave 6, track 3: the insurance desk's approved changes, in the browser.
 *
 *  1. UI-52. On the pre-authorisation screen's Bill So Far, consecutive
 *     room-rent days are one row per run ("Room Rent · ICU Room · Days 1-17",
 *     the days as its quantity, the day's rate, the run's total), with the days
 *     themselves folded under it until asked for. The rule over the source is
 *     tests/insurance-day-runs-rules.spec.ts. Reads the demo's open cashless
 *     stays (one is at least three days in).
 *  2. D-43 (owner decision A), Submit Claim. Before the page's script runs it
 *     is a plain submit button (the server HTML says "idle"): the confirm is a
 *     convenience, not a guard. Then the first press, by mouse or by keyboard,
 *     posts nothing and asks with the figures on the screen ("Submit claim
 *     RFH/CL/… to … for ₹…? Once it is filed, bill RFH/B/… can no longer be
 *     voided."); focus goes to Back. Back, and Escape inside the question, put
 *     the button back with focus on it. Confirm submits the claim, with the
 *     number and the amount the question named. The rule over the source is
 *     tests/claim-confirm-rules.spec.ts.
 *  3. D-17, the claim line. On the submitted claim the settlement's amounts
 *     start empty, and "Outstanding after this" under them reads the whole
 *     claim, then follows the amounts as they are typed, read as the server
 *     records them; the settlement recorded leaves exactly that outstanding.
 *     The rule over the source is tests/claim-outstanding-rules.spec.ts.
 *
 * WRITES DATA (one patient, one OPD visit on a TPA, a signed note, a final
 * bill, a submitted and settled claim): run it against a disposable server,
 * or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const TPA = "Arogya TPA Services";
let encounterId = "";

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

/** The value of a read-only fact on the insurance screens, by its caption. */
function fact(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${rx(label)}$`) })
    .locator("xpath=following-sibling::div[1]");
}

/**
 * Generate Final Bill on the billing screen, then the printed bill. Since Wave
 * 6 track 2 (D-43 A) the press may ask first, inline: confirm it when it does.
 */
async function finalBill(page: Page, id: string): Promise<void> {
  const printed = new RegExp(`/print/bill/${id}$`);
  await page.getByRole("button", { name: "Generate Final Bill", exact: true }).first().click();
  const confirm = page.locator('[data-confirm-submit="confirming"]').getByRole("button", { name: "Confirm", exact: true });
  await expect
    .poll(async () => printed.test(new URL(page.url()).pathname) || (await confirm.isVisible()), { timeout: 30_000 })
    .toBe(true);
  if (!printed.test(new URL(page.url()).pathname)) await confirm.click();
  await page.waitForURL(printed);
}

/** The POSTs sent to the page's own path while `run` runs, and for a moment after. */
async function postsDuring(page: Page, run: () => Promise<void>): Promise<string[]> {
  const path = new URL(page.url()).pathname;
  const posts: string[] = [];
  const seen = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === path) posts.push(r.url());
  };
  page.on("request", seen);
  try {
    await run();
    await page.waitForTimeout(1_500);
  } finally {
    page.off("request", seen);
  }
  return posts;
}

/** A label/value row of the rail (`dl > div > dt + dd`), by its label. */
function railValue(page: Page, label: string): Locator {
  return page
    .locator("dt")
    .filter({ hasText: new RegExp(`^${rx(label)}$`) })
    .first()
    .locator("xpath=following-sibling::dd[1]");
}

/** The pre-authorisation screens of the open cashless stays three or more days in, longest first. */
async function longStays(page: Page): Promise<string[]> {
  await open(page, "/insurance");
  const stays = await page
    .getByRole("table", { name: "Cashless stays" })
    .locator("tbody tr")
    .evaluateAll((rows) =>
      rows.map((tr) => ({
        href: tr.querySelector('a[href^="/insurance/"]')?.getAttribute("href") ?? "",
        // The Stay column: "Day 17" under the admission date while in the ward.
        day: Number(/\bDay (\d+)\b/.exec(tr.textContent ?? "")?.[1] ?? 0),
      }))
    );
  return stays
    .filter((s) => /^\/insurance\/\d+$/.test(s.href) && s.day >= 3)
    .sort((a, b) => b.day - a.day)
    .map((s) => s.href);
}

test("UI-52: the pre-authorisation's room-rent days are one row per run, folded until asked for", async ({ page }) => {
  await signInAs(page, "insurance");
  const candidates = await longStays(page);
  expect(candidates.length, "an open cashless stay three or more days in").toBeGreaterThan(0);

  const table = page.getByRole("table", { name: "Bill so far" });
  let found = false;
  for (const href of candidates) {
    await open(page, href);
    if ((await table.locator("tbody[data-day-run]").count()) > 0) {
      found = true;
      break;
    }
  }
  expect(found, "a stay whose Bill So Far holds a run of room-rent days").toBe(true);

  const run = table.locator("tbody[data-day-run]").first();
  const id = (await run.getAttribute("data-day-run")) ?? "";
  const days = table.locator(`tbody[data-day-run-days="${id}"]`);
  const show = run.getByRole("button", { name: /^Show the \d+ days$/ });
  const n = Number(/\d+/.exec(await show.innerText())?.[0]);
  expect(n, "a run is three days or more").toBeGreaterThanOrEqual(3);

  // The run's row: its label names the days, the days are its quantity, its total is theirs.
  const cells = run.locator("tr").first().locator("td");
  const label = (await cells.nth(1).innerText()).trim();
  const m = /^Room Rent · .+ · Days (\d+)-(\d+)/.exec(label);
  expect(m, `the run's label (${label})`).not.toBeNull();
  const from = Number(m?.[1]);
  expect(Number(m?.[2]) - from + 1, "the label's days are the run's").toBe(n);
  await expect(cells.nth(2)).toHaveText("Room Rent");
  await expect(cells.nth(3)).toHaveText(String(n));
  const rate = parseRupees(await cells.nth(4).innerText());
  const total = parseRupees(await cells.nth(5).innerText());
  expect(total, "the run's total is its days at the day's rate").toBe(n * rate);

  // Folded: the days are on the page, one row each, but not shown.
  await expect(days).toBeHidden();
  await expect(days.locator("tr")).toHaveCount(n);
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(show).toHaveAttribute("aria-controls", id);

  // Asked for: every day of the run, in order, at the run's rate. The button is a client one.
  await page.waitForLoadState("networkidle");
  await show.click();
  const hide = run.getByRole("button", { name: `Hide the ${n} days`, exact: true });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await expect(days).toBeVisible();
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const row = days.locator("tr").nth(i).locator("td");
    await expect(row.nth(1)).toContainText(new RegExp(`· Day ${from + i}\\s*$`));
    await expect(row.nth(3)).toHaveText("1");
    expect(parseRupees(await row.nth(4).innerText()), `Day ${from + i} at the run's rate`).toBe(rate);
    sum += parseRupees(await row.nth(5).innerText());
  }
  expect(sum, "the days add up to the run's total").toBe(total);

  // And folded again.
  await hide.click();
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(days).toBeHidden();
});

test("a TPA visit billed in full, on the insurance desk's claim screen", async ({ page }) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Saraswathi Natarajan ${RUN}`,
    age: "44",
    sex: "Female",
    phone: `77${RUN}`,
    address: "No. 18, Lattice Bridge Road, Adyar, Chennai 600020",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT, undefined, TPA);

  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const note = noteForm(page);
  await note.locator('[name="f_chief_complaint"]').fill("Low back pain for ten days after lifting.");
  await note.locator('[name="f_provisional_diagnosis"]').fill("Mechanical low back pain.");
  await fillRemainingRequired(note, "Low back pain for ten days after lifting.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await open(page, `/billing/${encounterId}`);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.").first()).toBeVisible();
  await finalBill(page, encounterId);

  await signInAs(page, "insurance");
  await open(page, `/insurance/claims/${encounterId}`);
  await expect(page.getByRole("heading", { name: "Raise Claim" })).toBeVisible();
  await expect(submitClaimForm(page)).toHaveCount(1);
});

test("D-43: Submit Claim asks once, inline, with the screen's figures; Back and Escape return; Confirm submits", async ({
  page,
}) => {
  expect(encounterId, "the bill from the previous test").not.toBe("");
  await signInAs(page, "insurance");
  const here = `/insurance/claims/${encounterId}`;

  // Without script the button is a plain submit button: the server HTML is "idle".
  await open(page, here);
  const html = await page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.text()), page.url());
  expect(html).toContain('data-confirm-submit="idle"');
  expect(html).toContain("Submit Claim");

  const form = submitClaimForm(page);
  const step = form.locator("[data-confirm-submit]");
  const button = form.getByRole("button", { name: /^Submit Claim · ₹[\d,]+$/ });
  const confirm = form.getByRole("button", { name: "Confirm", exact: true });
  const back = form.getByRole("button", { name: "Back", exact: true });
  // The figures the screen shows beside the button.
  const claimNo = (await fact(page, "Claim No.").innerText()).trim();
  const billNo = (await fact(page, "Bill").innerText()).trim();
  const payer = (await railValue(page, "Payer").innerText()).trim();
  const amount = parseRupees(await button.innerText());
  expect(claimNo).toMatch(/^RFH\/CL\/\d{4}\/\d+$/);
  expect(billNo).toMatch(/^RFH\/B\/\d{4}\/\d+/);
  expect(amount, "the payer's share").toBeGreaterThan(0);
  const question = form.getByRole("group", { name: submitClaimPrompt({ claimNo, payer, amount, billNo }), exact: true });
  await expect(step, "the page's script has the button").toHaveAttribute("data-confirm-submit", "ready");

  // The first press asks: the question with Confirm and Back, focus on Back. Nothing is posted.
  const sent = await postsDuring(page, async () => {
    await button.click();
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(sent, "the first press sends nothing").toEqual([]);
  await expect(question).toBeVisible();
  await expect(confirm).toBeVisible();
  await expect(back).toBeFocused();
  await expect(button, "the button gives way to the question").toHaveCount(0);

  // Back: the button again, with focus on it. Still nothing claimed.
  await back.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Raise Claim" })).toBeVisible();

  // Escape inside the question does the same.
  await button.click();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();

  // From the keyboard the first press asks too: Enter on the button never submits at once.
  const byKey = await postsDuring(page, async () => {
    await button.press("Enter");
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(byKey, "Enter on the button sends nothing").toEqual([]);
  await expect(question).toBeVisible();

  // Confirm submits the claim the question named.
  await confirm.click();
  await expect(page.getByText("Claim submitted to the payer.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Raise Claim" })).toHaveCount(0);
  await expect(fact(page, "Claim No.")).toHaveText(claimNo);
  await expect(fact(page, "Claimed amount")).toHaveText(inr(amount));
  await expect(submitClaimForm(page)).toHaveCount(0);
});

test("D-17: Outstanding after this reads the whole claim, follows the amounts as typed, and is what the settlement leaves", async ({
  page,
}) => {
  expect(encounterId, "the claim from the previous test").not.toBe("");
  await signInAs(page, "insurance");
  const here = `/insurance/claims/${encounterId}`;

  // In the server HTML, before any script: the line is there, at the whole claim.
  await open(page, here);
  const html = await page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.text()), page.url());
  expect(html).toContain("data-outstanding-after");
  expect(html).toContain("Outstanding after this");

  const outcome = page.locator('form:has(input[name="settledAmount"])');
  const settled = outcome.getByLabel("Settled amount ₹", { exact: true });
  const disallowed = outcome.getByLabel("Disallowed ₹", { exact: true });
  const line = outcome.locator("[data-outstanding-after]");
  const amount = line.locator("[data-outstanding-amount]");
  const claimed = Number(await settled.getAttribute("max"));
  expect(claimed, "the claimed amount").toBeGreaterThan(100);
  await expect(fact(page, "Claimed amount")).toHaveText(inr(claimed));

  // Both amounts start empty (D-17, as released): the whole claim is outstanding.
  await expect(settled).toHaveValue("");
  await expect(disallowed).toHaveValue("");
  await expect(line).toContainText("Outstanding after this");
  await expect(amount).toHaveText(inr(claimed));
  // It names the two fields it is worked out from, and is part of no submission.
  await expect(line).toHaveAttribute("for", "claim-settled claim-disallowed");
  expect(await line.evaluate((el) => (el as HTMLOutputElement).name)).toBe("");

  // As the amounts are typed (once the page's script runs).
  await page.waitForLoadState("networkidle");
  await settled.fill(String(claimed - 100));
  await expect(amount).toHaveText(inr(100));
  await disallowed.fill("40");
  await expect(amount).toHaveText(inr(60));
  // Read as the server records them: more than the claim settles the claim, and nothing is left.
  await settled.fill(String(claimed + 500));
  await expect(amount).toHaveText(inr(0));
  // Cleared again: the whole claim.
  await settled.fill("");
  await disallowed.fill("");
  await expect(amount).toHaveText(inr(claimed));

  // The settlement as typed leaves exactly what the line said.
  await settled.fill(String(claimed - 100));
  await disallowed.fill("40");
  await expect(amount).toHaveText(inr(60));
  await outcome.getByRole("button", { name: "Record Settlement", exact: true }).click();
  await expect(page.getByText("Claim outcome recorded.").first()).toBeVisible();
  await expect(outcome).toHaveCount(0);
  await expect(fact(page, "Settled")).toHaveText(inr(claimed - 100));
  await expect(fact(page, "Disallowed")).toHaveText(inr(40));
  await expect(fact(page, "Still outstanding")).toHaveText(inr(60));
});
