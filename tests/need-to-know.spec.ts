import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { type Role } from "../src/lib/access";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Need-to-know, stage 1 (owner decision D-10, option B, P0-16; 19 and 21 Oct
 * 2026), against a running server:
 *
 * - Ctrl+K patient search (/api/search: names, UHIDs, phone numbers) answers
 *   the front desk, doctor, billing and the administrator; a nurse, the
 *   laboratory, radiology, the pharmacy, the insurance desk and medical
 *   records are refused (403) with no results and no phone number, and are
 *   offered no search box, no Ctrl+K and no Help entry for it.
 * - A bill (/print/bill) prints for billing, insurance and the administrator:
 *   the insurance desk prints a final bill; the front desk is shown No access,
 *   with nothing of the bill, and the patient record lists no bill to it.
 * - The follow-up list shows phone numbers to the front desk and the
 *   administrator, not to a doctor (UI-36).
 *
 * Read-only but for the refusal events of the refused screens.
 */

test.describe.configure({ mode: "serial" });

async function signedIn(browser: Browser, role: Role): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await signInAs(page, role);
  return { ctx, page };
}

const SEARCHERS: Role[] = ["front_desk", "doctor", "billing", "admin"];
const NOT_SEARCHERS: Role[] = ["nurse", "lab", "radiology", "pharmacy", "insurance", "mrd"];

test("patient search answers the register's roles; every other role is refused with nothing, and offered no search", async ({ browser }) => {
  for (const role of [...SEARCHERS, ...NOT_SEARCHERS]) {
    const { ctx, page } = await signedIn(browser, role);
    try {
      const res = await ctx.request.get("/api/search?q=RFH", { failOnStatusCode: false });
      const status = res.status();
      const body = await res.text();
      await res.dispose();
      const searches = SEARCHERS.includes(role);
      if (searches) {
        expect(status, `${role} searches`).toBe(200);
        expect((JSON.parse(body) as { patients: unknown[] }).patients.length, `${role} finds patients`).toBeGreaterThan(0);
      } else {
        expect(status, `${role} is refused the search`).toBe(403);
        expect(body, `${role}: no patient in the answer`).not.toMatch(/RFH\/\d{4}\/\d{5}|"patients"|\d{10}/);
      }

      // The screen: the search box and its shortcut only for a role that may search.
      await pageShown(page);
      // Pressed once the page is interactive (the shortcut listens from then on).
      await page.waitForLoadState("networkidle");
      const box = page.getByRole("button", { name: /Search patients, UHID or phone/ });
      const dialog = page.getByRole("dialog", { name: "Search patients and screens" });
      await expect(box, `${role}: the header search box`).toHaveCount(searches ? 1 : 0);
      await page.keyboard.press("Control+k");
      if (searches) {
        await expect(dialog, `${role}: Ctrl+K opens the search`).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      } else {
        await page.waitForTimeout(500);
        await expect(dialog, `${role}: Ctrl+K opens nothing`).toHaveCount(0);
      }
      await page.getByRole("button", { name: "Help" }).click();
      const help = page.getByRole("dialog", { name: "Help" });
      await expect(help).toBeVisible();
      await expect(help.getByRole("button", { name: /Search patients and screens/ }), `${role}: Help offers the search`).toHaveCount(searches ? 1 : 0);
    } finally {
      await ctx.close();
    }
  }
});

test("a bill prints for the insurance desk; the front desk is shown No access and is not offered it", async ({ browser }) => {
  const billing = await signedIn(browser, "billing");
  const insurance = await signedIn(browser, "insurance");
  const desk = await signedIn(browser, "front_desk");
  try {
    // A final bill and its patient, off the Bill History.
    await billing.page.goto("/billing/history");
    await pageShown(billing.page);
    const row = billing.page.locator("tbody tr").filter({ has: billing.page.locator('a[href^="/print/bill/"]') }).first();
    const bill = (await row.locator('a[href^="/print/bill/"]').first().getAttribute("href")) ?? "";
    const record = (await row.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";
    const encounterId = bill.split("/").pop()!;
    expect(bill, "a final bill").toMatch(/^\/print\/bill\/\d+$/);
    expect(record, "its patient").toMatch(/^\/patients\/\d+$/);

    // The insurance desk prints it, and finds it on the patient record.
    await insurance.page.goto(bill);
    await expect(insurance.page.getByText("FINAL BILL").first()).toBeVisible();
    await insurance.page.goto(`${record}?tab=documents`);
    await expect(insurance.page.locator(`[data-document="bill-${encounterId}"]`)).toHaveCount(1);
    await expect(insurance.page.locator(`a[href="${bill}"]`)).toHaveCount(1);

    // The front desk: No access, nothing of the bill, and no bill on the record.
    await desk.page.goto(bill);
    await expect(desk.page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
    await expect(desk.page.getByText("FINAL BILL")).toHaveCount(0);
    await expect(desk.page.locator("body")).not.toContainText(/RFH\/B\/\d{4}\/\d{5}/);
    await desk.page.goto(`${record}?tab=documents`);
    await expect(desk.page.locator("[data-patient-banner]")).toBeVisible();
    await expect(desk.page.locator(`[data-document="bill-${encounterId}"]`)).toHaveCount(0);
    await expect(desk.page.locator('a[href^="/print/bill/"]')).toHaveCount(0);
    // Other documents print for the front desk as before (stage 2 not decided).
    // Take the first billed patient whose record offers the front desk another
    // printed document (a prescription, discharge summary or report).
    const records = [
      ...new Set(
        await billing.page
          .locator('tbody tr a[href^="/patients/"]')
          .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))
      ),
    ].filter((h) => /^\/patients\/\d+$/.test(h));
    let other: string[] = [];
    for (const r of [record, ...records.filter((h) => h !== record)].slice(0, 8)) {
      await desk.page.goto(`${r}?tab=documents`);
      await expect(desk.page.locator("[data-patient-banner]")).toBeVisible();
      await expect(desk.page.locator('a[href^="/print/bill/"]')).toHaveCount(0);
      other = await desk.page
        .locator('[data-document] a[href^="/print/"]')
        .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      if (other.length > 0) break;
    }
    expect(other.length, "another printed document on a billed patient's record").toBeGreaterThan(0);
    for (const href of other.slice(0, 2)) {
      await desk.page.goto(href);
      await expect(desk.page.locator(".print-sheet .doc-section-title").first(), `${href} prints`).toBeVisible();
      await expect(desk.page.getByRole("heading", { name: "No access to this screen" }), href).toHaveCount(0);
    }
  } finally {
    await billing.ctx.close();
    await insurance.ctx.close();
    await desk.ctx.close();
  }
});

test("the follow-up list shows phone numbers to the front desk and the administrator, not to a doctor", async ({ browser }) => {
  for (const role of ["front_desk", "admin", "doctor"] as const) {
    const { ctx, page } = await signedIn(browser, role);
    try {
      await page.goto("/follow-ups?view=all");
      await pageShown(page);
      const rows = page.locator("tbody tr");
      expect(await rows.count(), "follow-ups on the list").toBeGreaterThan(0);
      const phones = page.locator("[data-follow-up-phone]");
      if (role === "doctor") {
        await expect(phones, "no phone number for a doctor").toHaveCount(0);
        await expect(page.locator("main")).not.toContainText(/\b\d{10}\b/);
      } else {
        await expect(phones.first(), `${role}: the mobile number under the name`).toBeVisible();
        await expect(phones.first()).toHaveText(/^\+?\d[\d\s-]{6,}$/);
        await expect(phones.first()).toHaveAttribute("href", /^tel:/);
      }
    } finally {
      await ctx.close();
    }
  }
});
