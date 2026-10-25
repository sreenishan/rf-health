import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * Masters, Wave 7 T2: Services & Tariffs, Wards, Specialties, Users & Roles and
 * Security on the shared set (presentation only). It locks:
 *
 *  - the look on the tokens: no new px font sizes, no numeric spacing steps,
 *    no one-off radii or raw white, no em dash, empty states with their icon;
 *  - every hook the other specs use: the Panel titles they find, the columns
 *    in their order, the "Edit <name>" links, the users' data-* attributes,
 *    the security lists (data-password-status, data-must-change-count, one
 *    <li> per rule in force) and the "Currently:" line;
 *  - the security choice cards: the mode in force is the ticked card, on the
 *    accent ground, and the "Currently:" line names it.
 *
 * The source checks need no server. The browser checks sign in as the
 * administrator and read pages only (no form is sent).
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const DIR = "src/app/(app)/masters";
const FILES = {
  services: `${DIR}/services/page.tsx`,
  wards: `${DIR}/wards/page.tsx`,
  specialties: `${DIR}/specialties/page.tsx`,
  users: `${DIR}/users/page.tsx`,
  security: `${DIR}/security/page.tsx`,
  modeButton: `${DIR}/security/sign-in-mode-submit.tsx`,
};

test.describe("the masters sections in the source", () => {
  test("on the tokens: no new px font sizes, numeric spacing steps, one-off radii, raw white or em dash", () => {
    for (const file of Object.values(FILES)) {
      const src = read(file);
      expect(src, `${file}: font sizes from the type scale`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
      // (A 0 step is no length: the icon-only buttons' px-0 stays.)
      expect(src, `${file}: spacing in px or tokens`).not.toMatch(/\b-?(?:m[trblxy]?|p[trblxy]?|gap(?:-[xy])?)-[1-9][\d.]*\b/);
      expect(src, `${file}: the three radii`).not.toMatch(/rounded-\[/);
      expect(src, `${file}: surface tokens`).not.toMatch(/\bbg-white\b/);
      expect(src, `${file}: no em dash`).not.toContain("—");
      expect(src, `${file}: no page breadcrumb`).not.toContain("breadcrumb=");
      // Inline links are the shared TextLink (ui/card.tsx), not a hand copy of its classes.
      expect(src, `${file}: TextLink, not its classes`).not.toContain("text-accent underline-offset-2");
    }
    // One ticked-card edge: the specialties' choice cards match Security's sign-in cards.
    expect(read(FILES.specialties)).toContain("has-[:checked]:border-accent has-[:checked]:bg-accent-soft");
    expect(read(FILES.security)).toContain("has-[:checked]:border-accent has-[:checked]:bg-accent-soft");
  });

  test("the lists keep their Panel titles, columns, Edit names and empty states with an icon", () => {
    const services = read(FILES.services);
    expect(services).toContain("title={`Service Master (${rows.length} items)`}");
    expect(services).toContain('title={editing ? `Edit ${editing.name}` : "Add Service"}');
    const wards = read(FILES.wards);
    expect(wards).toContain("title={`Wards (${rows.length})`}");
    const specialties = read(FILES.specialties);
    expect(specialties).toContain("title={`Specialties (${rows.length})`}");
    expect(specialties).toContain("title={`${editing.name} Note Fields (${fields.length})`}");
    expect(specialties).toContain('"Add Note Field"');
    const users = read(FILES.users);
    expect(users).toContain("title={`Logins (${rows.length})`}");
    for (const [name, src] of Object.entries({ services, wards, specialties, users })) {
      // The shared row action (masters/_lib/section.tsx), named "Edit <name>".
      expect(src, `${name}: the Edit link's name`).toMatch(/<EditLink\s+section="\/masters\/[a-z]+"\s+id=\{r\.id\}\s+name=\{r\.name\}/);
      expect(src, `${name}: the empty list says so with an icon`).toMatch(/<EmptyState\s+icon=\{/);
    }
    const lib = read(`${DIR}/_lib/section.tsx`);
    expect(lib, "the Edit link's name").toContain("label={`Edit ${name}`}");
    expect(lib, "its pencil is decorative").toContain('<Pencil size={13} strokeWidth={2} aria-hidden className="shrink-0" />');
    expect(specialties, "a note field's Edit link").toContain("label={`Edit field ${f.label}`}");
    // The users' hooks.
    for (const hook of ["data-username=", "data-user-id=", "data-sign-in-locked=", "data-must-change-password"]) {
      expect(users, hook).toContain(hook);
    }
    expect(users).toContain("<form action={clearSignInLock}>");
  });

  test("security keeps its lists and hooks", () => {
    const security = read(FILES.security);
    expect(security).toContain("data-password-status");
    expect(security).toContain("data-must-change-count={mustChange}");
    expect(security).toContain('<Panel title="Sign-in Mode">');
    expect(security).toContain('<Panel title="Passwords"');
    expect(security).toContain('<Panel title="Rules in Force"');
    // One <li> per rule, the label then the value (environment-safeguards reads them).
    expect(security).toMatch(/<li className="[^"]*">\s*<span className="[^"]*">\{label\}<\/span>\s*<span className=\{[^}]*\}>\{value\}<\/span>\s*<\/li>/);
    expect(security).toMatch(/Currently:\{" "\}\s*<StatusPill/);
  });
});

test.describe("the masters sections on screen", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the lists keep their columns in order", async ({ page }) => {
    await signInAs(page, "admin");
    const heads = async (title: RegExp) =>
      (await panel(page, title).locator("thead th").allTextContents()).map((t) => t.trim().toLowerCase());

    await page.goto("/masters/services");
    await pageShown(page);
    expect(await heads(/^Service Master \(/)).toEqual(["service", "category", "rate", "actions"]);

    await page.goto("/masters/wards");
    await pageShown(page);
    expect(await heads(/^Wards \(/)).toEqual(["ward", "room type", "daily rate", "beds", "actions"]);

    await page.goto("/masters/specialties");
    await pageShown(page);
    expect(await heads(/^Specialties \(/)).toEqual([
      "specialty",
      "note template",
      "surgery",
      "status",
      "consultants",
      "note fields",
      "actions",
    ]);

    await page.goto("/masters/users");
    await pageShown(page);
    expect(await heads(/^Logins \(/)).toEqual(["name", "username", "role", "linked consultant", "actions"]);
    const admin = page.locator('tr[data-username="admin"]');
    await expect(admin).toHaveAttribute("data-user-id", /^\d+$/);
    await expect(admin.getByRole("cell", { name: "Administrator", exact: true })).toBeVisible();
    const edit = admin.getByRole("link", { name: /^Edit / });
    await expect(edit.locator("svg")).toHaveAttribute("aria-hidden", "true");
    expect((await edit.boundingBox())!.height, "the Edit link is a 30px target").toBeGreaterThanOrEqual(30);
  });

  test("security: the mode in force is the ticked card; the lists read as before", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/masters/security");
    await pageShown(page);
    const currently = (await page.getByText("Currently:").innerText()).replace("Currently:", "").trim();
    expect(["Demo mode", "Passwords required"]).toContain(currently);
    const ticked = page.locator("label").filter({ has: page.locator('input[name="demoMode"]:checked') });
    await expect(ticked).toHaveCount(1);
    await expect(ticked).toContainText(currently);
    // The ticked card is on the accent ground, the other on white.
    const ground = (await ticked.evaluate((el) => getComputedStyle(el).backgroundColor)).replace(/\s/g, "");
    expect(ground).not.toBe("rgb(255,255,255)");

    await expect(page.locator("[data-password-status] li")).toHaveCount(2);
    await expect(page.locator("[data-must-change-count]")).toHaveCount(1);
    const rules = panel(page, "Rules in Force").locator("li");
    await expect(rules).toHaveCount(9);
    // Each rule reads label, then value (environment-safeguards takes the value after the label).
    const reset = (await rules.filter({ hasText: "Reset Demo" }).first().innerText()).replace("Reset Demo", "").trim();
    expect(["Available on this deployment", "Switched off on this deployment"]).toContain(reset);
  });
});
