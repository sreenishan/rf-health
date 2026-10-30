import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * UI-38 (Wave 7 T2): Masters, the five sections Services & Tariffs, Wards,
 * Specialties, Users & Roles and Security.
 *
 *  - Each section's page heading (the h1) is the section's own name, as the
 *    settings rail and the tab strip name it, instead of "Masters &
 *    Administration" on every one of them. The header keeps its one breadcrumb
 *    navigation; the page adds none.
 *  - A row's Edit link jumps to the form (`#edit-form`): the form column
 *    carries that id, clear of the sticky app header (scroll-mt), so pressing
 *    Edit on a long list (Services has more than sixty rows) shows the form
 *    instead of reloading out of sight. The row being edited is marked
 *    (`data-editing` and `aria-current`, the accent ground). A specialty's
 *    note field Edit link lands on its own form the same way (`#field-form`).
 *  - All of it through the Masters section pieces (_lib/section.tsx) that the
 *    other six sections use (masters-redesign.spec.ts), so the eleven sections
 *    title, mark and jump the same way.
 *
 * The source checks need no server. The browser checks sign in as the
 * administrator and read pages only (no form is sent).
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const SECTION_LIB = "src/app/(app)/masters/_lib/section.tsx";

const SECTIONS = [
  { path: "/masters/services", file: "src/app/(app)/masters/services/page.tsx", title: "Services & Tariffs", edits: true },
  { path: "/masters/wards", file: "src/app/(app)/masters/wards/page.tsx", title: "Wards", edits: true },
  { path: "/masters/specialties", file: "src/app/(app)/masters/specialties/page.tsx", title: "Specialties", edits: true },
  { path: "/masters/users", file: "src/app/(app)/masters/users/page.tsx", title: "Users & Roles", edits: true },
  { path: "/masters/security", file: "src/app/(app)/masters/security/page.tsx", title: "Security", edits: false },
] as const;

test.describe("UI-38 in the source", () => {
  test("each section's h1 is its own name, with no page breadcrumb", () => {
    for (const s of SECTIONS) {
      const src = read(s.file);
      // The h1 is the section's label in the Masters sections nav (MastersHeader, as on the other six sections).
      expect(src, s.file).toMatch(new RegExp(`<MastersHeader\\s+section="${s.path}"`));
      expect(src, s.file).not.toContain("<PageHeader");
      expect(src, s.file).not.toContain("Masters & Administration");
      expect(src, s.file).not.toContain("breadcrumb=");
      // The tab strip below 1024px is still drawn, marking this section.
      expect(src, s.file).toContain(`<MastersNav active="${s.path}" />`);
    }
    const nav = read("src/app/(app)/masters/_lib/nav.tsx");
    for (const s of SECTIONS) expect(nav, `${s.path} is "${s.title}" in the nav`).toContain(`{ href: "${s.path}", label: "${s.title}"`);
  });

  test("every row's Edit link jumps to #edit-form, and the form column carries that id", () => {
    const lib = read(SECTION_LIB);
    // One anchor, one offset and one mark for every section.
    expect(lib).toContain("return `${section}?edit=${id}#${EDIT_FORM_ID}`;");
    expect(lib).toMatch(/id=\{formId\}\s+className=\{cn\(\s*"[^"]*\bscroll-mt-\[84px\]/);
    expect(lib).toContain('"aria-current": "true",');
    expect(lib).toContain('"data-editing": true,');
    for (const s of SECTIONS.filter((x) => x.edits)) {
      const src = read(s.file);
      expect(src, s.file).toMatch(new RegExp(`<EditLink\\s+section="${s.path.replace(/\//g, "\\/")}"\\s+id=\\{r\\.id\\}\\s+name=\\{r\\.name\\}`));
      expect(src, `${s.file}: no hand-built Edit link`).not.toContain("?edit=${r.id}");
      expect(src, `${s.file}: the form sits in MasterColumns (the anchor)`).toContain("<MasterColumns");
      expect(src, `${s.file}: no second #edit-form`).not.toContain('id="edit-form"');
      // The second argument, where there is one, is the row's own classes (a list that stacks its records).
      expect(src, `${s.file}: the edited row is marked`).toMatch(/\{\.\.\.editingRow\(r\.id === editing\?\.id(, [\w.]+)?\)\}/);
    }
    const specialties = read("src/app/(app)/masters/specialties/page.tsx");
    expect(specialties).toContain("&field=${encodeURIComponent(f.key)}#field-form`}");
    expect(specialties.match(/formId="field-form"/g)).toHaveLength(1);
    expect(specialties).toMatch(/\{\.\.\.editingRow\(f\.key === editingField\?\.key(, [\w.]+)?\)\}/);
  });
});

test.describe("UI-38 on screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("each section opens on its own title; the header keeps the one breadcrumb", async ({ page }) => {
    await signInAs(page, "admin");
    for (const s of SECTIONS) {
      await page.goto(s.path);
      await pageShown(page);
      await expect(page.getByRole("heading", { level: 1 }), s.path).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1, name: s.title, exact: true }), s.path).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Masters & Administration" }), s.path).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: /breadcrumb/i }), s.path).toHaveCount(1);
    }
  });

  test("Edit on a long list jumps to the form and marks the row being edited", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/masters/services");
    await pageShown(page);
    await expect(page.locator("tr[data-editing]")).toHaveCount(0);

    // The last service on the list: below 1536px its form sits under the whole list.
    const edit = page.locator('a[aria-label^="Edit "][href^="/masters/services?edit="]').last();
    const name = ((await edit.getAttribute("aria-label")) ?? "").replace(/^Edit /, "");
    expect(name, "a service on the list").not.toBe("");
    expect(await edit.getAttribute("href")).toMatch(/^\/masters\/services\?edit=\d+#edit-form$/);
    await edit.click();
    await page.waitForURL(/\/masters\/services\?edit=\d+#edit-form$/);

    const form = page.locator("#edit-form");
    await expect(form.getByRole("heading", { name: `Edit ${name}`, exact: true })).toBeVisible();
    await expect(form.getByRole("heading", { name: `Edit ${name}`, exact: true })).toBeInViewport();
    await expect(form.getByRole("button", { name: "Save Changes" })).toBeInViewport();
    // Clear of the sticky app header (61px): the form's top is not hidden under it.
    const top = (await form.boundingBox())!.y;
    expect(top, "the form starts below the app header").toBeGreaterThanOrEqual(61);

    const editing = page.locator("tr[data-editing]");
    await expect(editing).toHaveCount(1);
    await expect(editing.getByRole("link", { name: `Edit ${name}`, exact: true })).toHaveCount(1);
  });

  test("the other sections' Edit links jump to their forms too", async ({ page }) => {
    await signInAs(page, "admin");
    for (const s of SECTIONS.filter((x) => x.edits && x.path !== "/masters/services")) {
      await page.goto(s.path);
      await pageShown(page);
      const edit = page.locator(`a[aria-label^="Edit "][href^="${s.path}?edit="]`).first();
      const name = ((await edit.getAttribute("aria-label")) ?? "").replace(/^Edit /, "");
      await edit.click();
      await page.waitForURL(new RegExp(`${s.path.replace(/\//g, "\\/")}\\?edit=\\d+#edit-form$`));
      await expect(page.locator("#edit-form").getByRole("heading", { name: `Edit ${name}`, exact: true })).toBeInViewport();
      await expect(page.locator("tr[data-editing]"), s.path).toHaveCount(1);
    }
  });
});
