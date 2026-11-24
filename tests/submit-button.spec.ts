import { expect, test, type Locator, type Page } from "@playwright/test";
import { pickProfile } from "./support/ui";
import { ensurePassword } from "./support/passwords";

/**
 * The shared pending-state submit button (src/components/ui/submit-button.tsx).
 *
 * - While a server action runs, every submit button in its form is disabled,
 *   so a second click or Enter sends nothing more; only the button the work
 *   belongs to is `aria-busy` and shows the spinner.
 * - The browser's own validation still runs first and, when it stops the
 *   save, nothing is sent and the button is not left pending.
 * - After a refusal the button is ready again and the page puts back what was
 *   typed, as it always has.
 * - Without JavaScript the sign-in button is a plain submit button.
 *
 * Slow actions are made slow by holding the action's POST in `page.route`, and
 * every POST that reaches the route is counted, so "nothing more was sent" is
 * a count, not a timeout.
 *
 * Read-only against clinical data: every registration below is refused by the
 * server (the consent box is left unticked and the browser's check is switched
 * off for that form), so no patient is written. The sign-in tests open
 * sessions for the seeded front-desk login, as auth.spec.ts does.
 */

test.describe.configure({ mode: "serial" });

const PATIENT = {
  name: "Meenakshi Sundaram Iyer",
  age: "61",
  sex: "Female",
  phone: `96${String(Date.now()).slice(-8)}`,
  address: "Flat 5, Saraswati Apartments, Karve Road, Pune 411004",
};

/** Server-action POSTs to `pathname`: each one is counted and held for `ms` before it goes on. */
async function holdActions(page: Page, pathname: string, ms: number): Promise<string[]> {
  const sent: string[] = [];
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.headers()["next-action"]) {
        sent.push(req.url());
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
      }
      await route.continue();
    }
  );
  return sent;
}

async function asFrontDesk(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Front Desk$/);
  await page.waitForURL(/\/opd$/);
}

/** The registration form (the shell has other forms; this one holds the consent box). */
function registrationForm(page: Page): Locator {
  return page.locator('form:has(input[name="consent"])');
}

/** Everything but the consent box, which stays unticked so the server refuses the save. */
async function fillRegistration(page: Page, { withName = true } = {}) {
  const form = registrationForm(page);
  await form.locator('input[name="name"]').fill(withName ? PATIENT.name : "");
  await form.locator('input[name="age"]').fill(PATIENT.age);
  await form.locator('select[name="sex"]').selectOption({ label: PATIENT.sex });
  await form.locator('input[name="phone"]').fill(PATIENT.phone);
  await form.locator('textarea[name="address"]').fill(PATIENT.address);
}

/** Let the save past the browser's check so the server's own consent refusal answers it. */
async function skipBrowserCheck(page: Page) {
  await registrationForm(page).evaluate((el) => {
    (el as HTMLFormElement).noValidate = true;
  });
}

async function expectTypedValuesKept(page: Page) {
  const form = registrationForm(page);
  await expect(form.locator('input[name="name"]')).toHaveValue(PATIENT.name);
  await expect(form.locator('input[name="age"]')).toHaveValue(PATIENT.age);
  await expect(form.locator('input[name="phone"]')).toHaveValue(PATIENT.phone);
  await expect(form.locator('textarea[name="address"]')).toHaveValue(PATIENT.address);
}

async function expectReady(button: Locator) {
  await expect(button).toBeEnabled();
  await expect(button).not.toHaveAttribute("aria-busy", "true");
  await expect(button.locator('svg[class*="animate-spin"]')).toHaveCount(0);
}

const spinnerOf = (button: Locator) => button.locator('svg[class*="animate-spin"]');

test("a required field left empty is stopped by the browser: nothing is sent and the button stays ready", async ({
  page,
}) => {
  await asFrontDesk(page);
  const sent = await holdActions(page, "/patients/new", 0);
  await page.goto("/patients/new");
  await fillRegistration(page, { withName: false });

  const save = page.getByRole("button", { name: "Register Patient" });
  await save.click();

  const name = registrationForm(page).locator('input[name="name"]');
  expect(await name.evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
  await expect(page).toHaveURL(/\/patients\/new$/);
  await expectReady(save);

  // The next save that does go out is the first one the server sees: the
  // stopped click above sent nothing.
  await name.fill(PATIENT.name);
  await skipBrowserCheck(page);
  await save.click();
  await page.waitForURL(/\/patients\/new\?consent=required$/);
  expect(sent).toHaveLength(1);
});

test("while the action runs every submit button is blocked, only the clicked one is busy, and a second click or Enter sends nothing", async ({
  page,
}) => {
  await asFrontDesk(page);
  // Patient 1 is seeded: the duplicate warning, and its "Register as a new
  // patient" button, show beside the plain save.
  await page.goto("/patients/new?duplicate=1");
  await expect(page.getByRole("alert").filter({ hasText: "may already be registered" })).toBeVisible();
  await fillRegistration(page);
  await skipBrowserCheck(page);

  const form = registrationForm(page);
  const save = page.getByRole("button", { name: "Register Patient" });
  const confirm = page.getByRole("button", { name: "Register as a new patient" });
  const hiddenDefault = form.locator("button.sr-only");
  const idle = await save.boundingBox();

  const sent = await holdActions(page, "/patients/new", 2_500);
  await save.click();

  await expect(save).toHaveAttribute("aria-busy", "true");
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await expect(spinnerOf(save)).toHaveCount(1);
  // The spinner takes the leading icon's place: one icon, same width.
  await expect(save.locator("svg")).toHaveCount(1);
  const busy = await save.boundingBox();
  expect(Math.abs((busy?.width ?? 0) - (idle?.width ?? 0))).toBeLessThanOrEqual(1);

  await expect(confirm).toBeDisabled();
  await expect(confirm).not.toHaveAttribute("aria-busy", "true");
  await expect(spinnerOf(confirm)).toHaveCount(0);
  await expect(hiddenDefault).toBeDisabled();

  // A second click on either button, and Enter in a field, send nothing more.
  await save.click({ force: true });
  await confirm.click({ force: true });
  await form.locator('input[name="name"]').press("Enter");

  await page.waitForURL(/\/patients\/new\?consent=required$/);
  await expect(page.getByRole("alert").filter({ hasText: "The patient was not registered" })).toBeVisible();
  expect(sent).toHaveLength(1);

  // Refused: the button is ready again and what was typed is back.
  await expectReady(save);
  await expectTypedValuesKept(page);
});

test("a name/value button carries the busy state alone, and the form comes back usable after the refusal", async ({
  page,
}) => {
  await asFrontDesk(page);
  await page.goto("/patients/new?duplicate=1");
  await fillRegistration(page);
  await skipBrowserCheck(page);

  const save = page.getByRole("button", { name: "Register Patient" });
  const confirm = page.getByRole("button", { name: "Register as a new patient" });

  const sent = await holdActions(page, "/patients/new", 2_000);
  await confirm.click();

  await expect(confirm).toHaveAttribute("aria-busy", "true");
  await expect(confirm).toBeDisabled();
  await expect(spinnerOf(confirm)).toHaveCount(1);
  await expect(save).toBeDisabled();
  await expect(save).not.toHaveAttribute("aria-busy", "true");
  await expect(spinnerOf(save)).toHaveCount(0);

  // Consent is checked before the duplicate question, so this is refused too.
  await page.waitForURL(/\/patients\/new\?consent=required$/);
  expect(sent).toHaveLength(1);
  await expectReady(save);
  await expectTypedValuesKept(page);
});

test("on a phone, Enter submits through the hidden default button and the visible button shows the work", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await asFrontDesk(page);
  await page.goto("/patients/new");
  await fillRegistration(page);
  await skipBrowserCheck(page);

  const save = page.getByRole("button", { name: "Register Patient" });
  const name = registrationForm(page).locator('input[name="name"]');

  const sent = await holdActions(page, "/patients/new", 2_000);
  await name.press("Enter");

  // The hidden default button sends the same form as the visible one, so the
  // visible one is the one shown busy.
  await expect(save).toHaveAttribute("aria-busy", "true");
  await expect(save).toBeDisabled();
  await expect(spinnerOf(save)).toHaveCount(1);
  // The busy button still fits the phone layout (the check layout.spec.ts makes).
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);

  await name.press("Enter");

  await page.waitForURL(/\/patients\/new\?consent=required$/);
  expect(sent).toHaveLength(1);
  await expectReady(save);
  await expectTypedValuesKept(page);
});

test("sign-in: while it runs a second click sends nothing, then it lands on the workspace", async ({ page, browser }) => {
  const password = await ensurePassword(browser, "sujatha");
  await page.goto("/login");
  const summary = page.getByText("Sign in with a username and password");
  if (await summary.isVisible()) await summary.click();
  await page.getByLabel("Username").fill("sujatha");
  await page.getByLabel("Password").fill(password);

  const signIn = page.getByRole("button", { name: "Sign In" });
  const sent = await holdActions(page, "/login", 2_000);
  await signIn.click();

  await expect(signIn).toHaveAttribute("aria-busy", "true");
  await expect(signIn).toBeDisabled();
  await signIn.click({ force: true });
  await page.getByLabel("Password").press("Enter");

  await page.waitForURL(/\/opd$/);
  expect(sent).toHaveLength(1);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the sign-in button is a plain submit button and signs in", async ({ page, browser }) => {
    // Its own context (with JavaScript): the fixture drives forms that need it.
    const password = await ensurePassword(browser, "sujatha");
    await page.goto("/login");
    const summary = page.getByText("Sign in with a username and password");
    if (await summary.isVisible()) await summary.click();

    const signIn = page.getByRole("button", { name: "Sign In" });
    await expect(signIn).toHaveAttribute("type", "submit");
    await expect(signIn).toBeEnabled();
    await expect(signIn).not.toHaveAttribute("aria-busy", "true");

    await page.getByLabel("Username").fill("sujatha");
    await page.getByLabel("Password").fill(password);
    // Visible, enabled and not busy are asserted above. Since the sign-in redesign (#51) the first stability check
    // of the button finds it moving, and with JavaScript off Playwright's retry then stalls (20 to 25 s idle, past the
    // 30 s action timeout under load) until the element is re-resolved. A forced click skips only that check: it is
    // still a real click on the button, and the plain form submit is what this test is about.
    await signIn.click({ force: true });
    await page.waitForURL(/\/opd$/);
  });
});
