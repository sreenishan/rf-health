import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SIDEBAR_COOKIE } from "../src/lib/shell";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Nothing a person acts on or reads as a status is cut off inside a table.
 *
 * Wave 2's visual check passed screens whose tables overflowed their cards at
 * common laptop widths, because the probe never looked inside a scroller or
 * past a card's clipped edge: on /follow-ups at 1024 and 1280 the Book and
 * Cancel buttons and the status badge sat past the card's edge, and on the
 * patient record at 1280 the Recent Visits Record column, with the doctor's
 * Open link to the consultation, was out of view. This locks the fix on the
 * front desk's lists and the patient record, at 1024, 1280 and 1440 (and 390
 * for /opd and /follow-ups, where D22 says phones stop scrolling sideways;
 * and 768 and 390 for the register and every tab of the record, whose rows
 * become stacked records there, so Open and View report stay on screen):
 *
 *  1. every interactive element (link, button, field, summary) and every
 *     status badge (the rounded-chip pill) inside a table sits wholly inside
 *     the visible box of each ancestor that clips it (a table scroller, a
 *     card's overflow-clip, a clamp) and inside the window's width;
 *  2. no table is wider than the box that clips it, so no table scroller
 *     scrolls sideways (from 1024, and at 390 on /opd and /follow-ups);
 *  3. the page itself never scrolls sideways;
 *  4. the appointment summary's values break only between units (a date, a
 *     time, a title and name), and no unit runs past its cell.
 *
 * The rail is in its automatic state (icons at 1024, labelled from 1280), as
 * on a first visit; the worklists are also checked at 1024 with the labelled
 * rail kept open, the narrowest a laptop card gets.
 *
 * READ ONLY: sign-ins and page views. Screens are read as the demo data has
 * them; a screen with no rows to check is skipped with a note, never passed
 * on an empty page.
 */

const LAPTOPS = [1024, 1280, 1440] as const;
const PHONE = 390;
/** Where the record and the register stack their rows (or, for the register at 768, still fit as a table). */
const TABLET_AND_PHONE = [768, PHONE] as const;
const HEIGHT = 900;

/** The patient record's tabs, as its `?tab=` takes them ("" is the Overview). */
const RECORD_TABS = ["", "visits", "prescriptions", "investigations", "follow-ups", "surgeries", "documents", "history"];

type Check = { checked: number; problems: string[] };

/**
 * Rules 1 to 3 on the page as it is now. `tablesMustFit` adds rule 2 (off for
 * the tables that keep the usual phone scroll).
 */
async function inspect(page: Page, tablesMustFit: boolean): Promise<Check> {
  return page.evaluate((mustFit) => {
    const INTERACTIVE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"]';
    const BADGE = "span.rounded-chip";
    const vw = document.documentElement.clientWidth;
    const problems: string[] = [];
    let checked = 0;

    const name = (el: Element) => {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return `${el.tagName.toLowerCase()} "${(text || el.getAttribute("aria-label") || "").slice(0, 48)}"`;
    };
    const where = (el: Element) => {
      const t = el.closest('table, [role="table"]');
      const label =
        t?.getAttribute("aria-label") ||
        t?.closest("section")?.querySelector("h2")?.textContent?.trim() ||
        t?.closest("[aria-label]")?.getAttribute("aria-label") ||
        "a table";
      return label;
    };
    /** Each ancestor that clips its content, with the box it shows (padding box, no scrollbar). */
    const clippers = (el: Element) => {
      const out: { el: Element; x: boolean; y: boolean; left: number; right: number; top: number; bottom: number }[] = [];
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const x = cs.overflowX !== "visible";
        const y = cs.overflowY !== "visible";
        if (!x && !y) continue;
        const b = a.getBoundingClientRect();
        const left = b.left + parseFloat(cs.borderLeftWidth);
        const top = b.top + parseFloat(cs.borderTopWidth);
        out.push({ el: a, x, y, left, right: left + a.clientWidth, top, bottom: top + a.clientHeight });
      }
      return out;
    };
    const tag = (a: Element) => `${a.tagName.toLowerCase()}${a.classList.contains("table-scroll") ? ".table-scroll" : ""}`;

    const tables = [...document.querySelectorAll('#main-content table, #main-content [role="table"]')];
    const seen = new Set<Element>();
    for (const t of tables) {
      for (const el of t.querySelectorAll(`${INTERACTIVE}, ${BADGE}`)) {
        if (seen.has(el)) continue;
        seen.add(el);
        // Not drawn, or hidden on purpose (closed <details>, visibility hidden, screen-reader-only copies).
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue;
        checked += 1;
        const at = `[${r.left.toFixed(0)}..${r.right.toFixed(0)}]`;
        if (r.left < -0.5 || r.right > vw + 0.5) {
          problems.push(`${where(el)}: ${name(el)} ${at} leaves the window (0..${vw})`);
          continue;
        }
        for (const c of clippers(el)) {
          const outX = c.x && (r.left < c.left - 0.5 || r.right > c.right + 0.5);
          const outY = c.y && (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5);
          if (outX || outY) {
            problems.push(
              `${where(el)}: ${name(el)} ${at} is cut off by its ${tag(c.el)} [${c.left.toFixed(0)}..${c.right.toFixed(0)}]`
            );
            break;
          }
        }
      }
    }

    if (mustFit) {
      for (const t of tables) {
        if (!t.checkVisibility()) continue;
        const w = t.getBoundingClientRect().width;
        const box = clippers(t).find((c) => c.x);
        if (box && w > box.right - box.left + 1) {
          problems.push(
            `${where(t)}: the table is ${w.toFixed(0)}px in a ${(box.right - box.left).toFixed(0)}px ${tag(box.el)}, so it scrolls or is cut sideways`
          );
        }
      }
    }

    const sw = document.documentElement.scrollWidth;
    if (sw > vw + 1) problems.push(`the page scrolls sideways (${sw}px in ${vw}px)`);
    return { checked, problems };
  }, tablesMustFit);
}

/** Opens a page at a width and returns what rules 1 to 3 found, each problem prefixed with where. */
async function check(page: Page, path: string, width: number, tablesMustFit = width >= 1024): Promise<Check> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(path);
  await pageShown(page);
  const r = await inspect(page, tablesMustFit);
  return { checked: r.checked, problems: r.problems.map((p) => `${path} at ${width}px: ${p}`) };
}

/** Keeps the labelled rail open (the saved choice "expanded"), so a 1024 window gives the card its narrowest width. */
async function keepRailOpen(context: BrowserContext, page: Page): Promise<void> {
  await context.addCookies([{ name: SIDEBAR_COOKIE, value: "0", url: new URL(page.url()).origin }]);
}

/** The record of the patient with the most visits: the record with the most rows in its tabs. */
async function busiestRecord(page: Page): Promise<string | null> {
  await page.goto("/patients?filter=visits&sort=visits");
  await pageShown(page);
  const links = page.locator('#main-content tbody a[href^="/patients/"]');
  if ((await links.count()) === 0) return null;
  const href = await links.first().getAttribute("href");
  return href && /^\/patients\/\d+$/.test(href) ? href : null;
}

/** An appointment page, from this week's list (either side of today), else any listed one. */
async function someAppointment(page: Page): Promise<string | null> {
  for (const url of ["/appointments?view=list&range=next7", "/appointments?view=list&range=past7", "/appointments?view=list"]) {
    await page.goto(url);
    await pageShown(page);
    const hrefs = await page
      .locator('#main-content a[href^="/appointments/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "").filter((h) => /^\/appointments\/\d+$/.test(h)));
    if (hrefs.length > 0) return hrefs[0];
  }
  return null;
}

/** The first link on a page whose href matches `shape` (a record of a list), or null when the list is empty. */
async function firstLink(page: Page, listPath: string, shape: RegExp, selector = '#main-content a[href^="/"]'): Promise<string | null> {
  await page.goto(listPath);
  await pageShown(page);
  const hrefs = await page.locator(selector).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return hrefs.find((h) => shape.test(h)) ?? null;
}

/** Rules 1 to 3 at every laptop width, the 1024 window with the labelled rail open, and a tablet and a phone. */
async function everyWidth(page: Page, context: BrowserContext, path: string): Promise<Check> {
  const problems: string[] = [];
  let checked = 0;
  for (const w of [...LAPTOPS, ...TABLET_AND_PHONE]) {
    // From 1024 no table may scroll sideways; below it the tables stack (STACK_640, STACK_420, STACK_860).
    const r = await check(page, path, w, true);
    problems.push(...r.problems);
    checked += r.checked;
  }
  await keepRailOpen(context, page);
  const narrow = await check(page, path, 1024, true);
  problems.push(...narrow.problems.map((p) => `${p} (rail kept open)`));
  await context.clearCookies({ name: SIDEBAR_COOKIE });
  return { checked: checked + narrow.checked, problems };
}

/**
 * Waves 3 and 4 (the clinical, ward, bed, admission and surgery screens): the clip probe found their tables
 * scrolling sideways with data or a control behind the scroll (Admission Requests at 768 and 390, the doctor's
 * chart Vitals at 1280, the bed page's and the ward chart's histories and the patient pickers at 390). Each now
 * fits from 1024 and stacks its records below it; this locks that at 1440, 1280, 1024 (also with the rail open),
 * 768 and 390. READ ONLY.
 */
test.describe("nothing in a clinical or ward table is cut off", () => {
  test("/admissions: the wait, the status and Admit stay in view; on a phone each request is a stacked record", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    await page.goto("/admissions");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no admission request in the current demo data");

    const { checked, problems } = await everyWidth(page, context, "/admissions");
    expect(checked, "Admit and the status badges were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);

    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/admissions");
    await pageShown(page);
    const requests = page.getByRole("table", { name: "Admission requests" });
    await expect(requests.locator("thead")).toBeHidden();
    const admit = requests.getByRole("link", { name: "Admit", exact: true }).first();
    await admit.scrollIntoViewIfNeeded();
    await expect(admit).toBeInViewport({ ratio: 1 });
  });

  test("/beds/[id], occupied: the vitals and the clinical notes fit or stack", async ({ page, context }) => {
    await signInAs(page, "nurse");
    // An occupied tile's title names the patient and the UHID in brackets.
    const bed = await firstLink(page, "/beds", /^\/beds\/\d+$/, '#main-content a[href^="/beds/"][title*="("]');
    test.skip(!bed, "no occupied bed in the current demo data");
    const { problems } = await everyWidth(page, context, bed!);
    expect(problems).toEqual([]);
  });

  test("/nurse/inpatients/[id]: the Nursing Notes and the Vitals Chart fit or stack", async ({ page, context }) => {
    await signInAs(page, "nurse");
    const chart = await firstLink(page, "/nurse/inpatients", /^\/nurse\/inpatients\/\d+$/);
    test.skip(!chart, "no patient in the wards in the current demo data");
    const { problems } = await everyWidth(page, context, chart!);
    expect(problems).toEqual([]);
  });

  test("/doctor/inpatients/[id]: the side column's vitals history keeps SpO₂ in view at 1280", async ({ page, context }) => {
    await signInAs(page, "doctor");
    const chart = await firstLink(page, "/doctor/inpatients", /^\/doctor\/inpatients\/\d+$/);
    test.skip(!chart, "no inpatient for the doctor in the current demo data");
    const { problems } = await everyWidth(page, context, chart!);
    expect(problems).toEqual([]);
  });

  test("/surgeries: every list keeps the status and Open in view, a cancelled case's reason included", async ({ page, context }) => {
    await signInAs(page, "doctor");
    const problems: string[] = [];
    let lists = 0;
    for (const tab of ["scheduled", "ready", "awaiting", "pending", "completed", "closed"]) {
      const path = `/surgeries?tab=${tab}`;
      await page.goto(path);
      await pageShown(page);
      if ((await page.locator("#main-content tbody tr").count()) === 0) continue;
      lists += 1;
      problems.push(...(await everyWidth(page, context, path)).problems);
    }
    test.skip(lists === 0, "no surgery case in the current demo data");
    expect(problems).toEqual([]);
  });

  // The patient pickers: Casualty Arrival and Book Appointment share Wave 2's PatientPicker; Plan Surgery has its own.
  for (const [role, path] of [
    ["nurse", "/emergency/new"],
    ["doctor", "/surgeries/new"],
    ["front_desk", "/appointments/new"],
  ] as const) {
    test(`${path}: the patient picker keeps every match's facts in view; on a phone each match is a stacked record`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      await page.goto(path);
      await pageShown(page);
      test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient listed by the picker");
      const { problems } = await everyWidth(page, context, path);
      expect(problems).toEqual([]);
    });
  }
});

test.describe("nothing in a table is cut off", () => {
  test("/follow-ups: Book, Cancel, Open and the status stay inside the card, from a phone to 1440", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    const path = "/follow-ups?view=all";
    await page.goto(path);
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no follow-up in the current demo data");

    const problems: string[] = [];
    let checked = 0;
    for (const w of [...LAPTOPS, PHONE]) {
      // D22: on a phone the list is stacked rows; nothing scrolls sideways there either.
      const r = await check(page, path, w, true);
      problems.push(...r.problems);
      checked += r.checked;
    }
    await keepRailOpen(context, page);
    const narrow = await check(page, path, 1024, true);
    problems.push(...narrow.problems.map((p) => `${p} (rail kept open)`));

    expect(checked, "links, buttons and badges were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);
    // The row actions keep the names the follow-up journey presses (tests/followups.spec.ts).
    const book = page.getByRole("link", { name: /^Book appointment for / });
    if ((await book.count()) > 0) await expect(book.first()).toBeVisible();
  });

  test("/opd: the status and Close visit stay in view; on a phone each visit is a stacked row", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no OPD visit today in the current demo data");

    const problems: string[] = [];
    for (const w of [...LAPTOPS, PHONE]) problems.push(...(await check(page, "/opd", w, true)).problems);
    await keepRailOpen(context, page);
    problems.push(...(await check(page, "/opd", 1024, true)).problems.map((p) => `${p} (rail kept open)`));
    expect(problems).toEqual([]);

    // At 390 the column headers step aside and each visit is one stacked row: the patient, then its status
    // badge below it, both within the window's width.
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/opd");
    await pageShown(page);
    await expect(page.locator("#main-content thead")).toBeHidden();
    const first = page.locator("#main-content tbody tr").first();
    const cell = first.locator("[data-patient-cell]");
    const badge = first.locator("span.rounded-chip").first();
    await cell.scrollIntoViewIfNeeded();
    await expect(cell).toBeVisible();
    await expect(badge).toBeVisible();
    const [c, b] = [(await cell.boundingBox())!, (await badge.boundingBox())!];
    expect(b.y, "the status sits below the patient, not in a column beside it").toBeGreaterThan(c.y + c.height - 1);
    expect(b.x + b.width, "the status is within the window").toBeLessThanOrEqual(PHONE);
  });

  test("/patients: every column of the register fits the card at 1024, 1280 and 1440", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient in the current demo data");

    const problems: string[] = [];
    for (const w of LAPTOPS) problems.push(...(await check(page, "/patients", w)).problems);
    await keepRailOpen(context, page);
    problems.push(...(await check(page, "/patients", 1024)).problems.map((p) => `${p} (rail kept open)`));
    expect(problems).toEqual([]);

    // Last Visit is the register's last column: in view at 1280, the width the finding was seen at.
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await page.goto("/patients");
    await pageShown(page);
    await expect(page.locator("#main-content thead th").last()).toHaveText(/^Last Visit/);
    await expect(page.locator("#main-content thead th").last()).toBeInViewport({ ratio: 1 });
  });

  test("/patients/[id]: the Overview and every tab, as the doctor; Recent Visits keeps Open in view", async ({ page }) => {
    await signInAs(page, "doctor");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");

    const problems: string[] = [];
    for (const w of LAPTOPS) {
      for (const tab of RECORD_TABS) {
        problems.push(...(await check(page, tab ? `${record}?tab=${tab}` : record!, w)).problems);
      }
    }
    expect(problems).toEqual([]);

    // The finding itself: at 1280 the Overview's Recent Visits shows its Record column.
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await page.goto(record!);
    await pageShown(page);
    const recent = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recent Visits" }) }).first();
    const header = recent.locator("thead th").last();
    await expect(header).toHaveText(/^Record$/i);
    const box = (await recent.boundingBox())!;
    const th = (await header.boundingBox())!;
    expect(th.x + th.width, "the Record column ends inside the panel").toBeLessThanOrEqual(box.x + box.width + 0.5);
  });

  test("/patients/[id] on a tablet and a phone: every tab's rows are stacked records, nothing behind a sideways scroll", async ({
    page,
  }) => {
    await signInAs(page, "doctor");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");

    const problems: string[] = [];
    let checked = 0;
    for (const w of TABLET_AND_PHONE) {
      for (const tab of RECORD_TABS) {
        const r = await check(page, tab ? `${record}?tab=${tab}` : record!, w, true);
        problems.push(...r.problems);
        checked += r.checked;
      }
    }
    expect(checked, "links and badges in the record's tables were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);

    // The finding at 390: the Overview's Recent Visits keeps the doctor's Open link on screen, with no column titles
    // (each visit is a stacked record).
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto(record!);
    await pageShown(page);
    const recent = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recent Visits" }) }).first();
    await expect(recent.locator("thead")).toBeHidden();
    const open = recent.getByRole("link", { name: /^(Open|View)$/ });
    if ((await open.count()) > 0) {
      await open.first().scrollIntoViewIfNeeded();
      await expect(open.first()).toBeInViewport({ ratio: 1 });
    }
  });

  test("/patients on a tablet and a phone: the register fits or stacks, and its sort links stay in view", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient in the current demo data");

    const problems: string[] = [];
    for (const w of TABLET_AND_PHONE) problems.push(...(await check(page, "/patients", w, true)).problems);
    expect(problems).toEqual([]);

    // At 390 each patient is a stacked record; the four sorting titles stay above the list as links, all on screen.
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/patients");
    await pageShown(page);
    const sorts = page.locator("#main-content thead a");
    await expect(sorts).toHaveText([/^Patient/, /^Registered/, /^Visits/, /^Last Visit/]);
    for (const link of await sorts.all()) await expect(link).toBeInViewport({ ratio: 1 });
  });

  test("/patients/[id]: the Overview as the front desk", async ({ page }) => {
    await signInAs(page, "front_desk");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const problems: string[] = [];
    for (const w of LAPTOPS) problems.push(...(await check(page, record!, w)).problems);
    expect(problems).toEqual([]);
  });

  test("/patients/[id]/book-opd: the consultant table fits at 1024, 1280 and 1440", async ({ page }) => {
    await signInAs(page, "front_desk");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const problems: string[] = [];
    let checked = 0;
    for (const w of LAPTOPS) {
      const r = await check(page, `${record}/book-opd`, w);
      problems.push(...r.problems);
      checked += r.checked;
    }
    expect(checked, "the consultant radios were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  test("/appointments/[id]: nothing cut off, and the summary breaks only between units", async ({ page }) => {
    await signInAs(page, "front_desk");
    const appointment = await someAppointment(page);
    test.skip(!appointment, "no appointment in the current demo data");

    const problems: string[] = [];
    for (const w of [...LAPTOPS, PHONE]) {
      const r = await check(page, appointment!, w, w >= 1024);
      problems.push(...r.problems);
      // Rule 4: each no-wrap unit (a date, a time, a title and name) is one line, inside its cell.
      const units = await page.getByRole("region", { name: "Appointment summary" }).evaluate((region) => {
        const out: string[] = [];
        for (const u of region.querySelectorAll<HTMLElement>("li .whitespace-nowrap")) {
          const cell = u.closest("li")!;
          const c = cell.getBoundingClientRect();
          const r = u.getBoundingClientRect();
          const text = (u.textContent ?? "").trim();
          // One box per text node, not per line (a unit such as "24 Oct 2026 ·" is two text nodes on one line):
          // the unit breaks only when its boxes sit on different lines.
          const tops = [...u.getClientRects()].filter((b) => b.width > 0).map((b) => b.top);
          if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 4) out.push(`"${text}" breaks across lines`);
          if (r.right > c.right + 0.5 || r.left < c.left - 0.5) out.push(`"${text}" runs past its cell`);
        }
        return out;
      });
      problems.push(...units.map((u) => `${appointment} at ${w}px: Appointment summary: ${u}`));
    }
    expect(problems).toEqual([]);
  });
});
