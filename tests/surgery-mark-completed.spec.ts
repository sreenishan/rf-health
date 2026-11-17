import { expect, test, type Page } from "@playwright/test";
import { panel, pickProfile } from "./support/ui";

/**
 * CD-6 (go-ahead G-10): "Mark Completed" is disabled until the surgery's
 * start time, with the reason and a reload hint beside it, and enabled once
 * the start has passed. The server rule is unchanged (completing before the
 * start is refused: tests/surgery.spec.ts sends the form anyway).
 *
 * One case, planned for an Obstetrics & Gynaecology surgeon (a specialty
 * tests/surgery.spec.ts never turns off): found fit, scheduled on a random day
 * months ahead (Mark Completed disabled), then rescheduled into a random night
 * slot a few days back, within the week a surgery may be back-dated (Mark
 * Completed enabled), and recorded as completed.
 *
 * WRITES DATA (one completed surgery case): run it against a disposable
 * server, or reset the demo afterwards.
 */

const OBG_SURGEON = "Dr. Padmaja Nair · Obstetrics & Gynaecology";
const PROCEDURE = "Diagnostic hysteroscopy";
const PATIENT_ID = 4;
const RESCHEDULE_REASON = "Done on an earlier list after a cancellation freed the theatre.";

const pad = (n: number) => String(n).padStart(2, "0");
const pick = (from: number, to: number) => from + Math.floor(Math.random() * (to - from + 1));

/** A datetime-local value `days` from today, at a random time between `fromHour` and `toHour`. */
function slot(days: number, fromHour: number, toHour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(pick(fromHour, toHour))}:${pad(pick(0, 11) * 5)}`;
}

async function asDoctor(page: Page) {
  await page.goto("/login");
  // Demo logins sit under the role chips since the login redesign (#39).
  await pickProfile(page, /Dr\. Ramesh Varma, Doctor/);
  // A doctor lands on the doctor's dashboard (owner approval, 15 Nov 2026).
  await page.waitForURL(/\/doctor\/dashboard$/);
}

/**
 * Fill the slot (and the reason, when rescheduling) and press `button`, trying
 * another slot from `next` when the theatre, the surgeon or the patient is
 * already booked at that time.
 */
async function bookSlot(page: Page, button: string, done: RegExp, next: () => string, reason?: string): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const at = next();
    await page.getByLabel("Start").fill(at);
    await page.locator('select[name="theatre"]').selectOption("Minor OT");
    await page.getByLabel("Duration (minutes)").fill("30");
    if (reason) await page.getByLabel("Reason for rescheduling").fill(reason);
    await page.getByRole("button", { name: button }).click();
    const ok = page.getByText(done).first();
    const clash = page.getByRole("alert").filter({ hasText: /^Not (re)?scheduled\./ });
    await expect(ok.or(clash).first()).toBeVisible();
    if (await ok.isVisible()) return at;
  }
  throw new Error(`no free slot found for ${button}`);
}

test("Mark Completed: disabled before the start with a reload hint, enabled once it has passed", async ({ page }) => {
  await asDoctor(page);

  // Plan, review, fit.
  await page.goto(`/surgeries/new?patientId=${PATIENT_ID}`);
  await page.getByLabel("Procedure").fill(PROCEDURE);
  await page.getByLabel("Surgeon").selectOption({ label: OBG_SURGEON });
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  await page.getByRole("button", { name: "Send for Review" }).click();
  await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
  const decision = panel(page, "Record Decision");
  await decision.getByRole("radio", { name: /^Fit for surgery/ }).check();
  await decision.getByLabel("Decision notes").fill("Fit for day-care hysteroscopy under short general anaesthesia.");
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Recorded: fit for surgery\./).first()).toBeVisible();

  // Scheduled months ahead: the button is there, disabled, with the reason and the reload hint.
  await bookSlot(page, "Schedule Surgery", /^Surgery scheduled in Minor OT/, () => slot(pick(60, 300), 14, 17));
  const button = page.getByRole("button", { name: "Mark Completed" });
  await expect(button).toBeVisible();
  await expect(button).toBeDisabled();
  const note = page.locator("#mark-completed-when");
  await expect(note).toHaveText(
    /^Scheduled to start on .+\. Mark Completed becomes available once it has started; if this page is still open then, reload it\.$/
  );
  await expect(button).toHaveAttribute("aria-describedby", "mark-completed-when");

  // Moved to a slot a few days back: once the start has passed, it is enabled.
  await bookSlot(page, "Reschedule Surgery", /^Surgery moved to /, () => slot(-pick(2, 5), 1, 4), RESCHEDULE_REASON);
  await expect(button).toBeEnabled();
  await expect(note).toHaveText("The scheduled start has passed. Record the surgery as completed once it has taken place.");

  await button.click();
  await expect(page.getByText("Surgery recorded as completed.", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" })).toHaveCount(0);
  await expect(panel(page, "Status History")).toContainText("Completed");
});
