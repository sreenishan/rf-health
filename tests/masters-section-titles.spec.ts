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
 *    (`data-editing`, the accent ground). A specialty's note field Edit link
 *    lands on its own form the same way (`#field-form`).
 *
 * The source checks need no server. The browser checks sign in as the
 * administrator and read pages only (no form is sent).
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");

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
      expect(src, s.file).toContain(`<PageHeader title="${s.title}"`);
      expect(src, s.file).not.toContain('title="Masters & Administration"');
      expect(src, s.file).not.toContain("breadcrumb=");
      // The tab strip below 1024px is still drawn, marking this section.
      expect(src, s.file).toContain(`<MastersNav active="${s.path}" />`);
    }
  });

  test("every row's Edit link jumps to #edit-form, and the form column carries that id", () => {
    for (const s of SECTIONS.filter((x) => x.edits)) {
      const src = read(s.file);
      expect(src, s.file).toContain(`href={\`${s.path}?edit=\${r.id}#edit-form\`}`);
      expect(src, `${s.file}: no Edit link without the anchor`).not.toContain("?edit=${r.id}`");
      expect(src.match(/id="edit-form"/g), `${s.file}: one #edit-form`).toHaveLength(1);
      expect(src, `${s.file}: the form lands clear of the 61px app header`).toMatch(/id="edit-form" className="[^"]*scroll-mt-\[80px\]/);
      expect(src, `${s.file}: the edited row is marked`).toContain("data-editing={");
    }
    const specialties = read("src/app/(app)/masters/specialties/page.tsx");
    expect(specialties).toContain("&field=${encodeURIComponent(f.key)}#field-form`}");
    expect(specialties.match(/id="field-form"/g)).toHaveLength(1);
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
