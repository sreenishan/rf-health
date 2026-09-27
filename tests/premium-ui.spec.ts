import { expect, test, type Page } from "@playwright/test";

/**
 * The command palette, the dashboard's trends and alerts, and the patient
 * banner's live location. Read-only: nothing here writes to the database.
 */

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /, Administrator$/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("Ctrl+K finds a patient by name and opens the record", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/dashboard");

  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search patients and screens" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeInViewport();

  // Screens are listed before anything is typed.
  await expect(dialog.getByRole("option", { name: /Bed Board/ })).toBeVisible();

  const box = dialog.getByRole("combobox");
  await expect(box).toBeFocused();
  await box.fill("RFH/2026/00001");
  const hit = dialog.getByRole("option", { name: /RFH\/2026\/00001/ });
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
  // Either a list of alerts or the all-clear line, never neither.
  await expect(page.getByRole("heading", { name: "Needs Attention" }).or(page.getByText("All clear."))).toBeVisible();
  // Four stat cards carry a 7-day sparkline.
  await expect(page.getByRole("img", { name: /last 7 days/ })).toHaveCount(4);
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
