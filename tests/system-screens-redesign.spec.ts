import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 7 (administration and system screens), track 4: the Audit Log, the
 * status screens (not found, no access, the two error screens) and the loading
 * screen, on the shared design system, with UI-25's rest (one StatusScreen,
 * one h1 each) and UI-43 (tests/type-scale-rules.spec.ts).
 *
 *  Status screens  Each draws the shared StatusScreen once, in its own tone:
 *         not found neutral, no access warn, the errors critical; the title
 *         is the screen's one h1 (the not-found title was an h3 before).
 *  Audit Log  The views are the shared TabNav (focus drawn inside the tab, as
 *         UI-09 asks of the record tabs), each select is labelled by a
 *         Label htmlFor, the patient is the shared PatientCell, and no page
 *         breadcrumb: the header's stays the one Breadcrumb navigation.
 *  Loading  The shared Skeleton and Card; no h1, so pageShown never passes on
 *         it.
 *
 * The rules over the source run without a browser; the rest are page views
 * (the administrator; the nurse for a refused screen). Nothing is saved; the
 * nurse's refused screen records its one security event (GAP-090), as any
 * refusal does.
 */

const REPO = path.resolve(__dirname, "..");
/** A source file, with Windows line ends folded so the rules read the same on every checkout. */
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");

const AUDIT = "src/app/(app)/audit/page.tsx";
const LOADING = "src/app/(app)/loading.tsx";

const STATUS_SCREENS = [
  { file: "src/app/(app)/not-found.tsx", tone: null, title: "This page could not be found" },
  { file: "src/components/no-access.tsx", tone: "warn", title: "No access to this screen" },
  { file: "src/app/(app)/error.tsx", tone: "critical", title: "Unable to load this page" },
  { file: "src/app/(print)/error.tsx", tone: "critical", title: "Unable to prepare this document" },
] as const;

/** This track's files: they speak the type tokens, never a one-off text-[Npx]. */
const TOKEN_ONLY = [AUDIT, LOADING, ...STATUS_SCREENS.map((s) => s.file)];

/* ── The source ──────────────────────────────────────────────────────────── */

test.describe("system screens: the source", () => {
  test("each status screen draws the shared StatusScreen once, in its tone, with its title", () => {
    for (const s of STATUS_SCREENS) {
      const src = read(s.file);
      expect(src.match(/<StatusScreen\b/g), `${s.file}: one StatusScreen`).toHaveLength(1);
      expect(src, `${s.file}: imports the shared screen`).toContain('from "@/components/status-screen"');
      expect(src, `${s.file}: its title`).toContain(`title="${s.title}"`);
      if (s.tone) expect(src, `${s.file}: the ${s.tone} tone`).toContain(`tone="${s.tone}"`);
      else expect(src, `${s.file}: the default (neutral) tone`).not.toMatch(/\btone=/);
      expect(src, `${s.file}: no heading of its own`).not.toMatch(/<h[1-6]\b/);
      expect(src, `${s.file}: no empty state for a title`).not.toContain("<EmptyState");
    }
  });

  test("the Audit Log's views are the shared TabNav, its fields labelled, its patient the shared cell", () => {
    const src = read(AUDIT);
    expect(src).toMatch(/<TabNav\s+label="Audit Log views"/);
    expect(src, "no hand-built views nav").not.toContain('aria-label="Audit Log views"');
    for (const [id, name] of [
      ["audit-user", "user"],
      ["audit-entity", "entity"],
      ["audit-type", "type"],
    ]) {
      expect(src, `${name}: labelled by Label htmlFor`).toContain(`<Label htmlFor="${id}">`);
      expect(src, `${name}: the select carries that id`).toContain(`<Select id="${id}" name="${name}"`);
    }
    expect(src, "no wrapping <label>").not.toMatch(/<label\b/);
    expect(src).toContain("<PatientCell");
    expect(src, "no page breadcrumb").not.toMatch(/\bbreadcrumb=/);
    // The hooks other specs read from this screen.
    expect(src).toContain('<span className="font-semibold text-ink tnum">{total}</span> {total === 1 ? "change" : "changes"}');
    for (const hook of ["data-security-event-total={total}", "data-security-event={r.action}", "data-actor", "data-target", 'aria-label="Pagination"']) {
      expect(src, hook).toContain(hook);
    }
  });

  test("the loading screen is the shared Skeleton on the shared Card, with no h1", () => {
    const src = read(LOADING);
    expect(src).toContain('import { Skeleton } from "@/components/ui/skeleton";');
    expect(src).toContain('import { Card } from "@/components/ui/card";');
    expect(src, "the local Bone is gone").not.toMatch(/\bBone\b/);
    expect(src, "no heading: pageShown waits for the page's own").not.toMatch(/<h[1-6]\b/);
    for (const kept of ['aria-busy="true"', 'aria-live="polite"', '<span className="sr-only">Loading</span>']) {
      expect(src, kept).toContain(kept);
    }
  });

  test("this track's files use the type tokens, never a one-off text-[Npx]", () => {
    for (const file of TOKEN_ONLY) {
      expect(read(file), file).not.toMatch(/(?<![\w-])text-\[(?:length:)?\d/);
    }
  });
});

/* ── In the browser ──────────────────────────────────────────────────────── */

test.describe("the Audit Log", () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  test("one h1, the views as underline tabs with the current one marked, no page breadcrumb", async ({ page }) => {
    await page.goto("/audit");
    await pageShown(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Audit Log");
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    const views = page.getByRole("navigation", { name: "Audit Log views" });
    await expect(views.getByRole("link")).toHaveCount(2);
    await expect(views.getByRole("link", { name: "Record Corrections" })).toHaveAttribute("aria-current", "page");
    await expect(views.getByRole("link", { name: "Security Events" })).not.toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("User", { exact: true })).toHaveAttribute("name", "user");
    await expect(page.getByLabel("Record type", { exact: true })).toHaveAttribute("name", "entity");

    await views.getByRole("link", { name: "Security Events" }).click();
    await page.waitForURL(/\/audit\?view=security$/);
    await pageShown(page);
    await expect(views.getByRole("link", { name: "Security Events" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Event type", { exact: true })).toHaveAttribute("name", "type");
    await expect(page.locator("[data-security-event-total]")).toBeVisible();
  });

  test("a view tab's focus ring is drawn inside the tab (as UI-09)", async ({ page }) => {
    await page.goto("/audit");
    await pageShown(page);
    const tabs = page.getByRole("navigation", { name: "Audit Log views" }).getByRole("link");
    await tabs.first().focus();
    await page.keyboard.press("Tab");
    await expect(tabs.nth(1)).toBeFocused();
    const ring = await tabs.nth(1).evaluate((el) => {
      const s = getComputedStyle(el);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), offset: parseFloat(s.outlineOffset) };
    });
    expect(ring.style).toBe("solid");
    expect(ring.width + ring.offset, "the ring sits within the tab's own box").toBeLessThanOrEqual(0);
  });

  test("a correction's patient is one identity cell: the name opens the record's History, the UHID under it", async ({ page }) => {
    await page.goto("/audit");
    await pageShown(page);
    const cell = page.locator("tbody [data-patient-cell]").first();
    test.skip((await cell.count()) === 0, "no correction names a patient in the current demo data");
    await expect(cell.getByRole("link")).toHaveAttribute("href", /^\/patients\/\d+\?tab=history$/);
  });
});

test.describe("the status screens", () => {
  test("not found: one h1, the neutral screen, the way back to the workspace", async ({ page }) => {
    await signInAs(page, "admin");
    // An id beyond the integer range: "not found" on every id route (GAP-154, access-refusals.spec.ts).
    await page.goto("/patients/99999999999");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page could not be found");
    await expect(page.locator('[data-status-screen="neutral"]')).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to my workspace" })).toHaveAttribute("href", "/");
    // pageShown never passes on it (it did not when the title was an h3 either).
    await expect(pageShown(page), "pageShown passed on the not-found screen").rejects.toThrow(/toHaveCount/);
  });

  test("an address no route matches: the same not-found screen, not the framework's bare 404", async ({ page }) => {
    await signInAs(page, "admin");
    for (const address of ["/no-such-page", "/lab/no-such-screen/42"]) {
      const response = await page.goto(address);
      expect(response?.status(), `${address} still answers 404`).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page could not be found");
      await expect(page.locator('[data-status-screen="neutral"]')).toBeVisible();
      await expect(page.getByRole("link", { name: "Back to my workspace" })).toHaveAttribute("href", "/");
      // The screen is the page's main content (the skip link's target), not the framework's bare 404.
      await expect(page.locator("#main-content [data-status-screen]")).toHaveCount(1);
      await expect(page.getByText("This page could not be found.", { exact: true })).toHaveCount(0);
      await expect(pageShown(page), "pageShown passed on the not-found screen").rejects.toThrow(/toHaveCount/);
    }
  });

  test("no access: one h1, the warn screen, the way to the role's own workspace", async ({ page }) => {
    await signInAs(page, "nurse");
    await page.goto("/audit");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No access to this screen");
    await expect(page.locator('[data-status-screen="warn"]')).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to my workspace" })).toBeVisible();
  });
});
