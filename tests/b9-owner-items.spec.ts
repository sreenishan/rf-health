import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Batch 9 (owner-approved):
 *
 *  - 2. The shared history panel shows a stored status in the app's own words
 *    (a raw "billed" reads "Billed"); display only.
 *
 * Items 1 (the Appointments Week and List views' department chips) and 3 (the
 * Appointments Day view's By consultant agenda on a phone) went with patient
 * appointments, retired on 17 Nov 2026 (hospital feedback step 2); their tests
 * were removed with the screens.
 *
 * READ ONLY: sign-ins and page views.
 */

const HEIGHT = 900;

test("2: the history panel shows a stored status in the app's words on every screen that has one", async ({ page }) => {
  await signInAs(page, "admin");
  await page.setViewportSize({ width: 1440, height: HEIGHT });

  /** The history panel's change list on this screen: no raw `status` field, no stored status code. */
  const plain = async (path: string) => {
    await page.goto(path);
    await pageShown(page);
    const rows = await page.locator("#main-content ol dl > div").evaluateAll((ds) =>
      ds.map((d) => {
        // dd: the old value, "to", the new value.
        const spans = [...d.querySelectorAll("dd > span")].map((s) => s.textContent ?? "");
        return { field: d.querySelector("dt")?.textContent ?? "", values: [spans[0] ?? "", spans.at(-1) ?? ""] };
      })
    );
    for (const r of rows) {
      expect(r.field, `${path}: a field named in words`).not.toBe("status");
      if (r.field === "Status")
        for (const v of r.values) expect(v, `${path}: a status in words`).not.toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
    return rows;
  };

  // The seeded voided bill whose stored change is "status: billed to discharged" (the long demo data). Since the
  // screen fixes (1 Nov 2026) the Audit Log's own list reads it in words too ("Status: Billed to Discharged").
  await page.goto("/audit?entity=bill");
  const row = page.locator("tr", { hasText: /Status: Billed to Discharged/ }).first();
  if ((await row.count()) > 0) {
    const patientHref = (await row.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";
    const billNo = (await row.innerText()).match(/RFH\/B\/\d{4}\/(\d+)/);
    expect(billNo, "the bill number in the summary").toBeTruthy();
    for (const path of [`/billing/${Number(billNo![1])}`, patientHref]) {
      const rows = await plain(path);
      expect(rows.some((r) => r.field === "Status" && r.values.includes("Billed") && r.values.includes("Discharged")), `${path}: Billed to Discharged`).toBe(true);
    }
  }

  // Every other screen with the panel: whatever its history holds is in words.
  const first = async (list: string, shape: RegExp) => {
    await page.goto(list);
    const hrefs = await page.locator('#main-content a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    return hrefs.find((h) => shape.test(h));
  };
  for (const [list, shape] of [
    ["/follow-ups", /^\/follow-ups\/\d+$/],
    ["/surgeries", /^\/surgeries\/\d+$/],
    ["/patients", /^\/patients\/\d+$/],
  ] as const) {
    const href = await first(list, shape);
    if (!href) continue;
    await plain(shape.source.includes("patients") ? `${href}?tab=history` : href);
  }
});
