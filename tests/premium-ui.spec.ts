import { expect, test, type Page } from "@playwright/test";
import { pickProfile } from "./support/ui";

/**
 * The command palette, the dashboard's trends and alerts, and the patient
 * banner's live location. Read-only: nothing here writes to the database.
 */

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("Ctrl+K finds a patient by name and opens the record", async ({ page }) => {
  await signInAsAdmin(page);
  // The first registered patient's UHID, read off the record: its year is the
  // registration's own, so it depends on when the demo was seeded.
  await page.goto("/patients/1");
  await expect(page.getByText(/RFH\/\d{4}\/00001/).first()).toBeVisible();
  const uhid = (await page.locator("body").innerText()).match(/RFH\/\d{4}\/00001/)?.[0] ?? "";
  expect(uhid, "patient 1's UHID on the record").not.toBe("");
  await page.goto("/dashboard");

  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search patients and screens" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeInViewport();

  // Screens are listed before anything is typed.
  await expect(dialog.getByRole("option", { name: /Bed Board/ })).toBeVisible();

  const box = dialog.getByRole("combobox");
  await expect(box).toBeFocused();
  await box.fill(uhid);
  const hit = dialog.getByRole("option", { name: uhid });
  await expect(hit).toBeVisible();

  await page.keyboard.press("Enter");
  await page.waitForURL(/\/patients\/\d+$/);
  await expect(dialog).toBeHidden();
});

test("the palette filters screens and closes on Escape", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/patients");
  await page.getByRole("button", { name: /Search patients, UHID or phone/ }).click();
  const dialog = page.getByRole("dialog", { name: "Search patients and screens" });
  await dialog.getByRole("combobox").fill("billing");
  await expect(dialog.getByRole("option", { name: "Billing" })).toBeVisible();
  await expect(dialog.getByRole("option", { name: "Laboratory" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("the search API refuses anyone not signed in", async ({ request }) => {
  const res = await request.get("/api/search?q=ra", { headers: { cookie: "" } });
  expect(res.status()).toBe(401);
});

test("dashboard shows trends and the alerts summary", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard");
  // Minimal layout (24 Nov 2026): the alerts are the Needs attention strip and Needs Attention in full, both
  // shown exactly while something is flagged (no all-clear line any more: nothing flagged, nothing shown).
  const strip = page.locator("[data-attention-strip]");
  const alerts = page.getByRole("heading", { name: "Needs Attention", exact: true });
  await expect(page.getByRole("heading", { level: 1, name: "Hospital Dashboard" })).toBeVisible();
  if ((await strip.count()) > 0) {
    await expect(strip).toBeVisible();
    await expect(alerts).toBeVisible();
  } else {
    await expect(alerts).toHaveCount(0);
  }
  // Three stat cards carry a 7-day sparkline (the Appointments card went with patient appointments, Step 2), on Analytics.
  await page.goto("/dashboard?tab=analytics");
  await expect(page.getByRole("img", { name: /last 7 days/ })).toHaveCount(3);
});

test("an admitted patient's banner shows their bed and stays pinned", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/beds");
  // An occupied tile's title names its patient and UHID.
  await page.locator('a[href^="/beds/"][title*="RFH/"]').first().click();
  const banner = page.locator("[data-patient-banner]");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(/ · Day \d+/);

  await page.mouse.wheel(0, 1500);
  await expect(banner).toBeInViewport();
});

test("header notifications list items without patient names", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/patients");
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel).toBeVisible();
  // Either a list or the up-to-date line; items carry UHIDs or beds, not names.
  await expect(panel.getByRole("link").first().or(panel.getByText("Nothing needs your attention"))).toBeVisible();
  // From the page, with its own cookies: page.request leaves the Secure session
  // cookie out on http://127.0.0.1 and would ask signed out.
  const { alerts } = (await page.evaluate(() => fetch("/api/alerts").then((r) => r.json()))) as { alerts: { text: string }[] };
  const names = (await page.evaluate(() => fetch("/api/search?q=ra").then((r) => r.json()))) as { patients?: { name: string }[] };
  // Signed in, so the search answers: the names to look for are really there.
  expect(names.patients?.length ?? 0).toBeGreaterThan(0);
  for (const a of alerts) for (const p of names.patients ?? []) expect(a.text).not.toContain(p.name);
});

test("the alerts API returns nothing to anyone not signed in", async ({ request }) => {
  const res = await request.get("/api/alerts", { headers: { cookie: "" } });
  expect(res.status()).toBe(200);
  expect((await res.json()).alerts).toEqual([]);
});

test("help menu opens the command palette", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("button", { name: /Search patients and screens/ }).click();
  await expect(page.getByRole("dialog", { name: "Search patients and screens" })).toBeVisible();
});

test("patient quick view opens from the register and links to the full record", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/patients");
  await page.getByRole("button", { name: /^Quick view: / }).first().click();
  const drawer = page.getByRole("dialog", { name: "Patient quick view" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(/RFH\/\d{4}\/\d+/)).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Recent visits" })).toBeVisible();
  // Still on the register: the drawer did not navigate.
  await expect(page).toHaveURL(/\/patients$/);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  await page.getByRole("button", { name: /^Quick view: / }).first().click();
  await drawer.getByRole("link", { name: "Open full record" }).click();
  await page.waitForURL(/\/patients\/\d+$/);
});

test("the patient summary API refuses anyone not signed in", async ({ request }) => {
  expect((await request.get("/api/patients/1/summary", { headers: { cookie: "" } })).status()).toBe(401);
});

// The Appointments list view was retired with patient appointments (hospital feedback Step 2, 17 Nov 2026):
// its old address now opens the Calendar.
test("the old appointments list address opens the Calendar", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/appointments?view=list&range=next7&status=cancelled");
  await expect(page).toHaveURL(/\/calendar(\?|$)/);
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeVisible();
});
