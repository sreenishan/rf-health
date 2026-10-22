import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 2 (front desk), track 4: the OPD Queue (/opd), the follow-up list and
 * record (/follow-ups, /follow-ups/[id]) and My Account (/account) on the
 * shared design system, plus the owner-approved items that live on them.
 *
 *  UI-28  The OPD Queue says how many of today's appointments are still to
 *         arrive ("Expected by appointment today: N still to arrive") and
 *         links to that list; with nobody arrived yet, the empty state reads
 *         "No one has arrived for OPD yet today" and offers checking them in
 *         first. The count is the Appointments list's "To arrive" count.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (nothing is booked, closed or changed).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const OPD = "src/app/(app)/opd/page.tsx";
const EXPECTED = "src/app/(app)/opd/_lib/expected.ts";
const LIST_VIEW = "src/app/(app)/appointments/_lib/list-view.tsx";
const TO_ARRIVE = "/appointments?view=list&status=awaiting";

/* ── UI-28: expected by appointment today ────────────────────────────────── */

test.describe("UI-28: today's appointments still to arrive, on the OPD Queue", () => {
  test("the source: counted as the list's To arrive chip counts, linked to that list, and the empty state's wording", () => {
    const expected = read(EXPECTED);
    expect(expected).toContain(`export const TO_ARRIVE_HREF = "${TO_ARRIVE}";`);
    // The same statuses and the same day as the list's chip (local midnight to the next).
    expect(expected).toContain("inArray(appointment.status, [...AWAITING])");
    expect(expected).toMatch(/gte\(appointment\.slotAt, from\), lt\(appointment\.slotAt, addDays\(from, 1\)\)/);
    expect(read(LIST_VIEW)).toContain('awaiting: { label: "To arrive", statuses: AWAITING }');

    const opd = read(OPD);
    expect(opd).toContain("Expected by appointment today:");
    expect(opd).toContain("still to arrive");
    expect(opd).toContain('title="No one has arrived for OPD yet today"');
    expect(opd).toMatch(/Check In Appointments \(\{expected\.toLocaleString\("en-IN"\)\}\)/);
    // Only for a role that opens the appointment list.
    expect(opd).toContain('canAccess(user.role, "/appointments")');
  });

  test("in the browser: the line's count is the list's To arrive count, and it opens that list", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/appointments?view=list");
    await pageShown(page);
    const chip = page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^To arrive/ });
    const toArrive = Number((await chip.innerText()).replace(/\D/g, ""));

    await page.goto("/opd");
    await pageShown(page);
    const line = page.locator("[data-expected-today]");
    if (toArrive === 0) {
      await expect(line, "nothing still to arrive: no line").toHaveCount(0);
      return;
    }
    await expect(line).toHaveAttribute("data-expected-today", String(toArrive));
    await expect(line).toHaveText(`Expected by appointment today: ${toArrive.toLocaleString("en-IN")} still to arrive`);
    const region = page.getByRole("region", { name: "Expected by appointment today" });
    const open = region.getByRole("link", { name: "Check in appointments" });
    await expect(open).toHaveAttribute("href", TO_ARRIVE);
    await open.click();
    await page.waitForURL((url) => url.pathname === "/appointments" && url.searchParams.get("status") === "awaiting");
    await expect(page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: /^To arrive/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});
