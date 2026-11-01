import fs from "node:fs";
import path from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SIDEBAR_COOKIE } from "../src/lib/shell";
import { bookLatestFreeSlot, isoDay, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Screen fixes (owner-approved, 1 Nov 2026), display only:
 *
 *  1. The Appointments List view is a table from 660px of its own box (the
 *     queues' switch), on a 768 tablet and at 1024 with the labelled rail kept
 *     open too: long names, consultants and reasons wrap between words and the
 *     status sits above Open ("Status / Action"), so the table never scrolls
 *     sideways and keeps at least 12px spare. On a phone the rows stay stacked.
 *  2. Book OPD Visit: the "Appointment HH:MM" badge of a consultant the patient
 *     is booked with today sits under the consultant's name, so the consultant
 *     table stays inside its box on a phone and at 1024 with the rail kept open.
 *  3. The Audit Log's Record Corrections list shows a stored status in the
 *     app's words, with the history panel's own mapping (readableChange in
 *     @/components/audit-trail); a value with no label is shown as stored.
 *
 * Widths are checked with a classic scrollbar's room taken (a 17px edge where
 * Playwright's Chromium draws no scrollbar), as no-clipping.spec.ts does.
 *
 * Page views and sign-ins; test 2 books one appointment for today only when the
 * demo data has none still to arrive (on the disposable schema).
 */

const HEIGHT = 900;
const LIST = "/appointments?view=list&range=next7";
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

/**
 * A classic scrollbar's room on every page, as no-clipping.spec.ts takes it: a vertical scrollbar, and where
 * Playwright's Chromium draws none, a 17px transparent edge on the right (the widest classic scrollbar).
 */
async function classicScrollbar(context: BrowserContext) {
  await context.addInitScript(() => {
    const scrollbar = () => {
      const s = document.createElement("style");
      s.textContent = "html{overflow-y:scroll}";
      document.head.appendChild(s);
      const drawn = window.innerWidth - document.documentElement.clientWidth;
      if (drawn < 15) s.textContent += `html{border-right:${17 - drawn}px solid transparent}`;
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scrollbar);
    else scrollbar();
  });
}

async function at(page: Page, context: BrowserContext, path: string, width: number, railOpen = false) {
  await context.clearCookies({ name: SIDEBAR_COOKIE });
  if (railOpen) await context.addCookies([{ name: SIDEBAR_COOKIE, value: "0", url: new URL(page.url()).origin }]);
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(path);
  await pageShown(page);
}

type Fit = {
  display: string;
  rowsAreRows: boolean;
  sideways: number;
  needed: number;
  box: number;
  outside: string[];
  cutWithoutTitle: string[];
  page: number;
};

/** How a table sits in the box that clips it: its display, its sideways scroll, the width it needs, what leaves the box. */
async function fit(page: Page, selector: string): Promise<Fit> {
  return page.locator(selector).first().evaluate((t: HTMLElement) => {
    let box: HTMLElement | null = null;
    for (let a = t.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== "visible") {
        box = a;
        break;
      }
    }
    const b = box ?? document.documentElement;
    const br = b.getBoundingClientRect();
    const prev = t.style.getPropertyValue("width");
    t.style.setProperty("width", "min-content", "important");
    const needed = t.getBoundingClientRect().width;
    t.style.removeProperty("width");
    if (prev) t.style.setProperty("width", prev);
    const outside: string[] = [];
    for (const el of t.querySelectorAll("a[href], button, input, span.rounded-chip")) {
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1) continue;
      if (r.left < br.left - 0.5 || r.right > br.left + b.clientWidth + 0.5) outside.push((el.textContent ?? "").trim().slice(0, 40));
    }
    const cutWithoutTitle: string[] = [];
    for (const el of t.querySelectorAll<HTMLElement>("*")) {
      if (!el.checkVisibility()) continue;
      if (getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.closest("[title]"))
        cutWithoutTitle.push((el.textContent ?? "").trim().slice(0, 40));
    }
    const rows = [...t.querySelectorAll<HTMLElement>("tr")].filter((tr) => tr.checkVisibility());
    return {
      display: getComputedStyle(t).display,
      rowsAreRows: rows.every((tr) => getComputedStyle(tr).display === "table-row"),
      sideways: b.scrollWidth - b.clientWidth,
      needed: Math.round(needed),
      box: b.clientWidth,
      outside,
      cutWithoutTitle,
      // With the 17px edge the root's clientWidth still counts it, so the body's overflow is read against the rest.
      page: document.body.scrollWidth - (document.documentElement.clientWidth - (parseFloat(getComputedStyle(document.documentElement).borderRightWidth) || 0)),
    };
  });
}

const WIDTHS: [number, boolean][] = [
  [1440, false],
  [1280, false],
  [1024, false],
  [1024, true],
  [768, false],
];

test.describe("1: the Appointments List view fits its card", () => {
  test("a table from 768 to 1440 (rail kept open at 1024 too) with 12px spare, nothing sideways or cut; stacked at 390", async ({
    page,
    context,
  }) => {
    await classicScrollbar(context);
    await signInAs(page, "front_desk");
    await at(page, context, LIST, 1440);
    const table = 'table[aria-label="Appointments"]';
    test.skip((await page.locator(`${table} tbody tr:has(td)`).count()) === 0, "no booking in the next 7 days in the current demo data");
    const problems: string[] = [];
    for (const [w, open] of WIDTHS) {
      await at(page, context, LIST, w, open);
      const f = await fit(page, table);
      const where = `${w}px${open ? " (rail kept open)" : ""}`;
      if (f.display !== "table" || !f.rowsAreRows) problems.push(`${where}: stacked rows, not a table`);
      if (f.sideways > 1) problems.push(`${where}: the table scrolls sideways by ${f.sideways}px`);
      if (f.box - f.needed < 12) problems.push(`${where}: the table needs ${f.needed}px in a ${f.box}px box (under 12px spare)`);
      for (const o of f.outside) problems.push(`${where}: "${o}" leaves the box`);
      for (const c of f.cutWithoutTitle) problems.push(`${where}: "${c}" is cut with no title`);
      if (f.page > 1) problems.push(`${where}: the page scrolls sideways by ${f.page}px`);
    }
    await at(page, context, LIST, 390);
    const phone = await fit(page, table);
    expect(phone.display, "stacked rows on a phone").toBe("block");
    expect(phone.page, "the page does not scroll sideways on a phone").toBeLessThanOrEqual(1);
    expect(phone.outside, "nothing leaves the card on a phone").toEqual([]);
    expect(problems).toEqual([]);
  });

  test("the table's columns: Status / Action is one column, the consultant cell keeps its title", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    await at(page, context, LIST, 1024, true);
    const table = page.locator('table[aria-label="Appointments"]');
    test.skip((await table.locator("tbody tr:has(td)").count()) === 0, "no booking in the next 7 days in the current demo data");
    const heads = await table.locator('thead th[role="columnheader"]').allInnerTexts();
    expect(heads.map((h) => h.replace(/\s+/g, " ").trim().toUpperCase())).toEqual(["TIME", "PATIENT", "CONSULTANT", "REASON", "STATUS / ACTION"]);
    // Every booking row: the status and Open in its last cell, the consultant cell's "<consultant> · <department>" title.
    const rows = table.locator("tbody tr:has(td)");
    const n = await rows.count();
    for (let i = 0; i < Math.min(n, 10); i++) {
      const last = rows.nth(i).locator("td").last();
      await expect(last.locator("span.rounded-chip")).toHaveCount(1);
      await expect(last.getByRole("link", { name: /Open/ })).toBeVisible();
      await expect(rows.nth(i).locator("td:nth-child(3) span[title]")).toHaveAttribute("title", / · /);
    }
  });
});

test.describe("2: Book OPD Visit, a consultant with an appointment today", () => {
  test("the Appointment badge sits under the name and the consultant table stays in its box at 390, 768 and 1024 (rail kept open too)", async ({
    page,
    context,
  }) => {
    await classicScrollbar(context);
    await signInAs(page, "front_desk");
    // A booking still to arrive today: its patient's Book OPD page shows the badge beside that consultant.
    const today = "/appointments?view=list&status=awaiting";
    await at(page, context, today, 1440);
    const firstAwaiting = async () => {
      const row = page.locator('table[aria-label="Appointments"] tbody tr:has(td)').first();
      if ((await row.count()) === 0) return null;
      const patient = (await row.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";
      const title = (await row.locator("td:nth-child(3) span[title]").getAttribute("title")) ?? "";
      return { patient, department: title.split(" · ").slice(1).join(" · ") };
    };
    let booking = await firstAwaiting();
    if (!booking) {
      // None in the demo data: book the first registered patient with the first consultant in today's latest free slot.
      await page.goto("/patients");
      await pageShown(page);
      const patientId = ((await page.locator('#main-content tbody a[href^="/patients/"]').first().getAttribute("href")) ?? "").split("/")[2];
      await page.goto("/appointments");
      await pageShown(page);
      const href = (await page.locator('[data-day-grid] a[href*="consultantId="]').first().getAttribute("href")) ?? "";
      const consultantId = new URL(href || "/x", page.url()).searchParams.get("consultantId") ?? "";
      test.skip(!patientId || !consultantId, "no patient or consultant in the current demo data");
      const id = await bookLatestFreeSlot(page, isoDay(new Date()), consultantId, patientId, "Screen fixes check");
      test.skip(!id, "no free slot left today");
      await at(page, context, today, 1440);
      booking = await firstAwaiting();
    }
    expect(booking, "a booking still to arrive today").toBeTruthy();
    const path = `${booking!.patient}/book-opd?department=${encodeURIComponent(booking!.department)}`;
    const consultants = 'section:has(h2:text-is("Consultant")) table';

    const problems: string[] = [];
    for (const [w, open] of [[390, false], [768, false], [1024, true], [1024, false], [1440, false]] as [number, boolean][]) {
      await at(page, context, path, w, open);
      const where = `${w}px${open ? " (rail kept open)" : ""}`;
      const badge = page.locator(consultants).getByText(/^Appointment \d{1,2}:\d{2}/).first();
      await expect(badge, `${where}: the badge`).toBeVisible();
      // Under the consultant's name, not beside it: the badge starts on a line below the name's.
      const below = await badge.evaluate((b) => {
        const name = b.closest("label")?.querySelector("span.font-semibold");
        return name ? b.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 0.5 : false;
      });
      if (!below) problems.push(`${where}: the badge is not under the consultant's name`);
      const f = await fit(page, consultants);
      if (f.sideways > 1) problems.push(`${where}: the consultant table scrolls sideways by ${f.sideways}px`);
      if (f.needed > f.box + 0.5) problems.push(`${where}: the consultant table needs ${f.needed}px in a ${f.box}px box`);
      for (const o of f.outside) problems.push(`${where}: "${o}" leaves the box`);
      if (f.page > 1) problems.push(`${where}: the page scrolls sideways by ${f.page}px`);
    }
    expect(problems).toEqual([]);
  });
});

test.describe("3: Record Corrections reads a stored status in the app's words", () => {
  test("the list uses the history panel's mapping, with the stored value as the fallback (source)", () => {
    const audit = read("src/app/(app)/audit/page.tsx");
    const trail = read("src/components/audit-trail.tsx");
    // One mapping, the history panel's: exported there, imported here, no second copy of the status words.
    expect(trail).toMatch(/export function readableChange\(entity: string, c: Change\): Change/);
    expect(audit).toContain('import { readableChange } from "@/components/audit-trail";');
    expect(audit).not.toMatch(/APPOINTMENT_STATUS|ENCOUNTER_STATUS|SURGERY_STATUS|STATUS_WORDS/);
    expect(audit).toContain("changes.map((c) => readableChange(entity, c))");
    // The corrections pass their entity; the security events (not a record's status) do not.
    expect(audit).toContain("<ChangeList changes={r.changes as Change[]} entity={r.entity} />");
    expect(audit).toContain("<ChangeList changes={r.changes} />");
    // A value with no label is shown as stored.
    expect(trail).toContain("words && Object.hasOwn(words, v) ? words[v] : v");
  });

  test("on /audit no change reads a raw status field, and a bill's stored status matches its history panel", async ({ page }) => {
    await signInAs(page, "admin");
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/audit");
    await pageShown(page);
    const lines = await page.locator('table[aria-label="Record corrections"] tbody li').allInnerTexts();
    for (const l of lines) expect(l, "a field named in words").not.toMatch(/^status:/);

    // The long demo data's voided bill, stored as "status: billed to discharged".
    await page.goto("/audit?entity=bill");
    await pageShown(page);
    const row = page.locator('table[aria-label="Record corrections"] tbody tr', { hasText: /Status: Billed to Discharged/ }).first();
    test.skip((await row.count()) === 0, "no bill entry with a stored status in the current demo data");
    const line = (await row.locator("li", { hasText: /^Status:/ }).first().innerText()).replace(/\s+/g, " ").trim();
    expect(line).toBe("Status: Billed to Discharged");
    // The same words in the bill's own history panel.
    const billNo = (await row.innerText()).match(/RFH\/B\/\d{4}\/(\d+)/);
    expect(billNo, "the bill number in the summary").toBeTruthy();
    await page.goto(`/billing/${Number(billNo![1])}`);
    await pageShown(page);
    const panel = page.locator("#main-content ol dl > div", { has: page.locator("dt", { hasText: /^Status$/ }) }).first();
    await expect(panel).toContainText("Billed");
    await expect(panel).toContainText("Discharged");
  });
});
