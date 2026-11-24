import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, pickProfile } from "./support/ui";

/**
 * The administrator's dashboard: its figures equal the screens they open.
 *
 * Read-only: it signs in with the one-click Administrator card and only GETs
 * pages, so it is safe against a database mid-walkthrough.
 *
 * Minimal layout (owner request, 24 Nov 2026): the banner, four cards, the
 * Needs attention strip, then Overview (the default) or Analytics
 * (`?tab=analytics`, or any `?from=&to=` period), then Quick access.
 *
 *   - the default page is the Overview: four cards, and the Needs attention
 *     strip exactly when Needs Attention flags anything (one strip link per
 *     flagged row, to the same screen), else neither; Analytics is today, with
 *     three sparklines (the Appointments tile and its trend went with patient
 *     appointments in hospital feedback Step 2, 17 Nov 2026);
 *   - the four cards equal what they read from: OPD today and the OPD today
 *     panel, Bed occupancy and Bed availability, Surgeries today and Theatre
 *     today, Collections today and the Collections screen's Net collected;
 *   - for the 30-day period, OPD visits, admissions, discharges and billed
 *     gross equal Reports & MIS for the same dates, each tile's "previous"
 *     equals the tile for the period before, and a daily sparkline adds up to
 *     its tile;
 *   - billable encounters equal Billing, admission requests equal Admissions;
 *   - the 30-day page has no horizontal overflow on a 390px phone;
 *   - a date that does not exist, or one past year 9999, never reaches the database.
 */

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

const num = (s: string | null | undefined) => Number((s ?? "").replace(/[^\d]/g, ""));

/** The `from`/`to` the dashboard's own "30 days" preset links to. */
async function thirtyDays(page: Page): Promise<{ from: string; to: string }> {
  await page.goto("/dashboard?tab=analytics");
  const href = await page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "30 days" }).getAttribute("href");
  const url = new URL(href ?? "", "http://x");
  return { from: url.searchParams.get("from") ?? "", to: url.searchParams.get("to") ?? "" };
}

/** yyyy-mm-dd shifted by whole days, as calendar dates (no time zone involved). */
function shift(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const tile = (page: Page, figure: string): Locator => page.locator(`[data-figure="${figure}"]`);
const tileValue = async (page: Page, figure: string) => num(await tile(page, figure).locator("[data-value]").textContent());
const tilePrevious = async (page: Page, figure: string) => num(await tile(page, figure).locator("[data-previous]").textContent());

/** The innermost section (a panel) holding this heading. */
const panelOf = (page: Page, title: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).last();
const reportsPanel = panelOf;

/** A StatValue's figure by its label: the value row right after the label's row, without the note. */
async function statFigure(scope: Locator, label: string): Promise<string> {
  const row = scope.locator(".microlabel", { hasText: new RegExp(`^${label}$`) }).first().locator("xpath=../following-sibling::div[1]");
  return ((await row.textContent()) ?? "").trim();
}

const kpi = (page: Page, name: string): Locator => page.locator(`a[data-kpi="${name}"]`);
const kpiValue = async (page: Page, name: string) => num(await kpi(page, name).locator("[data-value]").textContent());
const kpiPart = async (page: Page, part: string) => num(await page.locator(`[data-kpi-part="${part}"]`).textContent());

test("the default dashboard is the Overview: four cards, the strip only with Needs Attention; Analytics is today with three week-long sparklines", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: "Hospital Dashboard" })).toBeVisible();
  for (const name of ["opd", "beds", "surgeries", "collections"]) await expect(kpi(page, name), name).toBeVisible();
  const views = page.getByRole("navigation", { name: "Dashboard views" });
  await expect(views.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(views.getByRole("link", { name: "Analytics" })).toHaveAttribute("href", "/dashboard?tab=analytics");

  // The strip and Needs Attention name the same rows, or neither shows (nothing flagged).
  const strip = page.locator("[data-attention-strip]");
  const panel = page.getByRole("heading", { name: "Needs Attention", exact: true });
  const flagged = (await strip.count()) > 0;
  if (!flagged) {
    await expect(panel).toHaveCount(0);
  } else {
    await expect(strip).toBeVisible();
    await expect(panel).toBeVisible();
    const rows = panelOf(page, "Needs Attention").locator("li.relative > a");
    const items = strip.locator("a[data-attention-item]");
    expect(await items.count(), "one strip link per flagged row").toBe(await rows.count());
    const stripHrefs = await items.evaluateAll((as) => as.map((a) => a.getAttribute("href")).sort());
    const rowHrefs = await rows.evaluateAll((as) => as.map((a) => a.getAttribute("href")).sort());
    expect(stripHrefs, "each strip link opens the screen its row opens").toEqual(rowHrefs);
  }

  await page.goto("/dashboard?tab=analytics");
  await pageShown(page);
  await expect(page.getByRole("navigation", { name: "Dashboard views" }).getByRole("link", { name: "Analytics" })).toHaveAttribute(
    "aria-current",
    "page"
  );
  await expect(page.getByRole("img", { name: /last 7 days/ })).toHaveCount(3);
  const today = page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "Today" });
  await expect(today).toHaveAttribute("aria-current", "page");
  await expect(today).toHaveAttribute("href", /#activity$/);
  for (const name of ["Right now", "Work queues", "Activity"]) {
    await expect(page.getByRole("heading", { name, exact: true, level: 2 })).toBeVisible();
  }
  // The strip stands above the tabs, so it shows on Analytics too.
  await expect(page.locator("[data-attention-strip]")).toHaveCount(flagged ? 1 : 0);
});

test("the four cards equal the panels and the screens they read from", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard");
  await pageShown(page);
  const opd = await kpiValue(page, "opd");
  expect((await kpiPart(page, "opd-seen")) + (await kpiPart(page, "opd-open")), "OPD: seen and in the queue add up").toBe(opd);
  await expect(kpi(page, "opd")).toHaveAttribute("href", "/opd");

  const beds = await kpiValue(page, "beds");
  const bedsNote = (await panelOf(page, "Bed availability").locator("header").textContent()) ?? "";
  const occ = bedsNote.match(/(\d+) of (\d+) occupied · (\d+)%/);
  expect(occ, "Bed availability says occupied of total").not.toBeNull();
  expect(num(occ?.[1]), "beds occupied, as Bed availability").toBe(beds);
  await expect(kpi(page, "beds")).toContainText(`of ${num(occ?.[2]).toLocaleString("en-IN")} beds`);
  expect(await kpiPart(page, "beds-percent"), "occupancy %").toBe(num(occ?.[3]));
  await expect(kpi(page, "beds")).toHaveAttribute("href", "/beds");

  const surgeries = await kpiValue(page, "surgeries");
  const remaining = await kpiPart(page, "surgeries-remaining");
  const completed = await kpiPart(page, "surgeries-completed");
  expect(remaining + completed, "remaining and completed add up").toBe(surgeries);
  const theatre = panelOf(page, "Theatre today");
  if ((await theatre.count()) > 0) {
    const note = (await theatre.locator("header").textContent()) ?? "";
    expect(num(note.match(/(\d+) scheduled/)?.[1]), "scheduled, as Theatre today").toBe(remaining);
    expect(num(note.match(/(\d+) completed/)?.[1]), "completed, as Theatre today").toBe(completed);
  }
  await expect(kpi(page, "surgeries")).toHaveAttribute("href", /^\/surgeries\?tab=scheduled&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);

  const net = ((await kpi(page, "collections").locator("[data-value]").textContent()) ?? "").trim();
  expect(net).toMatch(/^-?₹[\d,]+$/);
  await expect(kpi(page, "collections")).toHaveAttribute("href", "/billing/collections");

  // OPD today's bookings (Analytics), and the Collections screen's Net collected (today, every cashier).
  await page.goto("/dashboard?tab=analytics");
  await pageShown(page);
  const opdNote = (await panelOf(page, "OPD today").locator("header").textContent()) ?? "";
  expect(num(opdNote.match(/(\d+) booked/)?.[1]), "OPD today, as the OPD today panel").toBe(opd);
  await page.goto("/billing/collections");
  await pageShown(page);
  const cell = page
    .getByRole("region", { name: "Collections summary" })
    .locator(".microlabel", { hasText: /^Net collected$/ })
    .locator("xpath=..");
  expect(((await cell.textContent()) ?? "").match(/-?₹[\d,]+/)?.[0], "Collections today: the screen's Net collected").toBe(net);
});

test("the 30-day figures equal Reports & MIS for the same dates", async ({ page }) => {
  await signInAsAdmin(page);
  const { from, to } = await thirtyDays(page);
  expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await page.goto(`/dashboard?from=${from}&to=${to}`);
  await pageShown(page);
  await expect(page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "30 days" })).toHaveAttribute("aria-current", "page");
  const opdVisits = await tileValue(page, "opd-visits");
  const admissions = await tileValue(page, "admissions");
  const discharges = await tileValue(page, "discharges");
  const previous = {
    opd: await tilePrevious(page, "opd-visits"),
    admissions: await tilePrevious(page, "admissions"),
    discharges: await tilePrevious(page, "discharges"),
  };
  const billed = tile(page, "billed-gross");
  // The figure itself, not the cell's whole text: the note ("26 lines · ...") follows the value with no space,
  // so a pattern over the text read "₹8,240" + "26 lines" as "₹8,24026".
  const gross = (await billed.count()) > 0 ? await statFigure(billed, "Billed Gross") : "₹0";

  // A daily sparkline over the period adds up to its tile. Thirty values are too many to
  // hear in a link's name, so the line is hidden from screen readers and put in words.
  await expect(tile(page, "opd-visits").getByRole("img")).toHaveCount(0);
  await expect(tile(page, "opd-visits")).toContainText(/OPD visits, daily, .*: (highest \d+ on|none on any day)/);
  const spark = await tile(page, "opd-visits").locator("svg[aria-label]").getAttribute("aria-label");
  const points = (spark ?? "").split(":").pop()!.split(",").map((s) => Number(s.trim()));
  expect(points).toHaveLength(30);
  expect(points.reduce((a, b) => a + b, 0)).toBe(opdVisits);

  await page.goto(`/reports?from=${from}&to=${to}`);
  // Reports streams in after its loading screen: read it once it is shown, not while it still says Loading
  // (with charges in the period it renders after page.goto returns, and the panels read as empty).
  await pageShown(page);
  const opdHeader = await reportsPanel(page, "OPD Activity").locator("header").textContent();
  expect(num(opdHeader?.match(/(\d+)\s*Visits/)?.[1])).toBe(opdVisits);
  const census = await reportsPanel(page, "Census & Occupancy").textContent();
  const movement = census?.match(/(\d+) in · (\d+) out/);
  expect(num(movement?.[1])).toBe(admissions);
  expect(num(movement?.[2])).toBe(discharges);
  // The Revenue panel streams in after the page is shown: wait for its figures (or its empty state) before
  // reading, or a panel still loading reads as "₹0".
  const revenue = reportsPanel(page, "Revenue");
  await expect(revenue).toContainText(/Billed Gross|No charge was posted/);
  const reportsGross = (await revenue.locator(".microlabel", { hasText: /^Billed Gross$/ }).count()) > 0 ? await statFigure(revenue, "Billed Gross") : "₹0";
  expect(reportsGross).toBe(gross);

  // "Previous 30 days" is the dashboard's own figure for the 30 days before.
  await page.goto(`/dashboard?from=${shift(from, -30)}&to=${shift(from, -1)}`);
  await pageShown(page);
  expect(await tileValue(page, "opd-visits")).toBe(previous.opd);
  expect(await tileValue(page, "admissions")).toBe(previous.admissions);
  expect(await tileValue(page, "discharges")).toBe(previous.discharges);
});

test("billable encounters and admission requests equal their own screens", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard?tab=analytics");
  await pageShown(page);
  const requests = num(
    (await tile(page, "admission-requests").textContent())?.match(/Admission requests\s*(\d+)/i)?.[1]
  );
  const queues = panelOf(page, "Work queues");
  const billingRow = queues.getByRole("link").filter({ hasText: "Billable encounters" });
  const billable = (await billingRow.count()) > 0 ? num((await billingRow.locator("span.tnum").textContent()) ?? "0") : 0;

  await page.goto("/admissions");
  await pageShown(page);
  const subtitle = (await page.locator("main").textContent()) ?? "";
  const awaiting = subtitle.match(/(\d+) awaiting bed allocation/)?.[1];
  expect(awaiting ? Number(awaiting) : 0).toBe(requests);

  await page.goto("/billing");
  await pageShown(page);
  const open = ((await page.locator("main").textContent()) ?? "").match(/Encounters open\s*(\d+)/)?.[1];
  expect(open ? Number(open) : 0).toBe(billable);
});

test("the 30-day dashboard and the Overview fit a 390px phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAdmin(page);
  const { from, to } = await thirtyDays(page);
  await page.goto(`/dashboard?from=${from}&to=${to}`);
  await pageShown(page);
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw).toBeLessThanOrEqual(cw + 1);
  await page.goto("/dashboard");
  await pageShown(page);
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw, "Overview").toBeLessThanOrEqual(o.cw + 1);
});

test("dates that do not exist fall back instead of breaking the page", async ({ page }) => {
  await signInAsAdmin(page);
  for (const query of ["to=9999-12-32", "from=9999-99-99", "from=2026-02-30&to=2026-02-31", "from=9999-12-31"]) {
    const res = await page.goto(`/dashboard?${query}#activity`);
    expect(res?.status(), query).toBe(200);
    const period = page.locator("#activity").getByRole("heading", { name: "Activity", exact: true });
    await expect(period, query).toBeVisible();
    // Never a period that ends after today, and never a five-digit year.
    const line = (await page.locator("#activity p").first().textContent()) ?? "";
    expect(line, query).not.toMatch(/\d{5}/);
  }
});
