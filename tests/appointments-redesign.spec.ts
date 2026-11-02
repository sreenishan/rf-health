import { expect, test, type Locator, type Page } from "@playwright/test";
import { daysFromNow, isoDay, signInAs } from "./support/journey";

/**
 * The Appointments redesign (presentation only) keeps every behaviour of the
 * screen it replaced. This locks what the new look must not change:
 *
 *  - the Day / Week / List switch and the date navigation (previous, next,
 *    a date with Go or Enter, Today) lead to the same URLs as before;
 *  - a free slot is still one real link per cell, in the tab order, to the
 *    same booking URL; its "Book" hint shows on keyboard focus only;
 *  - a booked card opens the same appointment and says its status in words
 *    (title and accessible name) with an icon, never by colour alone;
 *  - the slot times and the two header rows stay pinned while the grid
 *    scrolls inside its own box;
 *  - the page itself never scrolls sideways, at any width, in any view;
 *  - the front desk and the administrator book; a doctor sees free slots as
 *    free and no booking link anywhere.
 *
 * READ ONLY: sign-ins and page views (no booking is made or changed).
 */

const DAY = 1440;

/** A date far enough ahead to be a quiet day, as the booking links carry it. */
const QUIET = isoDay(daysFromNow(45));

async function open(page: Page, url: string, width = DAY, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(url);
}

function hrefOf(l: Locator) {
  return l.getAttribute("href");
}

test("view switch and date navigation keep their URLs (Day and Week)", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, `/appointments?date=${QUIET}`);
  await expect(page.getByRole("heading", { level: 1, name: "Appointments" })).toBeVisible();

  const views = page.getByRole("navigation", { name: "Schedule view" });
  await expect(views.getByRole("link", { name: "Day" })).toHaveAttribute("aria-current", "page");
  expect(await hrefOf(views.getByRole("link", { name: "Day" }))).toBe(`/appointments?date=${QUIET}`);
  expect(await hrefOf(views.getByRole("link", { name: "Week" }))).toBe(`/appointments?date=${QUIET}&view=week`);
  expect(await hrefOf(views.getByRole("link", { name: "List" }))).toBe(`/appointments?date=${QUIET}&view=list`);

  const prev = isoDay(daysFromNow(44));
  const next = isoDay(daysFromNow(46));
  expect(await hrefOf(page.getByRole("link", { name: "Previous day" }))).toBe(`/appointments?date=${prev}`);
  expect(await hrefOf(page.getByRole("link", { name: "Next day" }))).toBe(`/appointments?date=${next}`);
  const today = page.getByRole("link", { name: "Today", exact: true });
  expect(await hrefOf(today)).toBe("/appointments");
  await expect(today).not.toHaveAttribute("aria-current", "true");

  // Book Appointment, the one primary action, carries the shown day.
  expect(await hrefOf(page.getByRole("link", { name: "Book Appointment" }))).toBe(`/appointments/new?date=${QUIET}`);

  // A date and Go; then a date and Enter (navigation: Enter is meant to go there).
  const field = page.getByLabel("Schedule date");
  await field.fill(next);
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/appointments" && u.searchParams.get("date") === next);
  await page.getByLabel("Schedule date").fill(prev);
  await page.getByLabel("Schedule date").press("Enter");
  await page.waitForURL((u) => u.pathname === "/appointments" && u.searchParams.get("date") === prev);

  // Today, from any day, is today with aria-current.
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/appointments" && !u.search);
  await expect(page.getByRole("link", { name: "Today", exact: true })).toHaveAttribute("aria-current", "true");

  // Week: the same switch, a week's step, and a jump that stays in the Week view.
  await open(page, `/appointments?date=${QUIET}&view=week`);
  await expect(views.getByRole("link", { name: "Week" })).toHaveAttribute("aria-current", "page");
  expect(await hrefOf(page.getByRole("link", { name: "Previous week" }))).toBe(
    `/appointments?date=${isoDay(daysFromNow(38))}&view=week`
  );
  expect(await hrefOf(page.getByRole("link", { name: "Next week" }))).toBe(
    `/appointments?date=${isoDay(daysFromNow(52))}&view=week`
  );
  expect(await hrefOf(page.getByRole("link", { name: "From Today" }))).toBe("/appointments?view=week");
  await page.getByLabel("Schedule date").fill(next);
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("date") === next && u.searchParams.get("view") === "week");

  // A week cell and a day header open that day's grid.
  const cell = page.locator("[data-week-grid] tbody td a").first();
  expect(await hrefOf(cell)).toBe(`/appointments?date=${next}`);
  await expect(cell).toHaveAttribute("aria-label", /^.+, .+: \d+ of \d+ slots booked$/);
  expect(await hrefOf(page.locator("[data-week-grid] thead th a").first())).toBe(`/appointments?date=${next}`);
});

test("List view keeps its range and status links", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, `/appointments?date=${QUIET}&view=list`);
  const views = page.getByRole("navigation", { name: "Schedule view" });
  await expect(views.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
  const range = page.getByRole("navigation", { name: "Range" });
  expect(await hrefOf(range.getByRole("link", { name: "Next 7 days" }))).toBe(
    `/appointments?view=list&date=${QUIET}&range=next7`
  );
  expect(await hrefOf(range.getByRole("link", { name: "Past 7 days" }))).toBe(
    `/appointments?view=list&date=${QUIET}&range=past7`
  );
  const status = page.getByRole("navigation", { name: "Status" });
  expect(await hrefOf(status.getByRole("link", { name: /^Arrived/ }))).toBe(
    `/appointments?view=list&date=${QUIET}&status=arrived`
  );
  expect(await hrefOf(page.getByRole("link", { name: "Book Appointment" }))).toBe(`/appointments/new?date=${QUIET}`);
  // One breadcrumb only: the app header's (the page draws none of its own).
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
});

const STATUS_WORD = /^(Booked|Confirmed|Arrived|Seen|No-show|Cancelled)$/;
const RECORD = /^\/appointments\/\d+$/;

test("List rows say their status in words and open their appointment", async ({ page }) => {
  await signInAs(page, "front_desk");
  let rows = page.locator("table tbody tr").filter({ has: page.getByRole("link", { name: "Open" }) });
  for (const range of ["next7", "past7"]) {
    await open(page, `/appointments?view=list&range=${range}`);
    if ((await rows.count()) > 0) break;
  }
  test.skip((await rows.count()) === 0, "no bookings within a week of today in this copy");
  const row = rows.first();
  expect(await hrefOf(row.getByRole("link", { name: "Open" }))).toMatch(RECORD);
  // The status shares the last cell with Open (Status / Action, as on the queues): read the status itself.
  const status = row.locator("td").nth(4).locator(":scope > span").first();
  expect((await status.innerText()).trim()).toMatch(STATUS_WORD);
  await expect(status.locator("svg"), "an icon beside the word").toHaveCount(1);
});

test("the Cancelled panel and the just-booked notice link to their appointments", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A day with a cancellation, within a week of today (read only).
  const heading = page.getByRole("heading", { name: /^Cancelled · \d+$/ });
  let cancelledDay = "";
  for (const n of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6, -7, 7]) {
    const iso = isoDay(daysFromNow(n));
    await page.goto(`/appointments?date=${iso}`);
    if ((await heading.count()) > 0) {
      cancelledDay = iso;
      break;
    }
  }
  if (cancelledDay) {
    const links = page.locator("section", { has: heading }).locator("tbody a");
    expect(await links.count()).toBeGreaterThan(0);
    expect(await hrefOf(links.first())).toMatch(RECORD);
  }

  // ?booked=<an appointment on the shown day> shows the notice with its link.
  const iso = await dayWithBookings(page);
  test.skip(!iso && !cancelledDay, "no bookings within a week of today in this copy");
  if (!iso) return;
  const card = page.locator('[data-day-grid] a[href^="/appointments/"]:not([href^="/appointments/new"])').first();
  const href = (await hrefOf(card))!;
  await page.goto(`/appointments?date=${iso}&booked=${href.split("/").pop()}`);
  const notice = page.getByRole("status").filter({ hasText: "booked with" });
  await expect(notice).toBeVisible();
  expect(await hrefOf(notice.getByRole("link", { name: "Open appointment" }))).toBe(href);
});

test("a free slot is one keyboard-reachable link to the same booking URL", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, `/appointments?date=${QUIET}`);
  const grid = page.locator("[data-day-grid]");
  await expect(grid).toBeVisible();

  const row = grid.locator('tbody tr[data-slot="09:00"]');
  const links = row.locator("td :is(a, button)");
  const doctors = await grid.locator('thead th[scope="col"]').count();
  expect(doctors).toBeGreaterThan(3);
  await expect(links, "exactly one control per doctor in a slot row").toHaveCount(doctors);

  const free = row.locator('td a[href^="/appointments/new?"]');
  expect(await free.count(), "a quiet day has bookable free slots").toBeGreaterThan(1);
  const first = free.first();
  expect(await hrefOf(first)).toMatch(new RegExp(`^/appointments/new\\?date=${QUIET}&consultantId=\\d+&slot=09%3A00$`));
  await expect(first).toHaveAccessibleName(/^Book 9:00\s?am with .+$/);

  // The "Book" hint is hidden at rest and shown on keyboard focus.
  const hint = first.locator("span[aria-hidden]").first();
  await expect.poll(() => hint.evaluate((n) => getComputedStyle(n).opacity)).toBe("0");
  await page.keyboard.press("Tab"); // gives the page keyboard modality
  await first.focus();
  await expect(first).toBeFocused();
  await expect.poll(() => hint.evaluate((n) => getComputedStyle(n).opacity)).toBe("1");

  // Tab moves to the next doctor's cell in the same row: the slot is in the tab order.
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => document.activeElement?.closest("tr")?.getAttribute("data-slot"));
  expect(focused).toBe("09:00");

  // A skip link before the grid jumps past its many tab stops.
  expect(await hrefOf(page.getByRole("link", { name: "Skip timetable" }))).toBe("#day-grid-end");
  await expect(page.locator("#day-grid-end")).toBeAttached();

  // Followed, it opens the booking form with the same consultant, day and slot.
  const target = (await hrefOf(first))!;
  await first.press("Enter");
  await page.waitForURL((u) => u.pathname + u.search === target);
});

/** The first day, today outward, whose grid shows a booked card. */
async function dayWithBookings(page: Page): Promise<string> {
  for (const n of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6, -7, 7]) {
    const iso = isoDay(daysFromNow(n));
    await page.goto(`/appointments?date=${iso}`);
    const card = page.locator('[data-day-grid] a[href^="/appointments/"]:not([href^="/appointments/new"])');
    if ((await card.count()) > 0) return iso;
  }
  return "";
}

test("a booked card opens the same appointment and says its status in words", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1920, height: 1080 });
  const iso = await dayWithBookings(page);
  test.skip(!iso, "no bookings within a week of today in this copy");

  const card = page.locator('[data-day-grid] a[href^="/appointments/"]:not([href^="/appointments/new"])').first();
  const href = (await hrefOf(card))!;
  expect(href).toMatch(/^\/appointments\/\d+$/);
  const status = /(Booked|Confirmed|Arrived|Seen|No-show)/;
  await expect(card).toHaveAttribute(
    "title",
    new RegExp(`^.+ \\(.+\\) · \\d{1,2}:\\d{2}\\s?[ap]m · ${status.source} · .+$`, "i")
  );
  await expect(card).toHaveAccessibleName(status);
  // An icon beside the reason, in the status's tone: never colour alone.
  await expect(card.locator("svg")).toHaveCount(1);
  // And the word itself, shown on the card at every column width.
  await expect(card.locator("[data-status-word]")).toBeVisible();
  await expect(card.locator("[data-status-word]")).toHaveText(new RegExp(`^${status.source}$`));

  await card.click();
  await page.waitForURL((u) => u.pathname === href);
});

test("the slot times and both header rows stay pinned while the grid scrolls", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, `/appointments?date=${QUIET}`, 1024, 768);
  const grid = page.locator("[data-day-grid]");
  await expect(grid).toBeVisible();
  await grid.scrollIntoViewIfNeeded();
  const box = (await grid.boundingBox())!;

  await grid.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    el.scrollTop = el.scrollHeight;
  });
  expect(await grid.evaluate((el) => el.scrollLeft), "the grid, not the page, scrolls sideways").toBeGreaterThan(0);
  expect(await grid.evaluate((el) => el.scrollTop), "and down").toBeGreaterThan(0);

  const department = (await grid.locator('thead th[scope="colgroup"]').last().boundingBox())!;
  const doctor = (await grid.locator('thead th[scope="col"]').last().boundingBox())!;
  const time = (await grid.locator('tbody tr[data-slot] th[scope="row"]').last().boundingBox())!;
  expect(Math.abs(department.y - box.y), "department row pinned at the top").toBeLessThanOrEqual(1);
  expect(Math.abs(doctor.y - (department.y + department.height)), "doctors' row pinned under it").toBeLessThanOrEqual(1);
  expect(Math.abs(time.x - box.x), "slot time pinned at the left").toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("the Day summary's count labels fit their cards on one line, whatever the rail leaves", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAs(page, "front_desk");
  // No saved rail choice: the icon rail from 1024 to 1279px, the labelled rail from 1280px.
  // `fits`: the label stays inside its card's content box. The one-row layout starts at a 980px
  // summary (1104px with the icon rail, 1324px with the labelled one); just above that the longest
  // label may reach a few px into the card's 14px right padding, never near its edge.
  for (const [width, height, fits] of [
    [1024, 768, true],
    [1100, 800, true],
    [1104, 800, false],
    [1279, 800, true],
    [1280, 800, true],
    [1326, 900, false],
    [1440, 900, true],
    [1920, 1080, true],
  ] as const) {
    await open(page, `/appointments?date=${QUIET}`, width, height);
    const summary = page.getByRole("region", { name: "Day summary" });
    await expect(summary).toBeVisible();
    const labels = await summary.evaluate((section) =>
      Array.from(section.querySelectorAll<HTMLElement>("ul > li .microlabel")).map((label) => {
        const card = label.closest("li")!;
        const cs = getComputedStyle(card);
        const box = card.getBoundingClientRect();
        const innerRight = box.right - parseFloat(cs.borderRightWidth);
        const range = document.createRange();
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        const lines = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
        return {
          word: label.textContent?.trim() ?? "",
          overrun: text.right - (innerRight - parseFloat(cs.paddingRight)),
          clear: innerRight - text.right,
          lines,
        };
      })
    );
    expect(labels.length, `${width}px: the Booked card and six counts`).toBe(7);
    for (const l of labels) {
      expect(l.lines, `${width}px: ${l.word} on one line`).toBe(1);
      expect(l.clear, `${width}px: ${l.word} keeps clear of its card's edge`).toBeGreaterThanOrEqual(6);
      if (fits) expect(l.overrun, `${width}px: ${l.word} inside its card's content box`).toBeLessThanOrEqual(0.5);
    }
  }
});

const WIDTHS: [number, number][] = [
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

test("the page never scrolls sideways, at any width, in any view", async ({ page }) => {
  test.setTimeout(180_000);
  await signInAs(page, "front_desk");
  for (const [width, height] of WIDTHS) {
    for (const url of ["/appointments", "/appointments?view=week", "/appointments?view=list&range=next7"]) {
      await open(page, url, width, height);
      await expect(page.getByRole("heading", { level: 1, name: "Appointments" })).toBeVisible();
      const [doc, client] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(doc, `${url} at ${width}: no horizontal page scroll`).toBeLessThanOrEqual(client);
    }
  }
});

test("phone and tablet: the day reads by consultant, every free slot books; no timetable on a phone", async ({ page }) => {
  await signInAs(page, "front_desk");
  const agenda = page.getByRole("region", { name: "By consultant" });
  const target = new RegExp(`^/appointments/new\\?date=${QUIET}&consultantId=\\d+&slot=\\d{2}%3A\\d{2}$`);
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
  ] as const) {
    await open(page, `/appointments?date=${QUIET}`, width, height);
    await expect(agenda).toBeVisible();
    const first = agenda.locator("details").first();
    await first.locator("summary").click();
    // A quiet day: each free slot of a bookable consultant is a time chip to the same booking URL.
    const chips = first.getByRole("link", { name: /^Book \d{1,2}:\d{2}\s?[ap]m with .+$/ });
    expect(await chips.count()).toBeGreaterThan(1);
    for (const chip of [chips.first(), chips.last()]) {
      await expect(chip).toBeVisible();
      expect(await hrefOf(chip)).toMatch(target);
    }
    // A phone gets no timetable (two columns in a 390px box); a tablet keeps it, at readable columns.
    if (width < 768) await expect(page.locator("[data-day-grid]"), "no squeezed timetable on a phone").toBeHidden();
    else await expect(page.locator("[data-day-grid]")).toBeVisible();
  }

  // On a desktop the agenda gives way to the timetable.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(agenda).toBeHidden();
  await expect(page.locator("[data-day-grid]")).toBeVisible();
});

test("keyboard focus in the grid brings the pinned header rows under the app header", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, `/appointments?date=${QUIET}`, 1440, 900);
  const grid = page.locator("[data-day-grid]");
  await expect(grid).toBeVisible();
  // Scroll the page so the grid's top is under the app header, then Tab into a slot.
  await grid.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 200));
  await page.keyboard.press("Tab");
  const slot = grid.locator('tbody tr[data-slot="11:00"] td a').first();
  await slot.focus();
  await expect(slot).toBeFocused();
  const headerBottom = await page.locator("[data-app-header]").evaluate((h) => h.getBoundingClientRect().bottom);
  await expect
    .poll(() => grid.locator('thead th[scope="col"]').first().evaluate((th) => th.getBoundingClientRect().top))
    .toBeGreaterThanOrEqual(headerBottom - 1);
});

test("administrator: books like the front desk (canAct allows it)", async ({ page }) => {
  await signInAs(page, "admin");
  await open(page, `/appointments?date=${QUIET}`);
  expect(await hrefOf(page.getByRole("link", { name: "Book Appointment" }))).toBe(`/appointments/new?date=${QUIET}`);
  expect(await page.locator('[data-day-grid] tbody tr[data-slot="09:00"] td a[href^="/appointments/new?"]').count()).toBeGreaterThan(0);
});

for (const role of ["doctor"] as const) {
  test(`${role}: reads the schedule but books nothing`, async ({ page }) => {
    await signInAs(page, role);
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await open(page, `/appointments?date=${QUIET}`, width, height);
      await expect(page.locator("[data-day-grid]")).toBeAttached();
      await expect(page.locator('a[href^="/appointments/new"]')).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Book Appointment" })).toHaveCount(0);
      const free = page.locator('[data-day-grid] tbody tr[data-slot="09:00"] td > span[title$=" is free"]');
      expect(await free.count(), "free slots are shown as free, not as links").toBeGreaterThan(0);
    }
    for (const url of [`/appointments?date=${QUIET}&view=week`, `/appointments?date=${QUIET}&view=list`]) {
      await open(page, url);
      await expect(page.locator('a[href^="/appointments/new"]')).toHaveCount(0);
    }
  });
}
