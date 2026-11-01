import { expect, test, type Page } from "@playwright/test";
import { daysFromNow, isoDay, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Batch 9 (owner-approved):
 *
 *  - 1. The Appointments Week and List views have the Day view's department
 *    filter (the same chips, "All departments" first, `?dept=` checked against
 *    the departments consultants are filed under). A department narrows the
 *    Week view's rows and the List view's bookings to its consultants; the
 *    page header and the summary tiles stay whole. The Day / Week / List switch
 *    and each view's own navigation keep the department. An unknown name
 *    shows everything, as with no filter.
 *  - 2. The shared history panel shows a stored status in the app's own words
 *    (a raw "billed" reads "Billed"); display only.
 *  - 3. On a phone the Day view's By consultant agenda wraps a long name rather
 *    than cutting it with an ellipsis and no title.
 *
 * READ ONLY: sign-ins and page views (the booking form is opened, not sent).
 */

const QUIET = isoDay(daysFromNow(45));
const HEIGHT = 900;

const param = (href: string | null, page: Page, name: string) => new URL(href ?? "", page.url()).searchParams.get(name);

/** The header's facts ("7 consultants", "N bookings") and the summary tiles: what a department leaves whole. */
const wholeFigures = async (page: Page) => ({
  facts: await page.locator("#main-content header ul").first().innerText(),
  tiles: (await page.locator('section[aria-label$="summary"]').count()) ? await page.locator('section[aria-label$="summary"]').first().innerText() : "",
});

test("1: the Week view's department chips narrow its rows and keep their place", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto(`/appointments?view=week&date=${QUIET}`);
  await pageShown(page);

  const filter = page.getByRole("navigation", { name: "Department" });
  const chips = filter.getByRole("link");
  test.skip((await chips.count()) < 3, "the demo data has one department");

  const all = filter.getByRole("link", { name: "All departments", exact: true });
  await expect(all).toHaveAttribute("aria-current", "true");
  expect(await all.getAttribute("href")).toBe(`/appointments?view=week&date=${QUIET}`);
  const rows = page.locator('[data-week-grid] tbody th[scope="row"]');
  const everyone = await rows.count();
  const whole = await wholeFigures(page);

  const chip = chips.nth(1);
  const dept = (await chip.getAttribute("aria-label")) ?? "";
  expect(await chip.getAttribute("href")).toBe(`/appointments?${new URLSearchParams({ view: "week", date: QUIET, dept })}`);
  await chip.click();
  await page.waitForURL((u) => u.searchParams.get("dept") === dept && u.searchParams.get("view") === "week");
  await expect(filter.getByRole("link", { name: dept, exact: true })).toHaveAttribute("aria-current", "true");

  // Only that department's consultants, and the card's note names it.
  const captions = await rows.evaluateAll((ths) => ths.map((th) => th.querySelector("span + span")?.textContent ?? ""));
  expect(captions.length).toBeGreaterThan(0);
  expect(captions.length).toBeLessThan(everyone);
  for (const c of captions) expect(c).toBe(dept);
  await expect(page.locator('section[aria-label^="Week of"]')).toContainText(`${dept} · Select a day to open its slot grid`);
  // The header and the summary tiles stay the whole week's.
  expect(await wholeFigures(page)).toEqual(whole);

  // Every link into a day, previous, next, From Today, Go and the view switch keep the department.
  for (const href of await page.locator("[data-week-grid] thead a").evaluateAll((as) => as.map((a) => a.getAttribute("href"))))
    expect(param(href, page, "dept"), `day link ${href}`).toBe(dept);
  for (const name of ["Previous week", "Next week"]) {
    const href = await page.getByRole("link", { name }).getAttribute("href");
    expect(param(href, page, "dept"), name).toBe(dept);
    expect(param(href, page, "view"), name).toBe("week");
  }
  expect(param(await page.getByRole("link", { name: "From Today", exact: true }).getAttribute("href"), page, "dept")).toBe(dept);
  const toggle = page.getByRole("navigation", { name: "Schedule view" });
  for (const name of ["Day", "List"])
    expect(param(await toggle.getByRole("link", { name, exact: true }).getAttribute("href"), page, "dept"), `the ${name} switch`).toBe(dept);
  const next = isoDay(daysFromNow(52));
  await page.getByLabel("Schedule date").fill(next);
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("date") === next && u.searchParams.get("dept") === dept && u.searchParams.get("view") === "week");

  // Switching to the Day view keeps the department: its chip is current and the board is narrowed.
  await page.getByRole("navigation", { name: "Schedule view" }).getByRole("link", { name: "Day", exact: true }).click();
  await page.waitForURL((u) => !u.searchParams.has("view") && u.searchParams.get("dept") === dept);
  await expect(filter.getByRole("link", { name: dept, exact: true })).toHaveAttribute("aria-current", "true");

  // An unknown department shows every consultant, as with no filter.
  await page.goto(`/appointments?view=week&date=${QUIET}&dept=No+such+department`);
  await expect(filter.getByRole("link", { name: "All departments", exact: true })).toHaveAttribute("aria-current", "true");
  expect(await rows.count()).toBe(everyone);
});

test("1: the List view's department chips narrow its bookings and keep the range and status", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto("/appointments?view=list&range=past7");
  await pageShown(page);

  const filter = page.getByRole("navigation", { name: "Department" });
  const chips = filter.getByRole("link");
  test.skip((await chips.count()) < 3, "the demo data has one department");
  await expect(filter.getByRole("link", { name: "All departments", exact: true })).toHaveAttribute("aria-current", "true");
  const whole = await wholeFigures(page);
  const bookings = page.locator('table[aria-label="Appointments"] tbody tr:has(td)');
  const everything = await bookings.count();

  // The department with the most bookings in the range, so the check has rows to read.
  let dept = "";
  let best = -1;
  for (const href of await chips.evaluateAll((as) => as.slice(1).map((a) => a.getAttribute("href") ?? ""))) {
    expect(param(href, page, "range"), href).toBe("past7");
    expect(param(href, page, "view"), href).toBe("list");
    await page.goto(href);
    const n = await bookings.count();
    if (n > best) [best, dept] = [n, param(href, page, "dept") ?? ""];
  }
  test.skip(best <= 0, "no department has a booking in the past 7 days");
  await page.goto(`/appointments?${new URLSearchParams({ view: "list", range: "past7", dept })}`);
  await expect(filter.getByRole("link", { name: dept, exact: true })).toHaveAttribute("aria-current", "true");
  expect(best).toBeLessThanOrEqual(everything);
  // Each booking is that department's consultant's (the cell's title is "<consultant> · <department>").
  const titles = await page
    .locator('table[aria-label="Appointments"] tbody td:nth-child(3) span[title]')
    .evaluateAll((ss) => ss.map((s) => s.getAttribute("title") ?? ""));
  expect(titles.length).toBe(best);
  for (const t of titles) expect(t.endsWith(` · ${dept}`), t).toBe(true);
  // The All status chip counts what is shown; the header stays the whole range's.
  await expect(page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^All/ })).toContainText(String(best));
  expect((await wholeFigures(page)).facts).toBe(whole.facts);

  // Range, status and the view switch keep the department.
  for (const nav of ["Range", "Status"])
    for (const href of await page.getByRole("navigation", { name: nav }).getByRole("link").evaluateAll((as) => as.map((a) => a.getAttribute("href"))))
      expect(param(href, page, "dept"), `${nav}: ${href}`).toBe(dept);
  const toggle = page.getByRole("navigation", { name: "Schedule view" });
  for (const name of ["Day", "Week"])
    expect(param(await toggle.getByRole("link", { name, exact: true }).getAttribute("href"), page, "dept"), `the ${name} switch`).toBe(dept);
  await toggle.getByRole("link", { name: "Week", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("view") === "week" && u.searchParams.get("dept") === dept);
  await expect(filter.getByRole("link", { name: dept, exact: true })).toHaveAttribute("aria-current", "true");

  // An unknown department lists everything.
  await page.goto("/appointments?view=list&range=past7&dept=No+such+department");
  await expect(filter.getByRole("link", { name: "All departments", exact: true })).toHaveAttribute("aria-current", "true");
  expect(await bookings.count()).toBe(everything);
});

test("1: with no department the views are as before: no dept on any link", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  for (const path of ["/appointments", "/appointments?view=week", "/appointments?view=list"]) {
    await page.goto(path);
    await pageShown(page);
    const hrefs = await page.locator('#main-content a[href^="/appointments"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.length, path).toBeGreaterThan(0);
    const withDept = hrefs.filter((h) => new URL(h, page.url()).searchParams.has("dept"));
    // Only the department chips themselves carry it.
    const chips = await page.getByRole("navigation", { name: "Department" }).getByRole("link").count();
    expect(withDept.length, path).toBe(Math.max(0, chips - 1));
  }
});

test("1: booking from a department's Day view opens the form for that consultant and slot", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto(`/appointments?date=${QUIET}`);
  const chips = page.getByRole("navigation", { name: "Department" }).getByRole("link");
  test.skip((await chips.count()) < 3, "the demo data has one department");
  const dept = (await chips.nth(1).getAttribute("aria-label")) ?? "";
  // From the Week view, filtered, into the day.
  await page.goto(`/appointments?${new URLSearchParams({ view: "week", date: QUIET, dept })}`);
  await page.locator("[data-week-grid] thead a").first().click();
  await page.waitForURL((u) => u.searchParams.get("dept") === dept && !u.searchParams.has("view"));
  const slot = page.locator('[data-day-grid] a[href^="/appointments/new"]').first();
  test.skip((await slot.count()) === 0, "no free slot a front desk can book in this department");
  const href = (await slot.getAttribute("href")) ?? "";
  expect(param(href, page, "consultantId")).toBeTruthy();
  await page.goto(href);
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Book/i);
});

test("2: the history panel shows a stored status in the app's words on every screen that has one", async ({ page }) => {
  await signInAs(page, "admin");
  await page.setViewportSize({ width: 1440, height: HEIGHT });

  /** The history panel's change list on this screen: no raw `status` field, no stored status code. */
  const plain = async (path: string) => {
    await page.goto(path);
    await pageShown(page);
    const rows = await page.locator("#main-content ol dl > div").evaluateAll((ds) =>
      ds.map((d) => {
        // dd: the old value, "to", the new value.
        const spans = [...d.querySelectorAll("dd > span")].map((s) => s.textContent ?? "");
        return { field: d.querySelector("dt")?.textContent ?? "", values: [spans[0] ?? "", spans.at(-1) ?? ""] };
      })
    );
    for (const r of rows) {
      expect(r.field, `${path}: a field named in words`).not.toBe("status");
      if (r.field === "Status")
        for (const v of r.values) expect(v, `${path}: a status in words`).not.toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
    return rows;
  };

  // The seeded voided bill whose stored change is "status: billed to discharged" (the long demo data). Since the
  // screen fixes (1 Nov 2026) the Audit Log's own list reads it in words too ("Status: Billed to Discharged").
  await page.goto("/audit?entity=bill");
  const row = page.locator("tr", { hasText: /Status: Billed to Discharged/ }).first();
  if ((await row.count()) > 0) {
    const patientHref = (await row.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";
    const billNo = (await row.innerText()).match(/RFH\/B\/\d{4}\/(\d+)/);
    expect(billNo, "the bill number in the summary").toBeTruthy();
    for (const path of [`/billing/${Number(billNo![1])}`, patientHref]) {
      const rows = await plain(path);
      expect(rows.some((r) => r.field === "Status" && r.values.includes("Billed") && r.values.includes("Discharged")), `${path}: Billed to Discharged`).toBe(true);
    }
  }

  // Every other screen with the panel: whatever its history holds is in words.
  const first = async (list: string, shape: RegExp) => {
    await page.goto(list);
    const hrefs = await page.locator('#main-content a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    return hrefs.find((h) => shape.test(h));
  };
  for (const [list, shape] of [
    ["/appointments?view=list&range=past7", /^\/appointments\/\d+$/],
    ["/follow-ups", /^\/follow-ups\/\d+$/],
    ["/surgeries", /^\/surgeries\/\d+$/],
    ["/patients", /^\/patients\/\d+$/],
  ] as const) {
    const href = await first(list, shape);
    if (!href) continue;
    await plain(shape.source.includes("patients") ? `${href}?tab=history` : href);
  }
});

test("3: at 390 the By consultant agenda cuts no name with an ellipsis and no title", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 390, height: HEIGHT });
  await page.goto("/appointments");
  await pageShown(page);
  const agenda = page.getByRole("region", { name: "By consultant" });
  await expect(agenda).toBeVisible();
  // Open every consultant, so the bookings inside are checked too.
  for (const d of await agenda.locator("details").all()) await d.evaluate((el) => ((el as HTMLDetailsElement).open = true));
  const cut = await agenda.evaluate((box) => {
    const out: string[] = [];
    for (const el of box.querySelectorAll<HTMLElement>("*")) {
      if (!el.checkVisibility()) continue;
      if (getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth && !el.closest("[title]"))
        out.push((el.textContent ?? "").trim().slice(0, 40));
    }
    const page = document.body.scrollWidth - document.documentElement.clientWidth;
    if (page > 1) out.push(`the page scrolls sideways by ${page}px`);
    return out;
  });
  expect(cut).toEqual([]);
});
