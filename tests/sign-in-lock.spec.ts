import { expect, test, type Browser, type Page } from "@playwright/test";
import { RUN } from "./support/journey";
import { freshPassword, signInAsAdmin, signInWithPassword, tryPassword } from "./support/passwords";

/**
 * The sign-in lock (GAP-091): five unsuccessful password attempts for one
 * username within 15 minutes lock it.
 *
 * - Attempts sent at the same moment are counted one by one: of twenty wrong
 *   passwords for one username sent together, five are checked and fifteen
 *   are refused unchecked (before this, all twenty were checked).
 * - The administrator can let a locked user back in: the Users master shows
 *   the lock with a Clear sign-in lock control, and a password the
 *   administrator sets clears it too. Both are security events. Clear sign-in
 *   lock sent for a login that is not locked (a stale page) changes nothing:
 *   the failures it has so far still count.
 * - The current password on My Account counts towards the same lock, and
 *   every wrong one is a security event.
 *
 * WRITES DATA (run on a disposable copy): logins created here (left disabled),
 * failed sign-ins, security events. No real login is locked: the burst uses a
 * username no login has.
 */

test.describe.configure({ mode: "serial" });

const OUTCOME = /That username and password do not match|Too many unsuccessful sign-ins/;

/** As the administrator: add a login with this password and return its id. */
async function addLogin(admin: Page, name: string, username: string, password: string, role: string): Promise<string> {
  await admin.goto("/masters/users");
  const form = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Add User" }) });
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="username"]').fill(username);
  await form.locator('input[name="password"]').fill(password);
  await form.locator('select[name="role"]').selectOption(role);
  await form.getByRole("button", { name: "Add User" }).click();
  await expect(admin.getByText(/^User saved\./)).toBeVisible();
  const id = (await admin.locator(`tr[data-username="${username}"]`).getAttribute("data-user-id")) ?? "";
  expect(id).not.toBe("");
  return id;
}

/**
 * A refusal shown as an error toast, then dismissed. An error toast stays
 * until its Dismiss button is pressed and takes the pointer (UI-10); on My
 * Account the refusals, stacked over the sign-in's "choose your own password"
 * warning, rise over Change Password, so each is dismissed before the next
 * attempt, as a person would.
 */
async function dismissRefusal(page: Page, text: string): Promise<void> {
  const refusal = page.getByRole("alert").filter({ hasText: text });
  await expect(refusal).toBeVisible();
  await refusal.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(refusal).toHaveCount(0);
}

async function disableLogin(admin: Page, id: string): Promise<void> {
  await admin.goto(`/masters/users?edit=${id}`);
  await expect(admin.getByRole("button", { name: "Save Changes" })).toBeVisible();
  await admin.locator('select[name="active"]').selectOption("disabled");
  await admin.getByRole("button", { name: "Save Changes" }).click();
  await expect(admin.getByText(/^User saved\./)).toBeVisible();
}

/** Five wrong passwords (or `times`) from a fresh browser, each refused as wrong. */
async function lockOut(browser: Browser, username: string, times = 5): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (let i = 0; i < times; i++) {
    await signInWithPassword(page, username, `Wrong-${i}-${RUN}x`);
    await page.waitForURL(/\/login\?error=invalid/);
  }
  await ctx.close();
}

/** A sign-in with the right password from a fresh browser: where it ended. */
async function signInFresh(browser: Browser, username: string, password: string): Promise<"workspace" | "change" | "refused" | "locked"> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await signInWithPassword(page, username, password);
    const locked = page.getByText("Too many unsuccessful sign-ins for this username");
    // Whichever comes first; the other is abandoned when the context closes.
    const moved = page.waitForURL((url) => url.pathname !== "/login" || url.search.includes("error="));
    const toast = locked.waitFor();
    moved.catch(() => {});
    toast.catch(() => {});
    await Promise.race([moved, toast]);
    const url = new URL(page.url());
    if (url.pathname === "/login") return url.search.includes("error=") ? "refused" : "locked";
    if (url.pathname === "/account" && (await page.locator("[data-password-change-required]").count()) > 0) return "change";
    return "workspace";
  } finally {
    await ctx.close();
  }
}

/** The text of a login's security events of one type (newest first). */
async function events(admin: Page, userId: string, type: string): Promise<string[]> {
  await admin.goto(`/audit?view=security&type=${type}&user=${userId}`);
  await expect(admin.locator("[data-security-event-total]")).toBeVisible();
  return admin.locator("tr[data-security-event]").allInnerTexts();
}

test("twenty wrong passwords sent at once for one username: five are checked, fifteen refused unchecked", async ({ browser }) => {
  const username = `burst.${RUN}`;
  const contexts = await Promise.all(Array.from({ length: 20 }, () => browser.newContext()));
  try {
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    await Promise.all(
      pages.map(async (p, i) => {
        await p.goto("/login");
        const summary = p.getByText("Sign in with a username and password");
        if (await summary.isVisible()) await summary.click();
        await p.getByLabel("Username").fill(username);
        await p.getByLabel("Password").fill(`Burst-${i}-${RUN}x`);
      })
    );
    // All twenty at the same moment.
    await Promise.all(pages.map((p) => p.getByRole("button", { name: "Sign In" }).click()));
    const outcomes = await Promise.all(
      pages.map(async (p) => {
        await expect(p.getByText(OUTCOME).first()).toBeVisible();
        return p.url().includes("error=invalid") ? "checked" : "refused";
      })
    );
    const checked = outcomes.filter((o) => o === "checked").length;
    expect(checked, "passwords checked").toBe(5);
    expect(outcomes.length - checked, "refused unchecked").toBe(15);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test("the administrator clears a locked login with Clear sign-in lock, or with a new password; both are recorded", async ({ browser, page }) => {
  const name = `Lakshmi Menon ${RUN}`;
  const username = `lock.${RUN}`;
  const first = freshPassword("Lock");
  const second = freshPassword("Lock");
  await signInAsAdmin(page);
  const id = await addLogin(page, name, username, first, "lab");
  try {
    await lockOut(browser, username);
    // Locked: even the right password is refused, unchecked.
    expect(await signInFresh(browser, username, first)).toBe("locked");

    // The Users master shows the lock and offers to clear it.
    await page.goto("/masters/users");
    const row = page.locator(`tr[data-username="${username}"]`);
    await expect(row).toHaveAttribute("data-sign-in-locked", "5");
    await expect(row.getByText("Sign-in locked")).toBeVisible();
    await row.getByRole("button", { name: `Clear sign-in lock for ${name}` }).click();
    await expect(page.getByText(`Sign-in lock cleared. ${name} can sign in again now.`)).toBeVisible();
    await expect(page.locator(`tr[data-username="${username}"]`).getByRole("button", { name: /Clear sign-in lock/ })).toHaveCount(0);
    await expect(page.locator(`tr[data-username="${username}"]`)).not.toHaveAttribute("data-sign-in-locked", /.*/);

    // The right password works at once (My Account first: the administrator chose it).
    expect(await signInFresh(browser, username, first)).toBe("change");
    const cleared = (await events(page, id, "users")).filter((t) => t.includes("Sign-in lock cleared"));
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toContain(`Cleared the sign-in lock on ${name} (${username}) after 5 unsuccessful attempts`);

    // Locked again; this time the administrator sets a new password.
    await lockOut(browser, username);
    await page.goto(`/masters/users?edit=${id}`);
    const save = page.getByRole("button", { name: "Save Changes" });
    await expect(save).toBeVisible();
    await expect(page.getByText(/Locked out of sign-in after too many unsuccessful attempts/)).toBeVisible();
    await page.locator('form input[name="password"]').fill(second);
    await save.click();
    await expect(page.getByText(/^User saved\./)).toBeVisible();
    expect(await signInFresh(browser, username, second)).toBe("change");
    const [reset] = await events(page, id, "passwords");
    expect(reset).toContain("Password set by administrator");
    expect(reset).toContain("Cleared by the new password");
    // Neither password is on the log.
    for (const p of [first, second]) await expect(page.locator("body")).not.toContainText(p);
  } finally {
    await signInAsAdmin(page);
    await disableLogin(page, id);
  }
});

test("Clear sign-in lock sent for a login that is not locked changes nothing: its failures still count", async ({ browser, page }) => {
  const name = `Revathi Iyer ${RUN}`;
  const username = `nolock.${RUN}`;
  const password = freshPassword("Lock");
  const otherName = `Arjun Pillai ${RUN}`;
  const other = `locked.${RUN}`;
  await signInAsAdmin(page);
  const id = await addLogin(page, name, username, password, "lab");
  const otherId = await addLogin(page, otherName, other, freshPassword("Lock"), "lab");
  try {
    // Three wrong passwords: counted, short of the lock.
    await lockOut(browser, username, 3);
    // Another login locked, so the master shows a Clear sign-in lock control.
    await lockOut(browser, other);
    await page.goto("/masters/users");
    await expect(page.locator(`tr[data-username="${username}"]`)).not.toHaveAttribute("data-sign-in-locked", /.*/);
    const otherRow = page.locator(`tr[data-username="${other}"]`);
    await expect(otherRow).toHaveAttribute("data-sign-in-locked", "5");

    // That control's action, sent for the login that is not locked (as a page
    // drawn while it was locked would send it once the lock had passed), the
    // way a form without script posts it.
    const action = await otherRow.locator('form input[type="hidden"][name^="$ACTION_ID_"]').getAttribute("name");
    expect(action, "the Clear sign-in lock form's action").toBeTruthy();
    const sent = await page.request.post("/masters/users", {
      multipart: { [action!]: "", id },
      headers: { Origin: new URL(page.url()).origin },
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    expect(sent.status(), "answered with a redirect").toBe(303);
    await sent.dispose();
    // Its answer shows on the next screen.
    await page.goto("/masters/users");
    await expect(page.getByText(`${name} is not locked out of sign-in. Nothing was changed.`)).toBeVisible();
    // Nothing recorded, and the locked login is still locked.
    expect((await events(page, id, "users")).filter((t) => t.includes("Sign-in lock cleared"))).toHaveLength(0);
    await page.goto("/masters/users");
    await expect(page.locator(`tr[data-username="${other}"]`)).toHaveAttribute("data-sign-in-locked", "5");

    // The three failures were kept: two more lock the login, and then even the
    // right password is refused unchecked.
    await lockOut(browser, username, 2);
    expect(await signInFresh(browser, username, password)).toBe("locked");
    await page.goto("/masters/users");
    await expect(page.locator(`tr[data-username="${username}"]`)).toHaveAttribute("data-sign-in-locked", "5");
  } finally {
    await signInAsAdmin(page);
    await disableLogin(page, id);
    await disableLogin(page, otherId);
  }
});

test("wrong current passwords on My Account count towards the sign-in lock, and each is recorded", async ({ browser, page }) => {
  const name = `Imran Sheikh ${RUN}`;
  const username = `acct.${RUN}`;
  const given = freshPassword("Given");
  const own = freshPassword("Own");
  await signInAsAdmin(page);
  const id = await addLogin(page, name, username, given, "mrd");
  const ctx = await browser.newContext();
  const user = await ctx.newPage();
  try {
    expect(await tryPassword(user, username, given)).toBe("change");
    const submit = user.getByRole("button", { name: "Change Password" });
    const attempt = async (current: string, stays = true) => {
      await expect(submit).toBeEnabled();
      await user.locator('input[name="current"]').fill(current);
      await user.locator('input[name="next"]').fill(own);
      await user.locator('input[name="confirm"]').fill(own);
      const answered = user.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/account");
      await submit.click();
      await answered;
      if (stays) await expect(submit).toBeEnabled();
    };
    for (let i = 0; i < 5; i++) {
      await attempt(`NotIt-${i}-${RUN}x`);
      await expect(user.getByText("Your current password is not correct.").first()).toBeVisible();
      await dismissRefusal(user, "Your current password is not correct.");
    }
    // The sixth, with the right current password, is refused unchecked.
    await attempt(given);
    await expect(user.getByText("Too many unsuccessful attempts at the current password. Wait 15 minutes, then try again.")).toBeVisible();
    await dismissRefusal(user, "Too many unsuccessful attempts at the current password.");
    // Sign-in for the username is locked by the same count.
    expect(await signInFresh(browser, username, given)).toBe("locked");

    const refused = (await events(page, id, "passwords")).filter((t) => t.includes("Password change refused"));
    expect(refused.filter((t) => t.includes("the current password was not correct"))).toHaveLength(5);
    expect(refused.filter((t) => t.includes("too many unsuccessful attempts"))).toHaveLength(1);

    // Once the administrator clears the lock, the right current password changes it.
    await page.goto("/masters/users");
    await page.locator(`tr[data-username="${username}"]`).getByRole("button", { name: `Clear sign-in lock for ${name}` }).click();
    await expect(page.getByText(`Sign-in lock cleared. ${name} can sign in again now.`)).toBeVisible();
    await attempt(given, false);
    await user.waitForURL(/\/mrd$/);
    const changed = (await events(page, id, "passwords")).filter((t) => t.includes("Password changed"));
    expect(changed).toHaveLength(1);
    for (const p of [given, own]) await expect(page.locator("body")).not.toContainText(p);
  } finally {
    await ctx.close();
    await signInAsAdmin(page);
    await disableLogin(page, id);
  }
});
