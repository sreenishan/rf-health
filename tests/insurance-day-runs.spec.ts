import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, parseRupees } from "./support/ui";

/**
 * UI-52 (UI review, Low, "Ready"; Wave 6 track 3), in the browser: on the
 * pre-authorisation screen's Bill So Far, consecutive room-rent days are one
 * row per run ("Room Rent · ICU Room · Days 1-17", the days as its quantity,
 * the day's rate, the run's total), with the days themselves folded under it
 * until asked for; the billing screen and the printed bill still list every
 * day. The rule over the source is tests/insurance-day-runs-rules.spec.ts.
 *
 * Reads the demo's open cashless stays (the seed has stays well past three
 * days in the ward, whose bed-days accrue as one line a day); writes nothing.
 */

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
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
        // The Stay column: "Day 17" under the admission date while in the ward. Its line is a block of its own
        // with no space before it, so the row's rendered text (innerText) holds it as a word; textContent runs
        // the date and it together ("2026Day 17").
        day: Number(/\bDay (\d+)\b/.exec((tr as HTMLElement).innerText ?? "")?.[1] ?? 0),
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
