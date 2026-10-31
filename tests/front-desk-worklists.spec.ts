import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess, landingFor, type Role } from "../src/lib/access";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 2 (front desk), track 4: the OPD Queue (/opd), the follow-up list and
 * record (/follow-ups, /follow-ups/[id]) and My Account (/account) on the
 * shared design system, plus the owner-approved items that live on them.
 *
 *  UI-28  The OPD Queue says how many of today's appointments are still to
 *         arrive ("Expected by appointment today: N still to arrive") and
 *         links to that list; with nobody arrived yet, the empty state reads
 *         "No one has arrived for OPD yet today" and offers checking them in
 *         first. The count is the Appointments list's "To arrive" count.
 *  D-54   (UI-46, approved A) OPD Queue, the front desk's landing, heads its
 *         menu. Order only: the same items, labels and icons, and every
 *         role's access exactly as before.
 *  D-50   (UI-49, approved A) Buttons in Title Case on these screens ("Clear
 *         Filters", "Show All Follow-ups", "Open OPD Queue" (D-42: the
 *         doctor's queue is "OPD Queue"; it was "Open My Queue"), "Open
 *         Appointments", "Find Existing Patient"), and one Clear Filters at a
 *         time on the follow-up list: the empty state's when nothing matches
 *         (UI-49: "Clear filters" twice), the filter row's while rows show.
 *  The redesign  What the new look must keep: the OPD Queue's figures are the
 *         shared StatCells (no local Figure) and each visit is one row with
 *         one PatientCell, the name its first link to the record; the
 *         follow-up tabs are the shared FilterChips under the same name; the
 *         follow-up record draws no page breadcrumb (the header's is the one
 *         trail) and its Status caption still sits with its badges; My
 *         Account keeps its notice hook and its form.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (nothing is booked, closed or changed).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const OPD = "src/app/(app)/opd/page.tsx";
const FOLLOW_UPS = "src/app/(app)/follow-ups/page.tsx";
const EXPECTED = "src/app/(app)/opd/_lib/expected.ts";
const LIST_VIEW = "src/app/(app)/appointments/_lib/list-view.tsx";
const TO_ARRIVE = "/appointments?view=list&status=awaiting";

/* ── D-54 (UI-46): OPD Queue first in the front desk's menu ──────────────── */

test.describe("D-54: OPD Queue heads the front desk's menu", () => {
  /** The front desk's menu before D-54, in its old order (src/lib/access.ts at 63fac28). */
  const BEFORE = [
    "/patients",
    "/patients/new",
    "/appointments",
    "/follow-ups",
    "/emergency",
    "/opd",
    "/admissions",
    "/surgeries",
    "/beds",
  ];

  /**
   * Added after D-54, at the end of the menu: the consents dashboard (consents plan, Phase 8, B6; owner
   * approval of 31 Oct 2026). D-54's rule still holds for every entry it covered.
   */
  const ADDED = ["/consents"];

  test("the rule: the landing is first, the rest keep their order, nothing else changes", () => {
    const menu = NAV_BY_ROLE.front_desk;
    expect(menu[0]).toEqual({ href: "/opd", label: "OPD Queue", icon: "ClipboardList" });
    expect(menu[0].href, "the first item is where the desk lands").toBe(landingFor("front_desk"));
    expect(menu.map((i) => i.href)).toEqual(["/opd", ...BEFORE.filter((h) => h !== "/opd"), ...ADDED]);
    // Order only: the same set of entries, so the same screens open.
    expect([...menu.map((i) => i.href)].sort()).toEqual([...BEFORE, ...ADDED].sort());
    for (const path of [...BEFORE, ...ADDED, "/patients/1", "/opd/x", "/billing", "/doctor", "/nurse", "/masters"]) {
      expect(canAccess("front_desk", path), path).toBe(
        path === "/patients/1" || [...BEFORE, ...ADDED].some((h) => path === h || path.startsWith(h + "/"))
      );
    }
    // No other role's menu moved: the OPD Queue entry of the administrator stays where it was.
    expect(NAV_BY_ROLE.admin.findIndex((i) => i.href === "/opd")).toBe(5);
    for (const role of Object.keys(NAV_BY_ROLE) as Role[]) {
      if (role !== "front_desk") expect(NAV_BY_ROLE[role][0].href, role).not.toBe("/opd");
    }
  });

  test("in the browser: the rail's first link is OPD Queue, current on landing", async ({ page }) => {
    await signInAs(page, "front_desk");
    await pageShown(page);
    const first = page.locator("aside#app-sidebar nav a[href]").first();
    await expect(first).toHaveAttribute("href", "/opd");
    await expect(first).toHaveAttribute("aria-current", "page");
    await expect(first).toContainText("OPD Queue");
  });
});

/* ── D-50 (UI-49): Title Case buttons, one Clear Filters ─────────────────── */

test.describe("D-50: the wording fixes on the follow-up list and the OPD Queue", () => {
  test("the source: Title Case button labels; the old casings are gone", () => {
    const list = read(FOLLOW_UPS);
    for (const label of ["Clear Filters", "Show All Follow-ups", "Open OPD Queue", "Open Appointments"]) {
      expect(list, label).toContain(label);
    }
    expect(list).not.toMatch(/Clear filters|Show all follow-ups|Open my queue|Open My Queue|Open appointments/);
    // The filter row's link only while there are rows: the empty state carries it otherwise.
    // It is the toolbar's shared Clear Filters, as on /patients.
    expect(list).toContain("{filtered && rows.length > 0 && <ClearFiltersLink ");
    expect(read("src/app/(app)/patients/page.tsx")).toContain('{rows.length > 0 && <ClearFiltersLink href="/patients" />}');
    const opd = read(OPD);
    expect(opd).toContain("Find Existing Patient");
    expect(opd).not.toContain("Find existing patient");
  });

  test("/follow-ups: one Clear Filters, in Title Case; in the empty state when nothing matches", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto(`/follow-ups?view=all&q=${encodeURIComponent("Zzqx Nobody")}`);
    await pageShown(page);
    await expect(page.getByRole("heading", { name: "Nothing in All" })).toBeVisible();
    const clear = page.getByRole("link", { name: "Clear Filters", exact: true });
    await expect(clear, "the empty state's, not the filter row's too").toHaveCount(1);
    await expect(clear).toHaveAttribute("href", "/follow-ups?view=all");
    await expect(page.getByText("Clear filters", { exact: true })).toHaveCount(0);

    // A filter that keeps every row (due from long ago): the filter row carries it.
    await page.goto("/follow-ups?view=all&from=2000-01-01");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no follow-up in the current demo data");
    await expect(clear).toHaveCount(1);
    await expect(clear).toHaveAttribute("href", "/follow-ups?view=all");
  });
});

/* ── UI-28: expected by appointment today ────────────────────────────────── */

test.describe("UI-28: today's appointments still to arrive, on the OPD Queue", () => {
  test("the source: counted as the list's To arrive chip counts, linked to that list, and the empty state's wording", () => {
    const expected = read(EXPECTED);
    expect(expected).toContain(`export const TO_ARRIVE_HREF = "${TO_ARRIVE}";`);
    // The same statuses and the same day as the list's chip (local midnight to the next).
    expect(expected).toContain("inArray(appointment.status, [...AWAITING])");
    expect(expected).toMatch(/gte\(appointment\.slotAt, from\), lt\(appointment\.slotAt, addDays\(from, 1\)\)/);
    expect(read(LIST_VIEW)).toContain('awaiting: { label: "To arrive", statuses: AWAITING }');

    const opd = read(OPD);
    expect(opd).toContain("Expected by appointment today:");
    expect(opd).toContain("still to arrive");
    expect(opd).toContain('title="No one has arrived for OPD yet today"');
    expect(opd).toMatch(/Check In Appointments \(\{expected\.toLocaleString\("en-IN"\)\}\)/);
    // Only for a role that opens the appointment list.
    expect(opd).toContain('canAccess(user.role, "/appointments")');
  });

  test("in the browser: the line's count is the list's To arrive count, and it opens that list", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/appointments?view=list");
    await pageShown(page);
    const chip = page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^To arrive/ });
    const toArrive = Number((await chip.innerText()).replace(/\D/g, ""));

    await page.goto("/opd");
    await pageShown(page);
    const line = page.locator("[data-expected-today]");
    if (toArrive === 0) {
      await expect(line, "nothing still to arrive: no line").toHaveCount(0);
      return;
    }
    await expect(line).toHaveAttribute("data-expected-today", String(toArrive));
    await expect(line).toHaveText(`Expected by appointment today: ${toArrive.toLocaleString("en-IN")} still to arrive`);
    const region = page.getByRole("region", { name: "Expected by appointment today" });
    const open = region.getByRole("link", { name: "Check in appointments" });
    await expect(open).toHaveAttribute("href", TO_ARRIVE);
    await open.click();
    await page.waitForURL((url) => url.pathname === "/appointments" && url.searchParams.get("status") === "awaiting");
    await expect(page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^To arrive/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});

/* ── The redesign: shared blocks, hooks kept, no page breadcrumb ─────────── */

test.describe("the redesign keeps every hook and uses the shared set", () => {
  test("the source: the shared pieces in place of the local copies (WAVE-PLAN section 12)", () => {
    const opd = read(OPD);
    expect(opd, "no local Figure on the OPD Queue").not.toMatch(/function Figure\b/);
    expect(opd).not.toMatch(/const Divider\b/);
    expect(opd).toContain('import { FigureValue, StatCell } from "@/components/ui/stat";');
    expect(opd).toContain("<PatientCell");
    // The row is still one stretched link to the record, with the quick view and Close visit above it
    // (a relative row; on phones it also takes the stacked row's classes, D22).
    expect(opd).toMatch(/<TR key=\{r\.id\} clickable className=\{cn\("relative", STACK_ROW\)\} role="row">/);
    expect(opd).toContain("stretch");
    expect(opd).toContain("<CloseVisitControl");

    const list = read(FOLLOW_UPS);
    expect(list).toContain('import { FilterChips } from "@/components/ui/filter-chips";');
    expect(list).toMatch(/<FilterChips\s+label="Follow-up tabs"/);
    expect(list, "the hand-rolled chip row is gone").not.toContain('<nav aria-label="Follow-up tabs"');
    expect(list).toContain("data-follow-up-phone");

    const record = read("src/app/(app)/follow-ups/[id]/page.tsx");
    expect(record, "no page breadcrumb on the follow-up record").not.toMatch(/breadcrumb=\{/);
    expect(record).toContain('<StatCell label="Status"');

    const account = read("src/app/(app)/account/page.tsx");
    expect(account).toContain('role="alert"');
    expect(account).toContain("data-password-change-required");
    for (const name of ['name="current"', 'name="next"', 'name="confirm"']) expect(account).toContain(name);
  });

  test("/opd: figures on the shared card, one identity cell per visit, the name its first link", async ({ page }) => {
    await signInAs(page, "front_desk");
    await pageShown(page);
    await expect(page.getByRole("heading", { level: 1, name: "OPD Queue" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i }), "the header's breadcrumb only").toHaveCount(1);

    const rows = page.locator("#main-content tbody tr");
    const n = await rows.count();
    test.skip(n === 0, "no OPD visit today in the current demo data");

    // Booked Today counts the rows: its caption and its figure sit in one cell.
    const booked = page.locator(".microlabel", { hasText: /^Booked Today$/ }).locator("..");
    await expect(booked).toContainText(String(n));
    await expect(page.locator("#main-content thead th")).toHaveText(["Token", "Patient", "Consultant", "Booked", "Status"]);

    for (const row of await rows.all()) {
      const cell = row.locator("[data-patient-cell]");
      await expect(cell).toHaveCount(1);
      await expect(cell).toContainText(/RFH\/\d{4}\/\d+/);
      await expect(row.getByRole("link").first()).toHaveAttribute("href", /^\/patients\/\d+$/);
    }
  });

  test("/follow-ups: the tabs are the shared chips, with their counts and the current tab marked", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/follow-ups?view=all");
    await pageShown(page);
    const tabs = page.getByRole("navigation", { name: "Follow-up tabs" });
    const links = tabs.getByRole("link");
    await expect(links).toHaveCount(5);
    for (const [i, label] of ["Overdue", "Due this week", "Upcoming", "Booked", "All"].entries()) {
      await expect(links.nth(i)).toHaveText(new RegExp(`^${label}\\s*[\\d,]+$`));
    }
    await expect(tabs.getByRole("link", { name: /^All/ })).toHaveAttribute("aria-current", "page");
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
  });

  test("/follow-ups/[id]: no page breadcrumb; the Status caption sits with its badges", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/follow-ups?view=all");
    await pageShown(page);
    const first = page.locator('#main-content tbody tr a[href^="/follow-ups/"]').first();
    test.skip((await first.count()) === 0, "no follow-up in the current demo data");
    const href = (await first.getAttribute("href"))!.replace(/#.*$/, "");
    await page.goto(href);
    await pageShown(page);
    await expect(page.getByRole("heading", { level: 1, name: "Follow-up" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i }), "the header's breadcrumb only").toHaveCount(1);
    await expect(page.locator("#main-content").getByRole("link", { name: "Follow-ups", exact: true })).toHaveCount(0);
    // The way back the breadcrumb gave is the page header's Back to Follow-ups, as on the booking screens.
    await expect(page.locator("#main-content").getByRole("link", { name: "Back to Follow-ups", exact: true })).toHaveAttribute(
      "href",
      "/follow-ups"
    );
    const status = page.getByText("Status", { exact: true }).first().locator("..");
    await expect(status.locator("span.rounded-chip").first()).toBeVisible();
    for (const title of ["Instructions", "History", "Outcome"]) {
      await expect(page.getByRole("heading", { level: 2, name: title, exact: true })).toBeVisible();
    }
  });
});
