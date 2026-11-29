import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN } from "./support/journey";
import { signInAsAdmin } from "./support/passwords";
import { pageShown, pickProfile, rx } from "./support/ui";

/**
 * Department requests in the browser (owner decisions, 29 Nov 2026;
 * migration 0033; the rules themselves are in
 * department-requests-rules.spec.ts). Runs on the demo seed: Nursing's Head
 * is Sr. Mary Thomas (approval limit ₹10,000) and its Deputy Sr. Revathi
 * Pillai, who reports to her.
 *
 *  1. The administrator grants Maintenance to a non-clinical login (the
 *     medical records officer, Gopal Rao), unless it holds it already: the
 *     maintenance team for this run.
 *  2. The Deputy raises a replacement of one of Nursing's assets for
 *     ₹9,500. It goes to the maintenance team first: the Head is offered no
 *     decision yet.
 *  3. The maintenance login finds it under Replacement Checks and confirms
 *     the replacement: it now waits for the Head.
 *  4. The Head finds it under Awaiting My Approval and approves it: within
 *     her ₹10,000 limit, so it is final.
 *  5. The Deputy raises a new item: no maintenance check, straight to the
 *     Head.
 *  6. The Head is refused a return without a comment, then returns it with
 *     one.
 *  7. The Deputy edits and resubmits it: it starts again with the Head.
 *  8. The Department Requests page has no sideways scroll at phone width.
 *
 * WRITES DATA (a module grant, two requests and their steps): run it
 * against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const DEPUTY = /^Sr\. Revathi Pillai, /;
const HEAD = /^Sr\. Mary Thomas, /;
const MAINTENANCE_LOGIN = "Gopal Rao";

const REPLACEMENT_ITEM = `Patient monitor, replacement ${RUN}`;
const NEW_ITEM = `Bedside commode chair ${RUN}`;

/** Shared by the serial steps below. */
const ids = { replacement: "", newItem: "" };

/* ── Helpers ─────────────────────────────────────────────────────────────── */

async function signInNamed(page: Page, name: RegExp): Promise<void> {
  await page.goto("/login");
  await pickProfile(page, name);
  await page.waitForURL((url) => url.pathname !== "/login");
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

async function toast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).first()).toBeVisible();
}

/** The request's status badge in the page header (data-dept-status holds the status). */
const statusBadge = (page: Page, label: string) => page.locator("[data-dept-status]").filter({ hasText: new RegExp(`^${rx(label)}$`) });

/** The steps on a request's page, in order. */
const steps = (page: Page) => page.locator("li[data-dept-step]");

async function stepActions(page: Page): Promise<string[]> {
  return await steps(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-dept-step") ?? ""));
}

/** The request id from a request page's address. */
function idFrom(page: Page): string {
  const m = /\/dept-requests\/(\d+)$/.exec(new URL(page.url()).pathname);
  expect(m, "on a department request's page").not.toBeNull();
  return m![1];
}

async function fillRequest(form: Locator, v: { item: string; quantity: string; amount: string; justification: string }): Promise<void> {
  await form.locator('input[name="itemName"]').fill(v.item);
  await form.locator('input[name="quantity"]').fill(v.quantity);
  await form.locator('input[name="amount"]').fill(v.amount);
  await form.locator('select[name="urgency"]').selectOption("routine");
  await form.locator('textarea[name="justification"]').fill(v.justification);
}

/* ── The journey ─────────────────────────────────────────────────────────── */

test("1 · the administrator gives a login the Maintenance module", async ({ page }) => {
  await signInAsAdmin(page);
  await open(page, "/module-access");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Grant Module" }) });
  const login = form.locator('select[name="userId"] option').filter({ hasText: new RegExp(`^${rx(MAINTENANCE_LOGIN)} `) });
  const value = await login.first().getAttribute("value");
  expect(value, `${MAINTENANCE_LOGIN} in the login list`).toBeTruthy();
  await form.locator('select[name="userId"]').selectOption(value!);
  await form.locator('select[name="module"]').selectOption("maintenance");
  await form.getByRole("button", { name: "Grant Module" }).click();
  await toast(page, new RegExp(`^(Maintenance granted to ${rx(MAINTENANCE_LOGIN)}\\.|${rx(MAINTENANCE_LOGIN)} already has Maintenance\\.)$`));
});

test("2 · the Deputy raises a replacement: it goes to the maintenance team first", async ({ page }) => {
  await signInNamed(page, DEPUTY);
  await open(page, "/dept-requests");
  await expect(page.getByRole("heading", { name: "Department Requests" })).toBeVisible();
  await page.getByRole("link", { name: "Replace an asset" }).click();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Raise Request" }) });
  // The first of Nursing's assets that has no open replacement request.
  const choice = form.locator('select[name="assetId"] option:not([disabled])').filter({ hasText: /^RFH-/ });
  const assetId = await choice.first().getAttribute("value");
  expect(assetId, "an asset of Nursing that can be named").toBeTruthy();
  await form.locator('select[name="assetId"]').selectOption(assetId!);
  await fillRequest(form, {
    item: REPLACEMENT_ITEM,
    quantity: "1",
    amount: "9,500",
    justification: "The display flickers and the blood pressure module gives no reading.",
  });
  await form.getByRole("button", { name: "Raise Request" }).click();
  await page.waitForURL(/\/dept-requests\/\d+$/);
  ids.replacement = idFrom(page);
  await toast(page, /^Request raised\. It goes first to the maintenance team/);
  await expect(statusBadge(page, "Maintenance check")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised"]);

  // The Head sees it (her department's) but is offered no decision yet.
  await signInNamed(page, HEAD);
  await open(page, `/dept-requests/${ids.replacement}`);
  await expect(page.getByText("The maintenance team checks first whether the asset can be repaired.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm Replacement" })).toHaveCount(0);
});

test("3 · the maintenance login confirms the replacement: it moves on to the Head", async ({ page }) => {
  await signInNamed(page, new RegExp(`^${rx(MAINTENANCE_LOGIN)}, `));
  await open(page, "/maintenance/replacement-checks");
  const row = page.locator(`tr[data-dept-request="${ids.replacement}"]`);
  await expect(row).toContainText(REPLACEMENT_ITEM);
  await row.getByRole("link", { name: /^Open request / }).click();
  await page.waitForURL(new RegExp(`/dept-requests/${ids.replacement}$`));
  await page.locator('textarea[name="comment"]').fill("Display board failed; the part is no longer made.");
  await page.getByRole("button", { name: "Confirm Replacement" }).click();
  await toast(page, /^Replacement confirmed\. It waits for Sr\. Mary Thomas/);
  await expect(statusBadge(page, "Awaiting approval")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised", "replace_confirmed"]);
});

test("4 · the Head approves within her limit: final", async ({ page }) => {
  await signInNamed(page, HEAD);
  await open(page, "/dept-requests");
  const awaiting = page.getByRole("table", { name: "Department requests awaiting my approval" });
  const row = awaiting.locator(`tr[data-dept-request="${ids.replacement}"]`);
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: /^Open request / }).click();
  await page.waitForURL(new RegExp(`/dept-requests/${ids.replacement}$`));
  await expect(page.getByText(/covers ₹9,500, so your approval is final/)).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await toast(page, "Request approved. This is the final decision.");
  await expect(statusBadge(page, "Approved")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised", "replace_confirmed", "approved"]);
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("5 · the Deputy raises a new item: no maintenance check, straight to the Head", async ({ page }) => {
  await signInNamed(page, DEPUTY);
  await open(page, "/dept-requests");
  await page.getByRole("link", { name: "Add a new item" }).click();
  await page.waitForURL(/kind=new_item/);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Raise Request" }) });
  await expect(form.locator('select[name="assetId"]')).toHaveCount(0);
  await fillRequest(form, { item: NEW_ITEM, quantity: "2", amount: "6000", justification: "Two commode chairs for bed-bound patients on the General Ward." });
  await form.getByRole("button", { name: "Raise Request" }).click();
  await page.waitForURL(/\/dept-requests\/\d+$/);
  ids.newItem = idFrom(page);
  await toast(page, /^Request raised\. It waits for Sr\. Mary Thomas/);
  await expect(statusBadge(page, "Awaiting approval")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised"]);
});

test("6 · the Head returns it for changes, with a comment", async ({ page }) => {
  await signInNamed(page, HEAD);
  await open(page, `/dept-requests/${ids.newItem}`);
  await page.getByRole("button", { name: "Return for Changes" }).click();
  await toast(page, "Give a comment saying what to change. Nothing was changed.");
  await expect(statusBadge(page, "Awaiting approval")).toBeVisible();
  await page.locator('textarea[name="comment"]').fill("Please give the model and a second quotation.");
  await page.getByRole("button", { name: "Return for Changes" }).click();
  await toast(page, /^Returned for changes\./);
  await expect(statusBadge(page, "Returned for changes")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised", "returned"]);
});

test("7 · the Deputy edits and resubmits it: it starts again with the Head", async ({ page }) => {
  await signInNamed(page, DEPUTY);
  await open(page, `/dept-requests/${ids.newItem}`);
  await expect(page.getByText("Please give the model and a second quotation.", { exact: false }).first()).toBeVisible();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Resubmit Request" }) });
  await form.locator('input[name="amount"]').fill("6,400");
  await form.locator('textarea[name="note"]').fill("Model and the second quotation added.");
  await form.getByRole("button", { name: "Resubmit Request" }).click();
  await toast(page, /^Request resubmitted\. It starts again from the beginning\. It waits for Sr\. Mary Thomas/);
  await expect(statusBadge(page, "Awaiting approval")).toBeVisible();
  expect(await stepActions(page)).toEqual(["raised", "returned", "resubmitted"]);
  await expect(page.getByText("₹6,400").first()).toBeVisible();
});

test("8 · Department Requests has no sideways scroll at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signInNamed(page, DEPUTY);
  for (const path of ["/dept-requests", `/dept-requests/${ids.newItem}`]) {
    await open(page, path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${path}: no sideways scroll at 375px`).toBeLessThanOrEqual(0);
  }
});
