import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel, rx } from "./support/ui";

/**
 * Wave 7 (administration), track 1: the Masters layout and its section navs,
 * and five sections with the Hospital Profile (/masters, Beds, Consultants,
 * Drug Formulary, Payers, ICD-10 Codes), on the shared design system, plus the
 * owner-approved UI-38 on those screens.
 *
 *  UI-38  Each section's one h1 is its own name, the label it has in the
 *         Masters sections nav, instead of "Masters & Administration" on every
 *         section. A row's Edit link opens the record in the form and jumps to
 *         it (#edit-form), so the form is in view however long the list above
 *         it is (below 1536px the form sits under the list).
 *
 *  Presentation  The sections strip below 1024px is the shared underline tabs,
 *         opened on the current section; this track's files speak the type
 *         scale and spacing tokens; one line under each title; the form
 *         beside the list from 2xl and pinned there, under it below; Beds take
 *         the Bed Board's tones.
 *
 * The rules over the source run without a browser; the rest are page views as
 * the administrator. Read-only: an Edit link only opens a form, and nothing is
 * saved.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const SECTION_LIB = "src/app/(app)/masters/_lib/section.tsx";
const NAV = "src/app/(app)/masters/_lib/nav.tsx";

/** This track's screens: address, the h1 (the nav label), and the page file. */
const SECTIONS = [
  { path: "/masters", title: "Hospital Profile", file: "src/app/(app)/masters/page.tsx" },
  { path: "/masters/beds", title: "Beds", file: "src/app/(app)/masters/beds/page.tsx" },
  { path: "/masters/consultants", title: "Consultants", file: "src/app/(app)/masters/consultants/page.tsx" },
  { path: "/masters/drugs", title: "Drug Formulary", file: "src/app/(app)/masters/drugs/page.tsx" },
  { path: "/masters/payers", title: "Payers", file: "src/app/(app)/masters/payers/page.tsx" },
  { path: "/masters/icd", title: "ICD-10 Codes", file: "src/app/(app)/masters/icd/page.tsx" },
] as const;

/** The sections with a list of records and an add/edit form. */
const LISTS = SECTIONS.filter((s) => s.path !== "/masters");

/** Where the #edit-form anchor sits in the window: near the top (clear of the header), or the page could scroll no further. */
async function anchorPlace(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.getElementById("edit-form");
    if (!el) return "no #edit-form";
    const top = el.getBoundingClientRect().top;
    const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (top >= 61 && top <= 120) return "at the top";
    if (end && top >= 61 && top < window.innerHeight) return "at the page end";
    return `top at ${Math.round(top)}px, scrolled ${Math.round(window.scrollY)}px`;
  });
}

/* ── UI-38: rules over the source ────────────────────────────────────────── */

test.describe("UI-38: the source", () => {
  test("every section of this track titles itself through MastersHeader, never 'Masters & Administration'", () => {
    for (const s of SECTIONS) {
      const src = read(s.file);
      expect(src, `${s.file}: its own section header`).toMatch(new RegExp(`<MastersHeader\\s+section="${rx(s.path)}"`));
      expect(src, `${s.file}: no shared area title`).not.toContain("Masters & Administration");
      expect(src, `${s.file}: no second page header`).not.toContain("<PageHeader");
    }
  });

  test("the section's title is its label in the Masters sections nav", () => {
    const nav = read(NAV);
    for (const s of SECTIONS) {
      expect(nav, `${s.path} is labelled "${s.title}" in the nav`).toMatch(
        new RegExp(`\\{ href: "${rx(s.path)}", label: "${rx(s.title)}"`)
      );
    }
    const lib = read(SECTION_LIB);
    expect(lib).toContain("TABS.find((t) => t.href === section)?.label");
    expect(lib).toMatch(/<PageHeader title=\{sectionTitle\(section\)\}/);
  });

  test("Edit links carry #edit-form and the form's column is the anchor, clear of the header", () => {
    const lib = read(SECTION_LIB);
    expect(lib).toContain('export const EDIT_FORM_ID = "edit-form";');
    expect(lib).toContain("return `${section}?edit=${id}#${EDIT_FORM_ID}`;");
    expect(lib).toContain("href={editHref(section, id)}");
    expect(lib).toContain("formId = EDIT_FORM_ID,");
    expect(lib).toMatch(/id=\{formId\}\s+className=\{cn\(\s*"[^"]*\bscroll-mt-\[84px\]/);
    for (const s of LISTS) {
      const src = read(s.file);
      expect(src, `${s.file}: rows open the form through EditLink`).toContain(`<EditLink section="${s.path}"`);
      expect(src, `${s.file}: no hand-built ?edit= link`).not.toMatch(/href=\{`\/masters\/[a-z]+\?edit=/);
      expect(src, `${s.file}: the form sits in MasterColumns (the anchor)`).toContain("<MasterColumns");
    }
  });
});

/* ── UI-38: in the browser ───────────────────────────────────────────────── */

test.describe("UI-38: each section says its own name", () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  for (const s of SECTIONS) {
    test(`${s.path}: one h1, "${s.title}", and the nav marks the same section`, async ({ page }) => {
      await page.goto(s.path);
      await pageShown(page);
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toHaveCount(1);
      await expect(h1).toHaveText(s.title);
      await expect(page.getByRole("heading", { level: 1, name: "Masters & Administration" })).toHaveCount(0);
      // The header's breadcrumb stays the one Breadcrumb navigation.
      await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
      const sections = page.getByRole("navigation", { name: "Masters sections" });
      await expect(sections).toHaveCount(1);
      await expect(sections.getByRole("link", { name: s.title, exact: true })).toHaveAttribute("aria-current", "page");
    });
  }
});

test.describe("UI-38: Edit jumps to the form", () => {
  // Below 1536px the form sits under the list: the jump is what brings it into view.
  test.use({ viewport: { width: 1280, height: 720 } });

  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  for (const s of LISTS) {
    test(`${s.path}: every Edit link ends in #edit-form; pressing one shows the record in the form, in view`, async ({
      page,
    }) => {
      await page.goto(s.path);
      await pageShown(page);
      const edits = page.locator('#main-content a[aria-label^="Edit "]');
      const n = await edits.count();
      test.skip(n === 0, `no record in ${s.path} in the current demo data`);

      const hrefs = await edits.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      for (const href of hrefs) expect(href).toMatch(new RegExp(`^${rx(s.path)}\\?edit=\\d+#edit-form$`));

      // The last row: the furthest from the form's place under the list.
      const link = edits.nth(n - 1);
      const name = ((await link.getAttribute("aria-label")) ?? "").replace(/^Edit /, "");
      await link.click();
      await page.waitForURL(new RegExp(`${rx(s.path)}\\?edit=\\d+#edit-form$`));

      const form = panel(page, `Edit ${name}`);
      await expect(form.getByRole("heading", { name: `Edit ${name}`, exact: true })).toBeVisible();
      await expect.poll(() => anchorPlace(page)).toMatch(/^at the (top|page end)$/);
      await expect(form.getByRole("heading", { name: `Edit ${name}`, exact: true })).toBeInViewport();

      // The row being edited says so.
      const current = page.locator('tbody tr[aria-current="true"]');
      await expect(current).toHaveCount(1);
      await expect(current.getByRole("link", { name: `Edit ${name}`, exact: true })).toHaveCount(1);
    });
  }
});

/* ── Presentation: rules over the source ─────────────────────────────────── */

/** Every file this track owns. */
const OWN_FILES = [
  "src/app/(app)/masters/layout.tsx",
  NAV,
  "src/app/(app)/masters/_lib/side-nav.tsx",
  SECTION_LIB,
  ...SECTIONS.map((s) => s.file),
];

test.describe("Presentation: the source", () => {
  test("this track's files use the type scale and the px spacing: no px font sizes, numeric steps, one-off radii or raw white", () => {
    for (const f of OWN_FILES) {
      const src = read(f);
      expect(src, `${f}: a type-scale token, not text-[Npx]`).not.toMatch(/\btext-\[\d/);
      expect(src, `${f}: px spacing, not a numeric step (3.25px each here)`).not.toMatch(/\b(?:gap|m[tbxy]?|p[tbxy]?)-[1-9]/);
      expect(src, `${f}: the three radii`).not.toMatch(/\brounded-\[/);
      expect(src, `${f}: the surface token`).not.toMatch(/\bbg-white\b/);
    }
  });

  test("below 1024px the sections are the shared underline tabs, opened on the current section", () => {
    const nav = read(NAV);
    expect(nav).toContain('import { TabNav } from "@/components/ui/tab-nav";');
    expect(nav).toMatch(/<TabNav\s+label="Masters sections"/);
    // Hidden where the settings rail sits beside the list: from 1024px, in a column of 878px or more
    // (906px from 1280px, where the rail is 220px on a 32px gap).
    expect(nav).toContain('className="lg:max-xl:@min-[878px]/masters:hidden xl:@min-[906px]/masters:hidden"');
    // The rail and its grid switch at the same column width, so the tabs and the rail never show together or both hide.
    const layout = read("src/app/(app)/masters/layout.tsx");
    expect(layout).toContain("lg:max-xl:@min-[878px]/masters:grid xl:@min-[906px]/masters:grid");
    expect(layout).toContain('<aside className="hidden lg:max-xl:@min-[878px]/masters:block xl:@min-[906px]/masters:block">');
    // They wrap (every section in view, no sideways strip) and, on a phone, sit in one tray as segments.
    expect(nav).toMatch(/<TabNav[^>]*\swrap\s[^>]*\strayOnPhone\s/);
    // The shared helper of the record's tabs (UI-09), not a local copy.
    expect(nav).toContain('import { CurrentTabInView } from "@/components/current-tab-in-view";');
    expect(nav).toContain("<CurrentTabInView current={active} />");
    expect(fs.existsSync(path.join(REPO, "src/app/(app)/masters/_lib/current-tab.tsx")), "no local copy").toBe(false);
    const strip = read("src/components/current-tab-in-view.tsx");
    // Only the strip scrolls: never scrollIntoView, which would move the page off the #edit-form jump.
    expect(strip).toContain("strip.scrollLeft");
    expect(strip).not.toContain("scrollIntoView");
  });

  test("Beds take the Bed Board's tones for the same states, with the same words", () => {
    const src = read("src/app/(app)/masters/beds/page.tsx");
    for (const [state, tone] of [
      ["vacant", "ok"],
      ["occupied", "info"],
      ["reserved", "done"],
      ["cleaning", "clean"],
      ["maintenance", "neutral"],
    ]) {
      expect(src).toMatch(new RegExp(`\\n  ${state}: "${tone}",`));
    }
    for (const word of ["Vacant", "Occupied", "Reserved", "Cleaning", "Maintenance"]) expect(src).toContain(`"${word}"`);
  });
});

/* ── Presentation: in the browser ────────────────────────────────────────── */

/*
 * One header pattern on all eleven sections (Wave 7 integration): under the h1
 * a line saying what the section holds, and the list's count in its Panel
 * title ("Beds (N)"), as Services, Wards, Specialties and Users have it.
 */
test.describe("Presentation: the line under each title, the count in the list's title", () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  const LINES: { path: string; line: RegExp; list?: RegExp }[] = [
    { path: "/masters", line: /^The letterhead every printed document carries$/ },
    { path: "/masters/beds", line: /^Every bed, its ward and its state$/, list: /^Beds \(\d+\)$/ },
    {
      path: "/masters/consultants",
      line: /^Every consultant, their department, qualification and registration number$/,
      list: /^Consultants \(\d+\)$/,
    },
    {
      path: "/masters/drugs",
      line: /^Every drug, its form, strength, rate and reorder level$/,
      list: /^Drug Formulary \(\d+\)$/,
    },
    {
      path: "/masters/payers",
      line: /^Every payer, its type, the patient's co-pay and the room rate it covers$/,
      list: /^Payers \(\d+\)$/,
    },
    { path: "/masters/icd", line: /^(First 80 codes, in code order|[\d,]+ codes?, in code order)$/ },
  ];

  for (const f of LINES) {
    test(`${f.path}: one line under the h1`, async ({ page }) => {
      await page.goto(f.path);
      await pageShown(page);
      await expect(page.locator("h1 + div").first()).toHaveText(f.line);
      if (f.list) await expect(page.getByRole("heading", { level: 2, name: f.list })).toHaveCount(1);
    });
  }
});

test.describe("Presentation: the form beside the list from 2xl, under it below", () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  test("at 1600px the form sits beside the list, pinned; at 1280px it sits under the list", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto("/masters/drugs");
    await pageShown(page);
    const place = () =>
      page.evaluate(() => {
        const form = document.getElementById("edit-form");
        const list = form?.previousElementSibling;
        if (!form || !list) return null;
        const f = form.getBoundingClientRect();
        const l = list.getBoundingClientRect();
        return { beside: f.left >= l.right - 1, under: f.top >= l.bottom - 1, position: getComputedStyle(form).position };
      });
    await expect.poll(place).toEqual({ beside: true, under: false, position: "sticky" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(place).toEqual({ beside: false, under: true, position: "static" });
  });
});

test.describe("Presentation: phones", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await signInAs(page, "admin");
  });

  for (const s of SECTIONS.filter((x) => x.path === "/masters/payers" || x.path === "/masters/icd")) {
    test(`${s.path}: the sections strip opens on "${s.title}", and only the strip scrolled`, async ({ page }) => {
      await page.goto(s.path);
      await pageShown(page);
      const strip = page.getByRole("navigation", { name: "Masters sections" });
      await expect(strip).toHaveCount(1);
      const current = strip.getByRole("link", { name: s.title, exact: true });
      await expect(current).toHaveAttribute("aria-current", "page");
      await expect(current).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
      // Every section in view, none behind a sideways scroll (D22): the tray wraps, it never scrolls.
      const links = strip.getByRole("link");
      // Every entry of TABS in masters/_lib/nav.tsx (13 since Departments and Leave Types, feedback Step 5a and 5d; 14 with AI Assistants).
      const sections = (read("src/app/(app)/masters/_lib/nav.tsx").match(/\{ href: "\/masters[^"]*", label: "/g) ?? []).length;
      expect(sections).toBe(14);
      await expect(links).toHaveCount(sections);
      for (let i = 0; i < sections; i++) await expect(links.nth(i)).toBeInViewport({ ratio: 1 });
      expect(await strip.evaluate((n) => n.scrollWidth <= n.clientWidth + 1), "the strip does not scroll sideways").toBe(true);
    });
  }
});
