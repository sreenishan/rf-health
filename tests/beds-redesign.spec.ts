import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MAINTENANCE_REASONS } from "../src/lib/constants";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 4 (inpatient flow), track 1: the Bed Board (/beds) and a bed's page
 * (/beds/[bedId]) on the shared design system, plus the owner-approved items
 * that live on those screens.
 *
 *  UI-B2-PREFILL  A vacant bed's Take out of service form no longer arrives
 *                 with the first maintenance reason chosen: the reason opens on
 *                 a disabled "Choose a reason…" and stays required
 *                 (docs/CONVENTIONS.md, Choices start empty).
 *
 * The rules over the source run without a browser; the rest are page views.
 * MAY WRITE DATA: when the board has no vacant bed, one bed in Cleaning is
 * turned round (Mark Clean & Ready), as housekeeping does; nothing else is
 * changed (the maintenance form is pressed with no reason, which the browser
 * refuses).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const BED_PAGE = "src/app/(app)/beds/[bedId]/page.tsx";

/** A vacant bed's page, turning round a bed in Cleaning if none is vacant (front desk or nurse). */
async function vacantBedHref(page: Page): Promise<string> {
  for (let i = 0; i < 10; i++) {
    await page.goto("/beds");
    await pageShown(page);
    const vacant = page.locator('a[href^="/beds/"][title$=" · Vacant"]').first();
    if ((await vacant.count()) > 0) return (await vacant.getAttribute("href")) ?? "";
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    expect(await cleaning.count(), "a vacant bed, or one in Cleaning to turn round").toBeGreaterThan(0);
    await page.goto((await cleaning.getAttribute("href")) ?? "");
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
  }
  throw new Error("No vacant bed on the board");
}

/* ── UI-B2-PREFILL ───────────────────────────────────────────────────────── */

test.describe("UI-B2-PREFILL: the bed maintenance reason starts empty", () => {
  test("the source chooses no reason in advance: an empty, disabled first choice on a required select", () => {
    const src = read(BED_PAGE);
    const select = src.match(/<Select[^>]*name="reason"[^>]*>/)?.[0] ?? "";
    expect(select, "the maintenance reason select").not.toBe("");
    expect(select).toContain('defaultValue=""');
    expect(select).toMatch(/\brequired\b/);
    expect(src, "the first reason is no longer the default").not.toContain("defaultValue={MAINTENANCE_REASONS[0]}");
    expect(src).toMatch(/<option value="" disabled>\s*Choose a reason…\s*<\/option>\s*\{MAINTENANCE_REASONS\.map/);
  });

  test("in the browser: Take out of service opens on Choose a reason…, and pressing it with none chosen sends nothing", async ({
    page,
  }) => {
    await signInAs(page, "front_desk");
    const href = await vacantBedHref(page);
    expect(href, "a vacant bed's page").toMatch(/^\/beds\/\d+$/);
    await page.goto(href);
    await pageShown(page);

    const form = page.locator("form").filter({ has: page.locator('select[name="reason"]') });
    await expect(form.getByRole("heading", { name: "Take out of service" })).toBeVisible();
    const reason = form.locator('select[name="reason"]');
    await expect(reason, "nothing is chosen for the clerk").toHaveValue("");
    await expect(reason).toHaveAttribute("required", "");
    const prompt = reason.locator("option").first();
    await expect(prompt).toHaveText("Choose a reason…");
    await expect(prompt).toBeDisabled();
    // Every reason is still offered, in the same order.
    await expect(reason.locator("option:not([disabled])")).toHaveText([...MAINTENANCE_REASONS]);
    // The label names the select (Label htmlFor).
    await expect(form.getByRole("combobox", { name: "Reason" })).toHaveCount(1);

    // Pressed with no reason: the browser refuses it and the bed stays vacant.
    await form.getByRole("button", { name: "Send to Maintenance" }).click();
    expect(await reason.evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);
    expect(new URL(page.url()).pathname).toBe(href);
    await page.reload();
    await pageShown(page);
    await expect(page.getByRole("heading", { name: "Take out of service" })).toBeVisible();
  });
});
