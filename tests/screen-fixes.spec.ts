import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Screen fixes (owner-approved, 1 Nov 2026), display only:
 *
 *  3. The Audit Log's Record Corrections list shows a stored status in the
 *     app's words, with the history panel's own mapping (readableChange in
 *     @/components/audit-trail); a value with no label is shown as stored.
 *
 * Items 1 (the Appointments List view's table) and 2 (Book OPD Visit's
 * "Appointment HH:MM" badge) went with patient appointments, retired on 17 Nov
 * 2026 (hospital feedback step 2); their tests were removed with the screens.
 *
 * Page views and sign-ins.
 */

const HEIGHT = 900;
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

test.describe("3: Record Corrections reads a stored status in the app's words", () => {
  test("the list uses the history panel's mapping, with the stored value as the fallback (source)", () => {
    const audit = read("src/app/(app)/audit/page.tsx");
    const trail = read("src/components/audit-trail.tsx");
    // One mapping, the history panel's: exported there, imported here, no second copy of the status words.
    expect(trail).toMatch(/export function readableChange\(entity: string, c: Change\): Change/);
    expect(audit).toContain('import { readableChange } from "@/components/audit-trail";');
    expect(audit).not.toMatch(/APPOINTMENT_STATUS|ENCOUNTER_STATUS|SURGERY_STATUS|STATUS_WORDS/);
    expect(audit).toContain("changes.map((c) => readableChange(entity, c))");
    // The corrections pass their entity; the security events (not a record's status) do not.
    expect(audit).toContain("<ChangeList changes={r.changes as Change[]} entity={r.entity} />");
    expect(audit).toContain("<ChangeList changes={r.changes} />");
    // A value with no label is shown as stored.
    expect(trail).toContain("words && Object.hasOwn(words, v) ? words[v] : v");
  });

  test("on /audit no change reads a raw status field, and a bill's stored status matches its history panel", async ({ page }) => {
    await signInAs(page, "admin");
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/audit");
    await pageShown(page);
    const lines = await page.locator('table[aria-label="Record corrections"] tbody li').allInnerTexts();
    for (const l of lines) expect(l, "a field named in words").not.toMatch(/^status:/);

    // The long demo data's voided bill, stored as "status: billed to discharged".
    await page.goto("/audit?entity=bill");
    await pageShown(page);
    const row = page.locator('table[aria-label="Record corrections"] tbody tr', { hasText: /Status: Billed to Discharged/ }).first();
    test.skip((await row.count()) === 0, "no bill entry with a stored status in the current demo data");
    const line = (await row.locator("li", { hasText: /^Status:/ }).first().innerText()).replace(/\s+/g, " ").trim();
    expect(line).toBe("Status: Billed to Discharged");
    // The same words in the bill's own history panel.
    const billNo = (await row.innerText()).match(/RFH\/B\/\d{4}\/(\d+)/);
    expect(billNo, "the bill number in the summary").toBeTruthy();
    await page.goto(`/billing/${Number(billNo![1])}`);
    await pageShown(page);
    const panel = page.locator("#main-content ol dl > div", { has: page.locator("dt", { hasText: /^Status$/ }) }).first();
    await expect(panel).toContainText("Billed");
    await expect(panel).toContainText("Discharged");
  });
});
