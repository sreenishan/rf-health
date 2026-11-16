import { expect, test, type Page } from "@playwright/test";
import { pickProfile } from "./support/ui";
import { RUN, loginName } from "./support/journey";
import {
  changeOwnPassword,
  ensurePassword,
  freshPassword,
  signInAsAdmin,
  signInWithPassword,
  tryPassword,
} from "./support/passwords";
import { saveSignInMode } from "./support/sign-in-mode";

/**
 * Security-event audit (P0-12, HMIS-019). Each listed action writes exactly one
 * row on the Audit Log's Security Events view, naming who did it and which
 * login it was about, and no row ever shows a password:
 *
 * - creating a login, changing its role, disabling it;
 * - re-enabling a login, the administrator setting its password, and the user
 *   then choosing their own;
 * - switching demo mode (a save that changes nothing writes nothing);
 * - a refused sign-in (wrong password; an unknown username is recorded without
 *   the text typed);
 * - password sign-in, one-click sign-in, switching user, signing out;
 * - a masters change (a service's rate), with its old and new value.
 *
 * WRITES DATA (run on a disposable copy): two logins per run (left disabled),
 * demo mode off and on again (the administrator's password is set first, see
 * support/passwords), one service rate changed and put back. Reset Demo is not
 * pressed here: it empties the database under test.
 */

test.describe.configure({ mode: "serial" });

type Row = { action: string; actor: string; target: string; text: string };

function eventsUrl(filter: { user?: string; type?: string }): string {
  const q = new URLSearchParams({ view: "security" });
  if (filter.user) q.set("user", filter.user);
  if (filter.type) q.set("type", filter.type);
  return `/audit?${q.toString()}`;
}

/** How many events match the filter (the count above the table). */
async function eventTotal(page: Page, filter: { user?: string; type?: string }): Promise<number> {
  await page.goto(eventsUrl(filter));
  return Number(await page.locator("[data-security-event-total]").getAttribute("data-security-event-total"));
}

/** The newest `n` events matching the filter (newest first; n stays within the first page). */
async function newestEvents(page: Page, filter: { user?: string; type?: string }, n: number): Promise<Row[]> {
  await page.goto(eventsUrl(filter));
  const rows = page.locator("tr[data-security-event]");
  const out: Row[] = [];
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    out.push({
      action: (await row.getAttribute("data-security-event")) ?? "",
      actor: (await row.locator("[data-actor]").innerText()).trim(),
      target: (await row.locator("[data-target]").innerText()).trim(),
      text: await row.innerText(),
    });
  }
  return out;
}

const count = (rows: Row[], action: string) => rows.filter((r) => r.action === action).length;

test("creating a login, changing its role and disabling it each write one event naming the administrator and the login", async ({
  page,
}) => {
  const admin = await loginName(page, "admin");
  const username = `audit.${RUN}`;
  const password = freshPassword("Audit");
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add User" }) });
  await form.locator('input[name="name"]').fill(`Farhan Qureshi ${RUN}`);
  await form.locator('input[name="username"]').fill(username);
  await form.locator('input[name="password"]').fill(password);
  await form.locator('select[name="role"]').selectOption("front_desk");
  await form.getByRole("button", { name: "Add User" }).click();
  await expect(page.getByText(/^User saved\./)).toBeVisible();
  const row = page.locator(`tr[data-username="${username}"]`);
  const id = (await row.getAttribute("data-user-id")) ?? "";
  expect(id).not.toBe("");

  const edit = async (change: (p: Page) => Promise<void>) => {
    await page.goto(`/masters/users?edit=${id}`);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
    await change(page);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText(/^User saved\./)).toBeVisible();
  };
  let disabled = false;
  try {
    await edit(async (p) => {
      await p.locator('select[name="role"]').selectOption("nurse");
    });
    await edit(async (p) => {
      await p.locator('select[name="active"]').selectOption("disabled");
    });
    disabled = true;

    expect(await eventTotal(page, { user: id })).toBe(3);
    const rows = await newestEvents(page, { user: id }, 3);
    expect(count(rows, "user.created")).toBe(1);
    expect(count(rows, "user.role_changed")).toBe(1);
    expect(count(rows, "user.disabled")).toBe(1);
    for (const r of rows) {
      expect(r.actor).toBe(admin);
      expect(r.target).toContain(username);
    }
    expect(rows.find((r) => r.action === "user.role_changed")?.text).toMatch(/Front Desk to Nurse/);
    // Filtered by type, the same login's events are found under "User accounts".
    expect(await eventTotal(page, { user: id, type: "users" })).toBe(3);
    // The password the administrator chose is nowhere on the log.
    await page.goto(eventsUrl({ user: id }));
    await expect(page.locator("body")).not.toContainText(password);
  } finally {
    // A failure before the disable step must not leave an extra active login (and one-click card) behind.
    if (!disabled) await edit((p) => p.locator('select[name="active"]').selectOption("disabled").then(() => undefined));
  }
});

test("re-enabling a login, an administrator's password reset and the user's own change each write one event, with no password on the log", async ({
  page,
  browser,
}) => {
  const admin = await loginName(page, "admin");
  const username = `pwlog.${RUN}`;
  const name = `Kavya Nair ${RUN}`;
  const given = freshPassword("Given");
  const reset = freshPassword("Reset");
  const own = freshPassword("Own");
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add User" }) });
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="username"]').fill(username);
  await form.locator('input[name="password"]').fill(given);
  await form.locator('select[name="role"]').selectOption("front_desk");
  await form.getByRole("button", { name: "Add User" }).click();
  await expect(page.getByText(/^User saved\./)).toBeVisible();
  const id = (await page.locator(`tr[data-username="${username}"]`).getAttribute("data-user-id")) ?? "";
  expect(id).not.toBe("");

  const edit = async (change: (p: Page) => Promise<void>) => {
    await page.goto(`/masters/users?edit=${id}`);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
    await change(page);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText(/^User saved\./)).toBeVisible();
  };
  try {
    await edit((p) => p.locator('select[name="active"]').selectOption("disabled").then(() => undefined));
    await edit((p) => p.locator('select[name="active"]').selectOption("active").then(() => undefined));
    await edit((p) => p.locator('form input[name="password"]').fill(reset));

    // The user signs in with the password the administrator set and chooses their own.
    const user = await (await browser.newContext()).newPage();
    expect(await tryPassword(user, username, reset)).toBe("change");
    await changeOwnPassword(user, reset, own);
    await user.waitForURL(/\/opd$/);

    // Passwords: the administrator's reset and the user's own change, one row each.
    expect(await eventTotal(page, { user: id, type: "passwords" })).toBe(2);
    const [changed, byAdmin] = await newestEvents(page, { user: id, type: "passwords" }, 2);
    expect(changed.action).toBe("password.changed");
    expect(changed.actor).toBe(name);
    expect(changed.target).toContain(username);
    expect(byAdmin.action).toBe("user.password_reset");
    expect(byAdmin.actor).toBe(admin);
    expect(byAdmin.target).toContain(username);

    // Accounts: created, disabled and enabled, one row each.
    expect(await eventTotal(page, { user: id, type: "users" })).toBe(3);
    const accounts = await newestEvents(page, { user: id, type: "users" }, 3);
    expect(count(accounts, "user.created")).toBe(1);
    expect(count(accounts, "user.disabled")).toBe(1);
    expect(count(accounts, "user.enabled")).toBe(1);
    const enabled = accounts.find((r) => r.action === "user.enabled");
    expect(enabled?.actor).toBe(admin);
    expect(enabled?.target).toContain(username);

    // None of the three passwords appears anywhere on this login's events.
    await page.goto(eventsUrl({ user: id }));
    await expect(page.locator("tr[data-security-event]").first()).toBeVisible();
    for (const password of [given, reset, own]) await expect(page.locator("body")).not.toContainText(password);
  } finally {
    // Leave no extra active login (and one-click card) behind.
    await edit((p) => p.locator('select[name="active"]').selectOption("disabled").then(() => undefined));
  }
});

test("switching demo mode writes one event each way; saving it unchanged writes none", async ({ page, browser }) => {
  // Demo mode goes off only while an administrator has a password to sign in with.
  const adminPassword = await ensurePassword(browser, "admin");
  await signInAsAdmin(page);
  const before = await eventTotal(page, { type: "settings" });
  const save = async (mode: "Demo mode" | "Passwords required") => {
    await page.goto("/masters/security");
    if (new URL(page.url()).pathname === "/login") {
      await signInWithPassword(page, "admin", adminPassword);
      await page.waitForURL(/\/dashboard/);
      await page.goto("/masters/security");
    }
    // D-43: switching demo mode on asks once, inline; saveSignInMode presses Confirm then.
    await saveSignInMode(page, mode);
  };
  await save("Passwords required");
  try {
    await expect(page.getByText("Demo mode is off")).toBeVisible();
    // The administrator's own one-click session ended with demo mode (GAP-088).
    await page.waitForURL(/\/login/);
    await signInWithPassword(page, "admin", adminPassword);
    await page.waitForURL(/\/dashboard/);
    expect(await eventTotal(page, { type: "settings" })).toBe(before + 1);
    const [off] = await newestEvents(page, { type: "settings" }, 1);
    expect(off.action).toBe("security.demo_mode");
    expect(off.text).toMatch(/Switched demo mode off/);
  } finally {
    await save("Demo mode");
    await expect(page.getByText("Demo mode is on")).toBeVisible();
  }
  expect(await eventTotal(page, { type: "settings" })).toBe(before + 2);
  await save("Demo mode");
  await expect(page.getByText("Demo mode is on")).toBeVisible();
  expect(await eventTotal(page, { type: "settings" })).toBe(before + 2);
});

test("a refused sign-in is recorded naming the login, never the password; an unknown username is not recorded as typed", async ({
  page,
  browser,
}) => {
  const wrong = `Wrong-${RUN}-pw1`;
  const ghost = `ghost.${RUN}`;
  // Sujatha has a password to get wrong (a fresh database may seed none).
  await ensurePassword(browser, "sujatha");
  const other = await (await browser.newContext()).newPage();
  await signInWithPassword(other, "sujatha", wrong);
  await other.waitForURL(/\/login\?error=invalid/);
  await signInWithPassword(other, ghost, `Wrong-${RUN}-pw2`);
  await other.waitForURL(/\/login\?error=invalid/);

  await signInAsAdmin(page);
  const rows = await newestEvents(page, { type: "sign_in_refused" }, 2);
  expect(rows.map((r) => r.action)).toEqual(["sign_in.refused", "sign_in.refused"]);
  expect(rows[0].text).toMatch(/matches no login/);
  expect(rows[0].actor).toBe("Not signed in");
  expect(rows[1].target).toContain("Sujatha Kumari");
  expect(rows[1].text).toMatch(/wrong password/);
  await expect(page.locator("body")).not.toContainText(`Wrong-${RUN}`);
  await expect(page.locator("body")).not.toContainText(ghost);
});

test("password sign-in, switching user, signing out and one-click sign-in are each recorded", async ({ page, browser }) => {
  const password = await ensurePassword(browser, "meera");
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  const meeraId = (await page.locator('tr[data-username="meera"]').getAttribute("data-user-id")) ?? "";
  const frontDesk = await loginName(page, "front_desk");
  await signInAsAdmin(page);
  const before = await eventTotal(page, { user: meeraId, type: "sign_in" });

  const user = await (await browser.newContext()).newPage();
  await signInWithPassword(user, "meera", password);
  await user.waitForURL(/\/insurance$/);
  // Switch user from the header (demo mode), then sign out as the new user.
  await user.locator('[data-app-header] button[aria-haspopup="listbox"]').click();
  await user.getByRole("option", { name: new RegExp(frontDesk) }).click();
  await user.waitForURL(/\/opd$/);
  await user.locator('[data-app-header] button[aria-haspopup="listbox"]').click();
  await user.getByRole("button", { name: "Sign out" }).click();
  await user.waitForURL(/\/login/);
  // One-click as the insurance desk.
  await pickProfile(user, /, Insurance Desk$/);
  await user.waitForURL(/\/insurance$/);

  // Meera's sign-in events: the password sign-in, the switch away, the one-click.
  expect(await eventTotal(page, { user: meeraId, type: "sign_in" })).toBe(before + 3);
  const rows = await newestEvents(page, { user: meeraId, type: "sign_in" }, 3);
  expect(count(rows, "sign_in.password")).toBe(1);
  expect(count(rows, "sign_in.switch")).toBe(1);
  expect(count(rows, "sign_in.one_click")).toBe(1);
  expect(rows.find((r) => r.action === "sign_in.one_click")?.actor).toBe("Not signed in");
  expect(rows.find((r) => r.action === "sign_in.switch")?.target).toContain(frontDesk);
  // The sign-out was the front desk's (the login switched to).
  const [signOut] = await newestEvents(page, { type: "sign_in" }, 3).then((r) => r.filter((x) => x.action === "sign_out"));
  expect(signOut?.actor).toBe(frontDesk);
  await expect(page.locator("body")).not.toContainText(password);
});

test("a masters change records the master, the old and the new value", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/masters/services");
  const firstEdit = page.getByRole("link", { name: /^Edit / }).first();
  await firstEdit.click();
  await page.waitForURL(/\/masters\/services\?edit=\d+(?:#edit-form)?$/);
  const id = page.url().match(/edit=(\d+)(?:#edit-form)?$/)?.[1] ?? "";
  const rate = page.locator('input[name="rate"]');
  const original = await rate.inputValue();
  const changed = String(Number(original) + 1);
  const before = await eventTotal(page, { type: "masters" });

  const setRate = async (value: string) => {
    await page.goto(`/masters/services?edit=${id}`);
    await page.locator('input[name="rate"]').fill(value);
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect(page.getByText("Service saved.")).toBeVisible();
  };
  await setRate(changed);
  try {
    expect(await eventTotal(page, { type: "masters" })).toBe(before + 1);
    const [row] = await newestEvents(page, { type: "masters" }, 1);
    expect(row.action).toBe("master.updated");
    expect(row.text).toContain("Service and tariff");
    expect(row.text).toContain(`Rate: ${original} to ${changed}`);
  } finally {
    await setRate(original);
  }
});
