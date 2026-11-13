import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel, rx } from "./support/ui";

/**
 * The patient record's Wave 2 redesign, and the patient banner it shares with
 * every patient-context screen. Presentation only; this locks what the
 * redesign set out to do:
 *
 *  1. UI-25: the record's banner names the patient as the page's one h1. On
 *     every other screen the banner's name stays an h2 under that screen's
 *     own h1 (checked on Book OPD Visit).
 *  2. No page breadcrumb on the record: the app header's is the only one.
 *  3. UI-35: the banner is solid white with no blur over data, and from 1024
 *     it pins at one offset, the app header's 61px, on an opaque collar; it
 *     stays in view, just under the header, while the page scrolls.
 *  4. The side rail's facts read as terms and values (one dl per panel):
 *     Registration and Clinical Flags, with the consent and allergy hooks on
 *     their facts. Visit Summary's figures add up as before.
 *  5. The tabs: one nav named "Patient record", nine links for the front desk
 *     (eight until Consents & History, OD-12), one current.
 *
 * Read-only: nothing here writes to the database.
 */

/** The first patient record the register links to. */
async function firstRecord(page: Page): Promise<string> {
  await page.goto("/patients");
  const href = await page.locator('tbody a[href^="/patients/"]').first().getAttribute("href");
  expect(href).toMatch(/^\/patients\/\d+$/);
  return href!;
}

/** The value beside a rail term, inside one panel (dt, then its dd). */
function fact(page: Page, panelTitle: string, term: string) {
  return panel(page, panelTitle)
    .locator("dl dt")
    .filter({ hasText: new RegExp(`^${rx(term)}$`, "i") })
    .locator("xpath=following-sibling::dd[1]");
}

test("UI-25: the record's banner names the patient as its one h1; Book OPD Visit keeps the banner's h2", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  await page.goto(record);
  // The record now has a page title, so the shared wait works on it.
  await pageShown(page);
  const banner = page.locator("[data-patient-banner]");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(banner.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(banner.getByRole("heading", { level: 2 })).toHaveCount(0);
  const name = (await banner.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(name, "the h1 is the patient's name").not.toBe("");

  await page.goto(`${record}/book-opd`);
  await pageShown(page);
  const other = page.locator("[data-patient-banner]");
  await expect(other.getByRole("heading", { level: 1 })).toHaveCount(0);
  await expect(other.getByRole("heading", { level: 2, name, exact: true })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: "Book OPD Visit" })).toBeVisible();
});

test("the record draws no page breadcrumb: the app header's is the only one", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  await page.goto(record);
  await pageShown(page);
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  // The old trail was "Patients / <UHID>" above the banner, with Patients linking to the register.
  await expect(page.locator('main a[href="/patients"]')).toHaveCount(0);
});

test("UI-35: the banner is solid, never blurred, and pins just under the app header", async ({ page }) => {
  // Short enough that the record scrolls.
  await page.setViewportSize({ width: 1440, height: 560 });
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  await page.goto(record);
  await pageShown(page);
  const banner = page.locator("[data-patient-banner]");
  const look = await banner.evaluate((el) => {
    const card = getComputedStyle(el);
    const collar = getComputedStyle(el.parentElement!);
    return {
      blur: card.backdropFilter,
      ground: card.backgroundColor,
      position: collar.position,
      top: collar.top,
      collarGround: collar.backgroundColor,
    };
  });
  expect(["none", ""], "no backdrop blur over data").toContain(look.blur);
  expect(look.ground, "a solid white card").toBe("rgb(255, 255, 255)");
  expect(look.position, "the collar pins").toBe("sticky");
  expect(look.top, "at one offset: the app header's height").toBe("61px");
  expect(look.collarGround, "the collar is opaque, so nothing shows through above the card").not.toMatch(
    /^rgba\(0, 0, 0, 0\)$|^transparent$/
  );

  await page.mouse.wheel(0, 1500);
  await expect(banner).toBeInViewport();
  const scrolled = await page.evaluate(() => window.scrollY);
  if (scrolled >= 40) {
    const header = (await page.locator("[data-app-header]").boundingBox())!;
    const card = (await banner.boundingBox())!;
    const gap = card.y - (header.y + header.height);
    expect(gap, `the pinned card sits just under the header (${gap}px)`).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(4);
  }
});

test("the rail's facts are terms and values; the counts add up", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  await page.goto(record);
  await pageShown(page);

  const uhid = (await page.locator("[data-patient-banner]").getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  await expect(fact(page, "Registration", "UHID")).toHaveText(uhid);
  for (const term of ["Registered", "Age / Sex", "Mobile", "Address"]) {
    await expect(fact(page, "Registration", term), `Registration: ${term}`).not.toBeEmpty();
  }
  await expect(fact(page, "Registration", "Consent")).toContainText(/Consent (recorded:|not recorded)/);
  await expect(panel(page, "Registration").locator("dl [data-consent-status]")).toHaveCount(1);

  await expect(fact(page, "Clinical Flags", "Blood Group")).not.toBeEmpty();
  await expect(fact(page, "Clinical Flags", "Allergies").locator("[data-allergy]")).toHaveCount(1);

  // Visit Summary: Visits = Out-patient + Inpatient, as before (a record with no visit says so instead).
  const summary = panel(page, "Visit Summary");
  if ((await summary.locator(".microlabel").count()) > 0) {
    const figure = async (label: string) => {
      const cell = summary.locator(".microlabel").filter({ hasText: new RegExp(`^${label}$`, "i") }).first().locator("xpath=..");
      return Number((await cell.innerText()).match(/\b\d+\b/)?.[0] ?? "NaN");
    };
    const [all, opd, ipd] = [await figure("Visits"), await figure("Out-patient"), await figure("Inpatient")];
    expect(all, "Visits is Out-patient plus Inpatient").toBe(opd + ipd);
  }
});

test("D-50 (UI-49): the front desk sees one primary Book OPD Visit on the record, the banner's", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  for (const query of ["", "?tab=visits", "?tab=documents"]) {
    await page.goto(record + query);
    await pageShown(page);
    const book = page.locator(`main a[href="${record}/book-opd"]`);
    const primaries = await book.evaluateAll((as) => as.filter((a) => a.classList.contains("bg-accent")).length);
    expect(primaries, `one primary Book OPD Visit on ${query || "Overview"}`).toBe(1);
    await expect(page.locator("[data-patient-banner]").locator(`a[href="${record}/book-opd"]`)).toHaveClass(/\bbg-accent\b/);
  }
});

// Nine links since the Consents & History tab (owner decision OD-12, 31 Oct 2026): the front desk is shown it.
test("the tabs: one nav named Patient record, nine links, the current one marked", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstRecord(page);
  for (const [query, label] of [
    ["", "Overview"],
    ["?tab=consents", "Consents & History"],
    ["?tab=history", "History"],
  ] as const) {
    await page.goto(record + query);
    await pageShown(page);
    const nav = page.getByRole("navigation", { name: "Patient record" });
    await expect(nav).toHaveAttribute("data-record-tabs", /.*/);
    await expect(nav.getByRole("link")).toHaveCount(9);
    const current = nav.locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(new RegExp(`^${label}`));
  }
});

// OD-12 and OD-12b (owner, 31 Oct 2026): billing is shown neither Consents & History nor History.
// Stage 2 (owner, 13 Nov 2026, hospital feedback round 1, 1.3): nor Prescriptions, Investigations, Follow-ups or Surgeries.
test("the tabs for billing: three links, Overview, Visits and Documents", async ({ page }) => {
  await signInAs(page, "billing");
  const record = await firstRecord(page);
  await page.goto(record);
  await pageShown(page);
  const nav = page.getByRole("navigation", { name: "Patient record" });
  await expect(nav.getByRole("link")).toHaveCount(3);
  await expect(nav.getByRole("link", { name: /^(Consents & History|History|Prescriptions|Investigations|Follow-ups|Surgeries)/ })).toHaveCount(0);
  for (const name of [/^Overview/, /^Visits/, /^Documents/]) await expect(nav.getByRole("link", { name })).toHaveCount(1);
});
