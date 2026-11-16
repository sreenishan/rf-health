import { expect, test, type Browser, type Page } from "@playwright/test";
import { landingFor, type Role } from "../../src/lib/access";
import { assertPasswordWritesAllowed, changeOwnPassword, freshPassword, signInAsAdmin, tryPassword } from "./passwords";

/**
 * A second login of a clinical role, for the specs that need two people of the
 * same role at once: two doctors discharging one stay, two doctors scheduling
 * one patient, two laboratory logins releasing and amending one report. The
 * administrator used to be the second one; it authors no clinical record now
 * (owner decision D-09), and the seeded logins of a role are shared by every spec.
 *
 * The administrator (one-click, demo mode) adds the login in Masters, Users &
 * Roles with a temporary password, which the login replaces at its first
 * sign-in (HMIS-150), as a new member of staff would. The returned page is
 * signed in as it, in a browser context of its own, on its role's landing
 * screen. Create it after the spec's own one-click sign-ins as that role: the
 * login page lists every active login under its role chip, and signInAs takes the
 * first (oldest) of the role, never this one. `retire()` disables the login
 * (a login is never deleted), so no extra one-click card stays behind for the
 * specs that pick a card by role; call it in a `finally`. It changes logins
 * on the database under test: a disposable copy or the dev database only
 * (assertPasswordWritesAllowed).
 */
export type SecondLogin = { page: Page; id: number; name: string; username: string; retire: () => Promise<void> };

export async function secondLogin(browser: Browser, role: Role, name: string, tag: string): Promise<SecondLogin> {
  assertPasswordWritesAllowed();
  const baseURL = test.info().project.use.baseURL;
  const username = `${tag}.${Date.now().toString(36)}`.toLowerCase().slice(0, 32);
  const temporary = freshPassword("Start");

  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();
  await signInAsAdmin(admin);
  await admin.goto("/masters/users");
  const form = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Add User" }) });
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="username"]').fill(username);
  await form.locator('input[name="password"]').fill(temporary);
  await form.locator('select[name="role"]').selectOption(role);
  await form.getByRole("button", { name: "Add User" }).click();
  await expect(admin.getByText(/^User saved\./).first()).toBeVisible();
  const id = await admin.locator(`tr[data-username="${username}"]`).getAttribute("data-user-id");
  expect(id, `${username} on the Users master`).toBeTruthy();

  let retired = false;
  const retire = async () => {
    if (retired) return;
    retired = true;
    try {
      await admin.goto(`/masters/users?edit=${id}`);
      const save = admin.getByRole("button", { name: "Save Changes" });
      await expect(save).toBeVisible();
      await admin.locator('select[name="active"]').selectOption("disabled");
      await save.click();
      await expect(admin.getByText(/^User saved\./).first()).toBeVisible();
    } finally {
      await adminContext.close();
    }
  };

  try {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    expect(await tryPassword(page, username, temporary), `${username}: the temporary password opens My Account first`).toBe("change");
    await changeOwnPassword(page, temporary, freshPassword("Own"));
    await page.waitForURL((url) => url.pathname !== "/account" && url.pathname !== "/login");
    await page.goto(landingFor(role));
    await expect(page).toHaveURL((url) => url.pathname === landingFor(role));
    return { page, id: Number(id), name, username, retire };
  } catch (e) {
    await retire();
    throw e;
  }
}
