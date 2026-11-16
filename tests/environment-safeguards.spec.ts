import { expect, test, type Page } from "@playwright/test";
import { signInAsAdmin } from "./support/passwords";
import { profileButtons } from "./support/ui";

/**
 * Explicit environment safeguards (P0-11: HMIS-088, HMIS-158), as the running
 * server shows them. The rules themselves are unit tested across every
 * combination of flags in deployment-flags.spec.ts.
 *
 * Meant for a server started WITHOUT HMS_ALLOW_RESET and WITHOUT
 * HMS_INSECURE_COOKIES (the defaults). The server's own Security page says
 * which it runs with, and a check whose flag is on there is skipped rather
 * than failed (before anything is sent: on a server that allows Reset Demo,
 * the crafted call below would really empty the database). Read-only.
 */

/** The value of one "Rules in Force" line on Masters > Security. */
async function rule(page: Page, label: string): Promise<string> {
  await page.goto("/masters/security");
  return (await page.locator("li").filter({ hasText: label }).first().innerText()).replace(label, "").trim();
}

test("Reset Demo is neither offered nor promised unless the deployment allows it", async ({ page, browser }) => {
  await signInAsAdmin(page);
  test.skip((await rule(page, "Reset Demo")) !== "Switched off on this deployment", "this server runs with HMS_ALLOW_RESET=1");

  await page.goto("/dashboard");
  await expect(page.locator("[data-app-header]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset Demo" })).toHaveCount(0);

  const other = await (await browser.newContext()).newPage();
  await other.goto("/login");
  const adminCard = (await profileButtons(other, /, Administrator$/)).first();
  await expect(adminCard).toBeVisible();
  await expect(other.locator("main")).not.toContainText(/demo reset/i);
});

/**
 * The Reset Demo action's id, read from the scripts the page loaded. The app
 * shell imports the button whether or not it shows it, so the action's
 * reference ships to every administrator page: anyone can replay it.
 */
async function resetActionId(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const urls = new Set<string>();
    document.querySelectorAll<HTMLScriptElement>("script[src]").forEach((s) => urls.add(s.src));
    for (const e of performance.getEntriesByType("resource")) if (/\.js(\?|$)/.test(e.name)) urls.add(e.name);
    // createServerReference("<id>", callServer, ..., "resetDemo"), quotes
    // escaped in a development build's eval'd modules.
    const reference = /([0-9a-f]{40,})\\?["'],[^"']{0,400}?\\?["']resetDemo\\?["']/;
    for (const url of urls) {
      if (new URL(url).origin !== location.origin) continue;
      const match = (await fetch(url).then((r) => r.text())).match(reference);
      if (match) return match[1];
    }
    return null;
  });
}

/** How many security events the Audit Log holds (a reset empties it). */
async function securityEventTotal(page: Page): Promise<number> {
  await page.goto("/audit?view=security");
  return Number(await page.locator("[data-security-event-total]").getAttribute("data-security-event-total"));
}

test("a crafted call to the Reset Demo action is refused and changes nothing", async ({ page, context }) => {
  await signInAsAdmin(page);
  test.skip((await rule(page, "Reset Demo")) !== "Switched off on this deployment", "this server runs with HMS_ALLOW_RESET=1");

  const sessionBefore = (await context.cookies()).find((c) => c.name === "hms_session")?.value;
  expect(sessionBefore, "the administrator's session").toBeTruthy();
  const eventsBefore = await securityEventTotal(page);
  expect(eventsBefore).toBeGreaterThan(0);

  await page.goto("/dashboard");
  const id = await resetActionId(page);
  expect(id, "the Reset Demo action's id in the page's scripts").toBeTruthy();

  // What the button would send, sent by hand from the administrator's page.
  const redirectTo = await page.evaluate(async (actionId) => {
    const res = await fetch(location.pathname, {
      method: "POST",
      headers: { "Next-Action": actionId, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component" },
      body: "[]",
    });
    return res.headers.get("x-action-redirect") ?? "";
  }, id as string);
  // The refusal sends the administrator back to the dashboard.
  expect(redirectTo).toMatch(/^\/dashboard(;|$)/);

  await page.goto("/dashboard");
  await expect(page.getByText("Reset Demo is switched off on this deployment.")).toBeVisible();
  // Nothing was wiped: the same session still works (a reset ends every
  // session) and the security events are all still there, none added.
  expect((await context.cookies()).find((c) => c.name === "hms_session")?.value).toBe(sessionBefore);
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await securityEventTotal(page)).toBe(eventsBefore);
});

test("the session cookie is Secure and http-only, and http://localhost sign-in still works", async ({ page, context }) => {
  await signInAsAdmin(page);
  test.skip(!(await rule(page, "Session cookie")).startsWith("Secure"), "this server runs with HMS_INSECURE_COOKIES=1");
  const cookie = (await context.cookies()).find((c) => c.name === "hms_session");
  expect(cookie, "the session cookie").toBeTruthy();
  expect(cookie?.secure).toBe(true);
  expect(cookie?.httpOnly).toBe(true);
  // Still signed in on the next request: the browser sends the Secure cookie back.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("the not-set-up page steps aside once the database is set up", async ({ page }) => {
  await page.goto("/not-initialised");
  await page.waitForURL(/\/login/);
});
