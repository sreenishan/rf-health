import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { worklistAction } from "../src/app/(app)/billing/_lib/worklist-action";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 6 (finance), track 1: the Billable Encounters worklist (/billing) and
 * the Bill History (/billing/history), and the owner-approved item that lives
 * on them.
 *
 *  D-49  (UI-40, Q18, approved A on 19 Oct 2026) The worklist lists the oldest
 *        waiting visit first: by its Closed instant (the discharge for an
 *        inpatient, the visit for an outpatient), in getBillableEncounters
 *        (src/lib/billing.ts). It was newest first by visit start. The Bill
 *        History is a history and stays newest first, as its subtitle says.
 *        One action per row, named for the next step: "Post Charges" in the
 *        secondary look while charges are still to post (or nothing is posted
 *        yet), "Generate Final Bill" in the primary look once everything is
 *        posted and the bill has a line, so a row whose work is done no longer
 *        looks like a row with work outstanding. Both links open the visit's
 *        billing screen, as "Post Charges" always did.
 *        Not built here (waits on the owner): the billing waiting threshold
 *        (D-44), and with it UI-40's Waiting column; UI-40's filter chips and
 *        search were not approved.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (nothing is posted, billed or changed).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const WORKLIST = "src/app/(app)/billing/page.tsx";
const BILLING = "src/lib/billing.ts";

/** The body of `async function name(` in a source file, up to the next export. */
function fnBody(file: string, name: string): string {
  const src = read(file);
  const at = src.indexOf(`async function ${name}(`);
  expect(at, `${name} in ${file}`).toBeGreaterThan(-1);
  const rest = src.slice(at);
  const end = rest.indexOf("\nexport ", 1);
  return end > 0 ? rest.slice(0, end) : rest;
}

test.describe("D-49: the billing worklist, oldest first, one action per row", () => {
  test("the rule: Post Charges (secondary) until a bill is ready, then Generate Final Bill (primary)", () => {
    const post = { label: "Post Charges", primary: false };
    const bill = { label: "Generate Final Bill", primary: true };
    // Charges still to post: posting is the step, whatever is already on the bill.
    expect(worklistAction({ unbilledCount: 3, postedTotal: 0 })).toEqual(post);
    expect(worklistAction({ unbilledCount: 1, postedTotal: 12_500 })).toEqual(post);
    // Nothing to post and nothing posted: the bill needs a charge first (finalBillRefusal).
    expect(worklistAction({ unbilledCount: 0, postedTotal: 0 })).toEqual(post);
    // Everything posted, something on the bill: the final bill is the one step left.
    expect(worklistAction({ unbilledCount: 0, postedTotal: 1 })).toEqual(bill);
    expect(worklistAction({ unbilledCount: 0, postedTotal: 45_000 })).toEqual(bill);
  });

  test("the query: oldest first by the Closed instant; the Bill History stays newest first", () => {
    const worklist = fnBody(BILLING, "getBillableEncounters");
    expect(worklist).toContain(
      ".orderBy(asc(sql`coalesce(${admission.dischargedAt}, ${encounter.startedAt})`), asc(encounter.id));"
    );
    expect(worklist, "no newest-first order left on the worklist").not.toContain("desc(");
    // The order key is the instant the row shows as Closed.
    expect(worklist).toContain("closedAt: r.dischargedAt ?? r.startedAt,");
    expect(fnBody(BILLING, "getBilledEncounters")).toContain(".orderBy(desc(encounter.startedAt));");
  });

  test("the page: one link per row from worklistAction, and each row carries its Closed instant", () => {
    const src = read(WORKLIST);
    expect(src).toContain("const action = worklistAction(r);");
    expect(src).toContain('variant: action.primary ? "primary" : "secondary", size: "sm"');
    expect(src).toContain("{action.label}");
    expect(src).toContain("data-closed-at={r.closedAt.toISOString()}");
    expect(src, "no fixed primary Post Charges button on every row").not.toMatch(/>\s*Post Charges\s*</);
    expect(src).toContain("waiting to be invoiced, oldest first");
  });

  test("in the browser: oldest first, one action per row, primary only where a final bill is ready", async ({ page }) => {
    await signInAs(page, "billing");
    await page.goto("/billing");
    await pageShown(page);
    const rows = page.locator('table[aria-label="Billable encounters"] tbody tr');
    const n = await rows.count();
    test.skip(n === 0, "no visit is waiting to be billed in the current demo data");
    await expect(page.locator("main")).toContainText("waiting to be invoiced, oldest first");

    const facts = await rows.evaluateAll((trs) =>
      trs.map((tr) => {
        const links = [...tr.querySelectorAll('a[href^="/billing/"]')];
        const cells = tr.querySelectorAll("td");
        return {
          closedAt: tr.getAttribute("data-closed-at") ?? "",
          actions: links.length,
          href: links[0]?.getAttribute("href") ?? "",
          label: links[0]?.textContent?.trim() ?? "",
          primary: links[0]?.classList.contains("bg-accent") ?? false,
          allPosted: (cells[3]?.textContent ?? "").includes("All posted"),
          posted: (cells[4]?.textContent ?? "").trim(),
        };
      })
    );

    // Oldest first: each row closed no later than the one under it.
    const times = facts.map((f) => Date.parse(f.closedAt));
    for (const t of times) expect(Number.isNaN(t), "every row carries its Closed instant").toBe(false);
    for (let i = 1; i < times.length; i++) {
      expect(times[i], `row ${i + 1} closed no earlier than row ${i}`).toBeGreaterThanOrEqual(times[i - 1]);
    }

    for (const [i, f] of facts.entries()) {
      expect(f.actions, `row ${i + 1}: one link to its billing screen`).toBe(1);
      expect(f.href, `row ${i + 1}`).toMatch(/^\/billing\/\d+$/);
      const ready = f.allPosted && f.posted !== "–";
      expect(f.label, `row ${i + 1}: named for the next step`).toBe(ready ? "Generate Final Bill" : "Post Charges");
      expect(f.primary, `row ${i + 1}: primary only where a final bill is ready`).toBe(ready);
    }
  });
});
