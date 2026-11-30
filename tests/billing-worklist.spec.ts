import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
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
    // Owner, 30 Nov 2026: newest first by the bill date the history shows, the later visit first on a tie.
    const history = fnBody(BILLING, "getBilledEncounters");
    expect(history).toContain(".orderBy(desc(encounter.startedAt), desc(encounter.id));");
    expect(history).toContain(".sort((a, b) => b.billDate.getTime() - a.billDate.getTime() || b.encounterId - a.encounterId);");
    expect(history, "no oldest-first order on the history").not.toContain("asc(");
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

/* ── The redesign: what the new look must keep ───────────────────────────── */

const HISTORY = "src/app/(app)/billing/history/page.tsx";
const SUMMARY = "src/components/figure-card.tsx";

/** The text of each `.microlabel` in a summary card, in order. */
async function summaryLabels(page: Page, name: string): Promise<string[]> {
  return page
    .getByRole("region", { name })
    .locator(".microlabel")
    .evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
}

/** The column heads of a table, as read (a screen-reader-only head included). */
async function heads(page: Page, table: string): Promise<string[]> {
  return page
    .locator(`table[aria-label="${table}"] thead th`)
    .evaluateAll((ths) => ths.map((t) => (t.textContent ?? "").trim()));
}

test.describe("the redesign keeps every hook and uses the shared set", () => {
  test("the source: the shared figure card and PatientCell, no local Figure, no StatStrip, no page breadcrumb", () => {
    for (const file of [WORKLIST, HISTORY]) {
      const src = read(file);
      expect(src, file).not.toContain("_lib/figures");
      expect(src, file).not.toMatch(/\bStatStrip\b/);
      expect(src, file).not.toMatch(/<Figure\b/);
      expect(src, file).not.toContain("breadcrumb=");
      expect(src, file).toMatch(/<FigureCard\b[^>]*size="md"/);
      expect(src, file).toContain('from "@/components/figure-card"');
      expect(src, file).toContain("<PatientCell");
      expect(src, file).toContain("href={`/patients/${r.patientId}`}");
    }
    // Billing keeps no figure card of its own: the programme's one (Card, StatCell, FigureValue).
    expect(fs.existsSync(path.join(REPO, "src/app/(app)/billing/_lib/worklist-summary.tsx"))).toBe(false);
    const summary = read(SUMMARY);
    for (const piece of ["<Card", "<StatCell", "<FigureValue"]) expect(summary).toContain(piece);
    // The bill's print link stays on the Bill History page itself (need-to-know-rules reads it there).
    expect(read(HISTORY)).toContain("href={`/print/bill/${r.encounterId}`}");
  });

  test("Billable Encounters: one breadcrumb, the five figures, the six heads, one identity cell per row", async ({ page }) => {
    await signInAs(page, "billing");
    await page.goto("/billing");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    const rows = page.locator('table[aria-label="Billable encounters"] tbody tr');
    const n = await rows.count();
    test.skip(n === 0, "no visit is waiting to be billed in the current demo data");

    expect(await summaryLabels(page, "Billing summary")).toEqual([
      "Encounters open",
      "Charges to post",
      "Value to post",
      "Posted, not yet billed",
      "Fully posted",
    ]);
    // dashboard.spec.ts reads "Encounters open" followed by the count from the page's text.
    const open = ((await page.locator("main").textContent()) ?? "").match(/Encounters open\s*(\d+)/)?.[1];
    expect(Number(open)).toBe(n);
    expect(await heads(page, "Billable encounters")).toEqual(["Patient", "Consultant", "Closed", "To Post", "Posted", "Action"]);

    const facts = await rows.evaluateAll((trs) =>
      trs.map((tr) => ({
        cells: tr.querySelectorAll("[data-patient-cell]").length,
        first: tr.querySelector("a[href]")?.getAttribute("href") ?? "",
        uhid: tr.querySelector("[data-patient-cell] .font-mono")?.textContent?.trim() ?? "",
        identity: tr.querySelector("[data-patient-cell]")?.textContent ?? "",
        state: tr.querySelectorAll("td")[3]?.textContent ?? "",
      }))
    );
    for (const [i, f] of facts.entries()) {
      expect(f.cells, `row ${i + 1}: one identity cell`).toBe(1);
      expect(f.first, `row ${i + 1}: the first link is the record`).toMatch(/^\/patients\/\d+$/);
      expect(f.uhid, `row ${i + 1}: the UHID in the identity cell`).not.toBe("");
      expect(f.identity, `row ${i + 1}: the visit type beside the name`).toMatch(/IPD|OPD/);
      expect(f.state, `row ${i + 1}: its state under To Post`).toMatch(/\d+ to post|All posted/);
    }
  });

  test("Bill History: one breadcrumb, the five figures, the six heads, the bill number first, Print at the end", async ({ page }) => {
    await signInAs(page, "billing");
    await page.goto("/billing/history");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    const rows = page.locator('table[aria-label="Bills raised"] tbody tr');
    const n = await rows.count();
    test.skip(n === 0, "no bill has been raised in the current demo data");

    expect(await summaryLabels(page, "Bill history summary")).toEqual([
      "Bills raised",
      "Gross billed",
      "Patient share",
      "Balance due",
      "Credit to refund",
    ]);
    expect(await heads(page, "Bills raised")).toEqual(["Bill No.", "Patient", "Gross", "Patient Share", "Balance", "Print"]);

    const facts = await rows.evaluateAll((trs) =>
      trs.map((tr) => {
        const bill = tr.querySelector('a[href^="/billing/"]');
        const print = tr.querySelector('a[href^="/print/bill/"]');
        return {
          billNo: bill?.textContent?.trim() ?? "",
          billHref: bill?.getAttribute("href") ?? "",
          record: tr.querySelector('[data-patient-cell] a[href^="/patients/"]')?.getAttribute("href") ?? "",
          print: print?.getAttribute("aria-label") ?? "",
          printHref: print?.getAttribute("href") ?? "",
          balance: tr.querySelectorAll("td")[4]?.textContent ?? "",
        };
      })
    );
    for (const [i, f] of facts.entries()) {
      expect(f.billNo, `row ${i + 1}: the first /billing/ link is the bill number`).toMatch(/^RFH\/B\/\d{4}\/\d{5}(-R\d+)?$/);
      const id = f.billHref.match(/^\/billing\/(\d+)$/)?.[1];
      expect(id, `row ${i + 1}: the bill's own screen`).toBeTruthy();
      expect(f.record, `row ${i + 1}: the record from the identity cell`).toMatch(/^\/patients\/\d+$/);
      expect(f.print).toBe(`Print bill ${f.billNo}`);
      expect(f.printHref).toBe(`/print/bill/${id}`);
      expect(f.balance, `row ${i + 1}: the settlement under the balance`).toMatch(/Credit|Balance due|Settled in full/);
    }
  });
});
