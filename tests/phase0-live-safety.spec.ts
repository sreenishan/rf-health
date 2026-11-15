import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { ROLE_LABEL } from "../src/lib/constants";
import { flagOn, isPublicDemo, resetAllowed } from "../src/lib/deployment";
import { RUN, registerPatient, signInAs } from "./support/journey";
import { signInWithPassword } from "./support/passwords";

/**
 * Phase 0, live-site safety (owner decision, 14 Nov 2026), on the running
 * server. What the server does depends on its own environment, which the
 * harness gives this test process too (run-suite-d.sh passes the caller's
 * environment to both; nothing is set in an env file):
 *
 *   HMS_PUBLIC_DEMO unset (the default, as on most deployments): no banner,
 *     the admin forms open, and the nightly route refuses without a secret.
 *   HMS_PUBLIC_DEMO=1: the banner, the locked forms and each refusal with its
 *     security event, normal demo use still working.
 *   CRON_SECRET (a random value for that server process only): the route's
 *     401 for a wrong bearer and 403 where reset is not allowed.
 *   HMS_ALLOW_RESET=1 with PHASE0_RUN_RESET=1: the one test that really resets
 *     (it empties and re-seeds the disposable schema, so it runs alone).
 *
 * The masked address and browser are checked on every deployment.
 *
 * WRITES DATA (run on a disposable copy): one registered patient, sign-in
 * events, refusal events; with HMS_PUBLIC_DEMO=1, five failed password
 * sign-ins for the Medical Records login (its sign-in lock).
 */

const PUBLIC = isPublicDemo(process.env);
const SECRET = process.env.CRON_SECRET ?? "";
const RESET_ALLOWED = resetAllowed(process.env);
const RUN_RESET = flagOn(process.env.PHASE0_RUN_RESET);
const LOCKED = "Not saved. This is a public demo: user, password, sign-in and hospital settings cannot be changed here.";
const BANNER = "Demo environment. Data resets nightly.";
const NOTE = "This is a public demo: user, password, sign-in and hospital settings cannot be changed here.";
const ROUTE = "/api/cron/reset-demo";
const WIDTHS = [390, 768, 1024, 1440];

test.describe.configure({ mode: "serial" });

/** The whole page fits the window's width: nothing scrolls sideways. */
async function expectNoSideways(page: Page, what: string): Promise<void> {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${what}: page width ${scroll} within the window's ${client}`).toBeLessThanOrEqual(client);
}

/** Opens the disabled form, as a crafted request would, then sends it. */
async function enableAndSubmit(form: Locator, fill: () => Promise<void>, button: RegExp): Promise<void> {
  await form.evaluate((f) => {
    for (const fs of f.querySelectorAll("fieldset")) fs.disabled = false;
    for (const b of f.querySelectorAll("button")) (b as HTMLButtonElement).disabled = false;
  });
  await fill();
  await form.getByRole("button", { name: button }).last().click();
}

async function expectRefusedToast(page: Page, text = LOCKED): Promise<void> {
  await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
}

/** The Audit Log's public-demo refusals, as the administrator sees them. */
async function refusalRows(page: Page): Promise<string[]> {
  await page.goto("/audit?view=security&type=public_demo_refused");
  return page.locator('tr[data-security-event="access.public_demo_refused"]').allInnerTexts();
}

test("the harness gives this test the server's own flags (the banner on /login says which)", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("[data-public-demo-banner]:visible")).toHaveCount(PUBLIC ? 1 : 0);
});

/* ── 0.1 The nightly reset route ─────────────────────────────────────────── */

test("the nightly reset route refuses without its secret (401), and answers nothing else", async ({ request }) => {
  const sends: (string | undefined)[] = [undefined, "Bearer wrong-value", "Bearer ", "Basic abc", SECRET ? `Bearer ${SECRET}x` : "Bearer undefined"];
  for (const auth of sends) {
    const res = await request.get(ROUTE, { headers: auth === undefined ? {} : { Authorization: auth }, failOnStatusCode: false });
    expect(res.status(), `${auth === undefined ? "no" : "a wrong"} bearer`).toBe(401);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/RFH\/|\d{10}/);
  }
  // The secret-less deployment (no CRON_SECRET for this server) refuses even a guessed empty one.
  if (!SECRET) {
    const res = await request.get(ROUTE, { headers: { Authorization: "Bearer " }, failOnStatusCode: false });
    expect(res.status()).toBe(401);
  }
  for (const method of ["POST", "HEAD"]) {
    const res = await request.fetch(ROUTE, { method, headers: SECRET ? { Authorization: `Bearer ${SECRET}` } : {}, failOnStatusCode: false });
    expect(res.status(), method).toBe(405);
  }
});

test("with its secret, the route is refused (403) where this deployment does not allow a reset", async ({ request }) => {
  test.skip(!SECRET || RESET_ALLOWED, "needs a server with CRON_SECRET and without a reset allowed");
  const res = await request.get(ROUTE, { headers: { Authorization: `Bearer ${SECRET}` }, failOnStatusCode: false });
  expect(res.status()).toBe(403);
  expect(((await res.json()) as Record<string, unknown>).ok).toBeUndefined();
});

test("with its secret, where a reset is allowed, the route resets the demo and records it", async ({ request, page }) => {
  test.skip(!SECRET || !RESET_ALLOWED || !RUN_RESET, "needs CRON_SECRET, a reset allowed and PHASE0_RUN_RESET=1 (it empties the data)");
  test.setTimeout(5 * 60_000);
  const res = await request.get(ROUTE, { headers: { Authorization: `Bearer ${SECRET}` }, failOnStatusCode: false, timeout: 4 * 60_000 });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { ok?: boolean; at?: string };
  expect(body.ok).toBe(true);
  expect(Date.now() - Date.parse(body.at ?? "")).toBeLessThan(5 * 60_000);
  // Every session went with the data: sign in again, and the reset is the first event of the fresh data.
  await signInAs(page, "admin");
  await page.goto("/audit?view=security&type=settings");
  const reset = page.locator('tr[data-security-event="demo.reset"]').first();
  await expect(reset).toContainText("The nightly schedule reset the demo data");
  await expect(reset.locator("[data-actor]")).toContainText("Not signed in");
  // The Reset Demo button is not what did it: on the public demo there is none.
  if (PUBLIC) await expect(page.getByRole("button", { name: "Reset Demo" })).toHaveCount(0);
});

/* ── 0.3 The banner ──────────────────────────────────────────────────────── */

test("public demo: the banner on the login page and every signed-in screen, no sideways scroll, never over the sticky header", async ({ page }) => {
  test.skip(!PUBLIC, "HMS_PUBLIC_DEMO is not set for this server");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    // A strip below lg, a pill in the header row from lg: one of the two is shown.
    const banner = page.locator("[data-public-demo-banner]:visible");
    await expect(banner).toHaveCount(1);
    await expect(banner).toHaveText(BANNER);
    await expect(banner).toHaveAttribute("role", "note");
    await expectNoSideways(page, `/login at ${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "admin");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/dashboard", "/patients", "/masters/users", "/audit"]) {
      await page.goto(path);
      const banner = page.locator("[data-public-demo-banner]");
      await expect(banner, `${path} at ${width}`).toBeVisible();
      await expect(banner).toHaveText(BANNER);
      await expectNoSideways(page, `${path} at ${width}`);
      const header = page.locator("[data-app-header]");
      const [b, h] = [await banner.boundingBox(), await header.boundingBox()];
      expect(b && h && b.y + b.height <= h.y + 0.5, `${path} at ${width}: the banner sits above the header, not over it`).toBe(true);
      // Scrolled, the header is pinned to the top and the banner has gone with the page.
      const scrollable = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 200);
      if (scrollable) {
        await page.evaluate(() => window.scrollTo(0, 400));
        await expect.poll(async () => (await header.boundingBox())?.y ?? -1, { message: `${path} at ${width}: header pinned` }).toBe(0);
        const after = await banner.boundingBox();
        expect((after?.y ?? 0) + (after?.height ?? 0), `${path} at ${width}: the banner scrolled away`).toBeLessThanOrEqual(0.5);
      }
    }
  }
  // Another role's screens carry it too.
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "nurse");
  await expect(page.locator("[data-public-demo-banner]")).toHaveText(BANNER);
});

test("public demo: the login page still fits short laptop windows with the banner, nothing clipped", async ({ page }) => {
  test.skip(!PUBLIC, "HMS_PUBLIC_DEMO is not set for this server");
  for (const [width, height] of [[1366, 600], [1280, 640], [1024, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/login");
    await expect(page.locator("[data-public-demo-banner]:visible")).toHaveText(BANNER);
    const report = await page.evaluate(() => {
      const vh = window.innerHeight;
      const out: string[] = [];
      if (document.documentElement.scrollHeight > vh + 1) out.push(`page scrolls: ${document.documentElement.scrollHeight} > ${vh}`);
      if (document.documentElement.scrollWidth > window.innerWidth) out.push("page scrolls sideways");
      // Every overflow-clipping box holds its content (a scroll list counts too: the design keeps every card in view).
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *, header *"))) {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        if (/(hidden|auto|scroll|clip)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 2 && el.clientWidth > 2) {
          out.push(`clipped: <${el.tagName.toLowerCase()} class="${el.className.toString().slice(0, 60)}"> ${el.scrollHeight} > ${el.clientHeight}`);
        }
      }
      // Every button, link and field on the page sits fully inside the window.
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("main button, main a, main input, main summary, [data-public-demo-banner]"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden") continue;
        if (r.top < -0.5 || r.bottom > vh + 0.5) out.push(`outside the window: ${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}" ${Math.round(r.top)}-${Math.round(r.bottom)}`);
      }
      return out;
    });
    expect(report, `/login at ${width}x${height}`).toEqual([]);
  }
});

/* ── 0.2 Guardrails ──────────────────────────────────────────────────────── */

test("flag off: no banner, the admin forms open as before, the Reset Demo rule as before", async ({ page }) => {
  test.skip(PUBLIC, "HMS_PUBLIC_DEMO is set for this server");
  await signInAs(page, "admin");
  for (const path of ["/masters", "/masters/users", "/masters/security", "/account"]) {
    await page.goto(path);
    await expect(page.locator("[data-public-demo-banner]")).toHaveCount(0);
    await expect(page.locator("[data-public-demo-locked]")).toHaveCount(0);
    await expect(page.locator('fieldset[data-public-demo-fieldset="locked"]')).toHaveCount(0);
    await expect(page.locator("form input:not([type=hidden])").first()).toBeEnabled();
  }
});

test("public demo: each locked form says why and is disabled; the other masters stay open", async ({ page }) => {
  test.skip(!PUBLIC, "HMS_PUBLIC_DEMO is not set for this server");
  await signInAs(page, "admin");
  const forms: [string, string, RegExp][] = [
    ["/masters", 'input[name="name"]', /^Save Profile$/],
    ["/masters/users", 'input[name="username"]', /^Add User$/],
    ["/masters/security", 'input[name="demoMode"]', /^Save Sign-in Mode$/],
    ["/account", 'input[name="current"]', /^Change Password$/],
  ];
  for (const [path, field, button] of forms) {
    await page.goto(path);
    const notice = page.locator("[data-public-demo-locked]");
    await expect(notice, path).toBeVisible();
    await expect(notice).toContainText("Locked on the public demo");
    await expect(notice).toContainText(NOTE);
    await expect(page.locator(field).first(), `${path}: ${field}`).toBeDisabled();
    await expect(page.getByRole("button", { name: button }).first(), `${path}: its button`).toBeDisabled();
  }
  await page.goto("/masters/security");
  await expect(page.locator("li", { hasText: "Reset Demo" })).toContainText(/Nightly, by the schedule|Switched off on this deployment/);
  await expect(page.getByRole("button", { name: "Reset Demo" })).toHaveCount(0);
  // Another master is not locked.
  await page.goto("/masters/wards");
  await expect(page.locator("[data-public-demo-locked]")).toHaveCount(0);
  await expect(page.locator('form input[name="name"]').first()).toBeEnabled();
});

test("public demo: every locked action is refused on the server, changes nothing, and is recorded", async ({ page, browser }) => {
  test.skip(!PUBLIC, "HMS_PUBLIC_DEMO is not set for this server");
  test.setTimeout(6 * 60_000);
  await signInAs(page, "admin");
  const typed = `Changed ${RUN}`;

  await test.step("hospital profile", async () => {
    await page.goto("/masters");
    const name = page.locator('input[name="name"]');
    const before = await name.inputValue();
    await enableAndSubmit(page.locator("form").filter({ has: name }), () => name.fill(typed), /^Save Profile$/);
    await expectRefusedToast(page);
    await page.goto("/masters");
    await expect(page.locator('input[name="name"]')).toHaveValue(before);
  });

  await test.step("a login disabled from Users & Roles", async () => {
    await page.goto("/masters/users");
    const row = page.locator("tr[data-username]").filter({ hasText: ROLE_LABEL.pharmacy }).first();
    const username = (await row.getAttribute("data-username")) ?? "";
    await row.getByRole("link", { name: /^Edit / }).click();
    await expect(page).toHaveURL(/[?&]edit=\d+/);
    const form = page.locator("form").filter({ has: page.locator('select[name="active"]') });
    await enableAndSubmit(
      form,
      async () => {
        await form.locator('select[name="active"]').selectOption("disabled");
        await form.locator('input[name="name"]').fill(typed);
      },
      /^Save Changes$/
    );
    await expectRefusedToast(page);
    await page.goto("/masters/users");
    const after = page.locator(`tr[data-username="${username}"]`);
    await expect(after).not.toContainText("Disabled");
    await expect(after).not.toContainText(typed);
  });

  await test.step("the sign-in mode switched to passwords required", async () => {
    await page.goto("/masters/security");
    const form = page.locator("form").filter({ has: page.locator('input[name="demoMode"]') });
    await enableAndSubmit(form, () => form.locator('input[name="demoMode"][value="off"]').check(), /^Save Sign-in Mode$/);
    await expectRefusedToast(page);
    await page.goto("/masters/security");
    await expect(page.getByText(/^Currently:/)).toContainText("Demo mode");
    // Still signed in with one click: nobody was signed out.
    await expect(page.locator("[data-app-header]")).toBeVisible();
  });

  await test.step("a sign-in lock cleared", async () => {
    // Lock the Medical Records login's username (password sign-in only; its one-click card still works).
    await page.goto("/masters/users");
    const mrd = page.locator("tr[data-username]").filter({ hasText: ROLE_LABEL.mrd }).first();
    const username = (await mrd.getAttribute("data-username")) ?? "";
    expect(username).not.toBe("");
    await lockOut(browser, username);
    await page.goto("/masters/users");
    const row = page.locator(`tr[data-username="${username}"]`);
    await expect(row).toHaveAttribute("data-sign-in-locked", /\d+/);
    const clear = row.getByRole("button", { name: /^Clear sign-in lock for / });
    await expect(clear).toBeDisabled();
    await enableAndSubmit(row.locator("form"), async () => {}, /^Clear sign-in lock for /);
    await expectRefusedToast(page);
    await page.goto("/masters/users");
    await expect(page.locator(`tr[data-username="${username}"]`)).toHaveAttribute("data-sign-in-locked", /\d+/);
  });

  await test.step("a password changed on My Account (any role)", async () => {
    const nurse = await browser.newPage();
    await signInAs(nurse, "nurse");
    await nurse.goto("/account");
    const form = nurse.locator("form").filter({ has: nurse.locator('input[name="current"]') });
    await enableAndSubmit(
      form,
      async () => {
        await form.locator('input[name="current"]').fill(`Wrong-${RUN}-a1`);
        await form.locator('input[name="next"]').fill(`Ward-${RUN}-Zz9`);
        await form.locator('input[name="confirm"]').fill(`Ward-${RUN}-Zz9`);
      },
      /^Change Password$/
    );
    await expectRefusedToast(nurse);
    await nurse.close();
  });

  await test.step("each refusal is in the Audit Log, under Refused on the public demo, with nothing the form held", async () => {
    const rows = await refusalRows(page);
    for (const action of ["saveHospitalProfile", "saveUser", "saveSecurity", "clearSignInLock", "changePassword"]) {
      expect(rows.some((r) => r.includes(action) && r.includes("locked on the public demo")), `${action} recorded`).toBe(true);
    }
    for (const r of rows) {
      expect(r).not.toContain(typed);
      expect(r).not.toContain(`Ward-${RUN}`);
      expect(r).toContain("Refused on the public demo");
    }
  });
});

/** Five wrong passwords for one username, from a browser of its own. */
async function lockOut(browser: Browser, username: string): Promise<void> {
  const context = await browser.newContext();
  const p = await context.newPage();
  for (let i = 0; i < 5; i++) {
    await signInWithPassword(p, username, `Wrong-${i}-${RUN}-q7`);
    await p.waitForURL(/\/login\?error=invalid/);
  }
  await context.close();
}

test("normal demo use still works: another master saves, the front desk registers a patient", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/wards");
  const edit = page.getByRole("link", { name: /^Edit / }).first();
  await edit.click();
  await expect(page).toHaveURL(/[?&]edit=\d+/);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText(/saved/i).first()).toBeVisible();
  await expect(page.getByText(LOCKED)).toHaveCount(0);

  await signInAs(page, "front_desk");
  const p = await registerPatient(page, {
    name: `Revathi Subramaniam ${RUN}`,
    age: "41",
    sex: "Female",
    phone: `94${RUN}`,
    address: "Plot 12, Lake View Colony, Pune",
  });
  expect(p.uhid).toMatch(/^RFH\/\d{4}\/\d{5}$/);
});

test("a consultant's photo must be a path on this site: another server is refused, nothing saved", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/consultants");
  await page.getByRole("link", { name: /^Edit / }).first().click();
  await expect(page).toHaveURL(/[?&]edit=\d+/);
  await page.waitForLoadState("networkidle");
  const photo = page.locator('input[name="photoUrl"]');
  const before = await photo.inputValue();
  await photo.fill("https://tracker.example.com/pixel.png");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Photo URL: give a path on this site, such as /consultants/ramesh-varma.png, or leave it empty. Nothing was saved.").first()).toBeVisible();
  await page.reload();
  await expect(page.locator('input[name="photoUrl"]')).toHaveValue(before);
  // A path on this site still saves.
  if (before) {
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText(/saved/i).first()).toBeVisible();
  }
});

/* ── 0.4 Privacy ─────────────────────────────────────────────────────────── */

test("the Audit Log shows a masked address and a short browser summary, never the stored ones", async ({ browser, page }) => {
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  const cases = [
    { ip: "203.0.113.57", shown: "203.0.113.x", role: "lab" as const },
    { ip: "2001:db8:85a3:8d3:1319:8a2e:370:7348", shown: "2001:db8:85a3::x", role: "radiology" as const },
  ];
  for (const c of cases) {
    const context = await browser.newContext({ userAgent: UA, extraHTTPHeaders: { "X-Forwarded-For": c.ip } });
    const p = await context.newPage();
    await signInAs(p, c.role);
    await context.close();
  }
  await signInAs(page, "admin");
  await page.goto("/audit?view=security&type=sign_in");
  const html = await page.content();
  for (const c of cases) {
    const row = page.locator("tr[data-security-event]").filter({ has: page.locator("[data-source]", { hasText: c.shown }) }).first();
    await expect(row, `a sign-in from ${c.shown}`).toBeVisible();
    await expect(row.locator("[data-source]")).toHaveText(c.shown);
    await expect(row.locator("[data-source-browser]")).toHaveText("Chrome on Windows");
    expect(html, "the full address is not on the page").not.toContain(c.ip);
  }
  expect(html, "the full user agent is not on the page").not.toContain("Win64; x64");
  // No row shows a whole IPv4 address.
  for (const s of await page.locator("[data-source]").allInnerTexts()) {
    expect(s).toMatch(/^(\d{1,3}\.){3}x$|::x$|^Address not reported$|^Address not shown$/);
  }
});
