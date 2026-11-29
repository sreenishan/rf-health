import { expect, test, type Locator, type Page } from "@playwright/test";
import { addIsoDays } from "../src/lib/assets";
import { fmtIsoDate } from "../src/lib/staff";
import { isoDay, RUN, signInAs } from "./support/journey";
import { loginAs, pageShown, panel } from "./support/ui";

/**
 * Equipment maintenance in the browser (owner decisions, 29 Nov 2026;
 * migration 0033; the rules themselves are in maintenance-rules.spec.ts).
 *
 * On the demo seed (Nursing's equipment, and Harish Kamath, a front desk
 * login granted the Maintenance module):
 *  - the nurse reports a fault on a Nursing asset on Report a Fault; it is
 *    listed under My Reports, and reporting the same asset again is refused
 *    with the open ticket's number;
 *  - the maintenance login opens the ticket, starts work (the asset reads
 *    Under repair) and resolves it with a cost and a vendor (Good again); the
 *    ticket's history has every step;
 *  - the nurse sees her report resolved;
 *  - the maintenance login adds a preventive plan due today on another
 *    Nursing asset, raises its job from the Plans list, and resolves it at no
 *    cost: the plan's next due date moves on by its interval from today;
 *  - the nurse, without the module, cannot open Maintenance.
 *
 * WRITES DATA (two tickets, their events, a plan, condition changes): run it
 * against a disposable server, or reset the demo afterwards. Run again on the
 * same data, the plan step reuses the plan the first run added.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

/** Nursing's defibrillator: no breakdown open on the seed. */
const FAULT_TAG = "RFH-EQ-0003";
/** Nursing's suction apparatus: no preventive plan on the seed. */
const PLAN_TAG = "RFH-EQ-0005";
const MAINTENANCE_LOGIN = /^Harish Kamath, Front Desk$/;
const PROBLEM = `Shock button does not charge past 50 J (journey ${RUN}).`;

const shared = { ticketId: "" };

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

async function toast(page: Page, text: string | RegExp): Promise<Locator> {
  const t = page.getByText(text).first();
  await expect(t).toBeVisible();
  return t;
}

async function asMaintenance(page: Page): Promise<void> {
  await loginAs(page, MAINTENANCE_LOGIN, /\/opd/);
}

/** Pick the option of a select whose label starts with `tag`. */
async function chooseByTag(select: Locator, tag: string): Promise<void> {
  const value = await select.locator("option").filter({ hasText: tag }).first().getAttribute("value");
  expect(value, `${tag} is offered`).toBeTruthy();
  await select.selectOption(value!);
}

test("a nurse reports a fault on her department's equipment, once", async ({ page }) => {
  await signInAs(page, "nurse");
  await open(page, "/report-fault");
  const form = panel(page, /^Report a Fault$/);
  await chooseByTag(form.getByLabel(/^Equipment/), FAULT_TAG);
  await form.getByLabel(/^What Is Wrong/).fill(PROBLEM);
  await form.getByLabel(/^Priority/).selectOption("urgent");
  await form.getByRole("button", { name: "Report Fault" }).click();
  const done = await toast(page, new RegExp(`Fault reported on ${FAULT_TAG}`));
  const id = /ticket #(\d+)/.exec((await done.textContent()) ?? "")?.[1] ?? "";
  expect(id, "the ticket number in the confirmation").toMatch(/^\d+$/);
  shared.ticketId = id;

  const mine = panel(page, /^My Reports/);
  await expect(mine.locator(`tr[data-ticket="${id}"]`)).toContainText("Open");
  await expect(mine.locator(`tr[data-ticket="${id}"]`)).toContainText("Urgent");

  // The same equipment again: refused, with the open ticket's number, and nothing new.
  await chooseByTag(form.getByLabel(/^Equipment/), FAULT_TAG);
  await form.getByLabel(/^What Is Wrong/).fill("Same fault again.");
  await form.getByRole("button", { name: "Report Fault" }).click();
  await toast(page, new RegExp(`already reported on this equipment \\(ticket #${id}`));
  await expect(mine.locator("tr[data-ticket]").filter({ hasText: "Same fault again." })).toHaveCount(0);

  // The module is the maintenance team's: the nurse is turned away.
  // The shell shows the refusal in place (the address stays), as access-matrix reads it.
  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Maintenance", exact: true })).toHaveCount(0);
});

test("the maintenance login starts the job and resolves it with a cost; the asset follows", async ({ page }) => {
  expect(shared.ticketId).not.toBe("");
  await asMaintenance(page);
  await open(page, "/maintenance");
  await expect(panel(page, /^Open Tickets/).locator(`tr[data-ticket="${shared.ticketId}"]`)).toBeVisible();

  await open(page, `/maintenance/tickets/${shared.ticketId}`);
  await expect(page.getByText(PROBLEM)).toBeVisible();
  await panel(page, /^Start Work$/).getByRole("button", { name: "Start Work" }).click();
  await toast(page, "Work started.");
  await expect(page.getByText("Under repair").first()).toBeVisible();

  const resolve = panel(page, /^Resolve$/);
  await resolve.getByLabel(/^What Was Done/).fill("Charging capacitor replaced; energy output tested at 50, 150 and 200 J.");
  await resolve.getByLabel(/^Cost/).fill("1,250");
  await resolve.getByLabel(/^Vendor/).fill("Cardiac Care Systems, Pune");
  await resolve.getByRole("button", { name: "Resolve Ticket" }).click();
  await toast(page, /^Ticket resolved\./);

  const resolution = panel(page, /^Resolution$/);
  await expect(resolution).toContainText("₹1,250");
  await expect(resolution).toContainText("Cardiac Care Systems, Pune");
  const history = page.getByRole("list", { name: "Ticket history" });
  for (const action of ["reported", "assigned", "started", "resolved"]) await expect(history.locator(`li[data-event="${action}"]`)).toHaveCount(1);
  await expect(page.getByText("Good").first()).toBeVisible();
});

test("the nurse sees her report resolved", async ({ page }) => {
  await signInAs(page, "nurse");
  await open(page, "/report-fault");
  const row = panel(page, /^My Reports/).locator(`tr[data-ticket="${shared.ticketId}"]`);
  await expect(row).toContainText("Resolved");
  await expect(row).toContainText("₹1,250");
});

test("a plan due today raises its job, and resolving it moves the next due date on", async ({ page }) => {
  await asMaintenance(page);
  await open(page, "/maintenance/plans/new");
  await chooseByTag(page.getByLabel(/^Equipment/), PLAN_TAG);
  await page.getByLabel(/^Kind/).selectOption("preventive");
  await page.getByLabel(/^Every \(Days\)/).fill("30");
  // Next Due defaults to today.
  await page.getByLabel(/^Vendor/).fill("Surgicare Traders, Mysuru");
  await page.getByRole("button", { name: "Add Plan" }).click();
  const added = page.getByText(/^Plan added\.$|already has an active preventive maintenance plan/).first();
  await expect(added).toBeVisible();

  await open(page, "/maintenance/plans");
  const row = page.locator("tr[data-plan]").filter({ hasText: PLAN_TAG }).filter({ hasText: "Preventive maintenance" });
  await expect(row).toHaveCount(1);
  if ((await row.getByRole("button", { name: /^Raise job/i }).count()) === 0 && (await row.getByRole("link", { name: /^Ticket #/ }).count()) === 0) {
    // A plan from an earlier run, not due yet: bring it to today.
    await row.getByRole("link", { name: /Open the plan/ }).click();
    await page.getByLabel(/^Next Due/).fill(isoDay(new Date()));
    await page.getByRole("button", { name: "Save Plan" }).click();
    await open(page, "/maintenance/plans");
  }
  const raise = row.getByRole("button", { name: /^Raise job/i });
  if ((await raise.count()) > 0) {
    await raise.click();
    await toast(page, /^Job raised as ticket #\d+\.$/);
  } else {
    await row.getByRole("link", { name: /^Ticket #/ }).click();
  }
  await expect(page).toHaveURL(/\/maintenance\/tickets\/\d+$/);
  await expect(page.getByText("Preventive maintenance").first()).toBeVisible();

  const resolve = panel(page, /^Resolve$/);
  await resolve.getByLabel(/^What Was Done/).fill("Motor brushes cleaned, seals checked, pressure reaches 500 mmHg.");
  await resolve.getByLabel(/^Cost/).fill("0");
  await resolve.getByRole("button", { name: "Resolve Ticket" }).click();
  const next = fmtIsoDate(addIsoDays(isoDay(new Date()), 30));
  await toast(page, `Ticket resolved. The next preventive maintenance is due ${next}.`);

  await open(page, "/maintenance/plans");
  await expect(row).toContainText(next);
  await expect(row).toContainText("None open");
});
