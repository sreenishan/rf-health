import { expect, test, type APIResponse, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { canAccess, type Role } from "../src/lib/access";
import { bookLatestFreeSlot, daysFromNow, isoDay, loginName, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * W3 security and access, against a running server:
 *
 * - GAP-090: a signed-in user refused a screen (the page guard or the shell)
 *   or an action (authorize) is a security event, once a minute per login and
 *   target however often it is asked (reloads, parallel requests, two stale
 *   forms); a router prefetch and a signed-out request are not recorded. A
 *   burst of parallel refusals is refused every time and records exactly one
 *   event. That outcome does not show whether the recording only tries its
 *   lock (F2): a blocking lock would give the same one event, the requests
 *   queued one after another. The "never waits" rule is held by
 *   recordRefusalOnce's own test in access-security-rules.spec.ts.
 * - GAP-210: the access-matrix probe's verdict for Plan Surgery and Book
 *   Appointment (what canAccess says) is what the server does, for every role.
 * - GAP-201: the pharmacy and the insurance desk are not shown a billing link
 *   they cannot open; the quick view shows appointments as links only to roles
 *   that open them.
 * - GAP-154: ids beyond the integer range answer "not found", never HTTP 500,
 *   on every id route (pages, printed documents, the summary API).
 * - GAP-066: an unbilled visit prints a PROVISIONAL BILL with no bill number;
 *   a billed one still prints its FINAL BILL. Either prints for billing and
 *   insurance (and the administrator) only (D-10): a nurse is refused it.
 *
 * WRITES DATA (run on a disposable copy): security events, and one
 * appointment booked for the quick-view check. Two runs less than a minute
 * apart: the second run's action refusal folds into the first's (that is the
 * rule under test), so run them further apart.
 */

test.describe.configure({ mode: "serial" });

/** Changes every run, so each run's addresses are its own (the repeat rule is per address). */
const SEED = 100_000 + (Date.now() % 800_000);

async function signedIn(browser: Browser, role: Role): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, role);
  return { ctx, page };
}

/** The login id of a role's demo profile, read off the Users master. */
async function userIdOf(admin: Page, name: string): Promise<string> {
  await admin.goto("/masters/users");
  const id = await admin.locator("tr[data-user-id]").filter({ hasText: name }).first().getAttribute("data-user-id");
  expect(id, `${name} on the Users master`).toBeTruthy();
  return id!;
}

/** The text of each refusal event on record for a login (newest first, first page). */
async function refusalRows(admin: Page, userId: string): Promise<string[]> {
  await admin.goto(`/audit?view=security&type=access_refused&user=${userId}`);
  await pageShown(admin);
  return admin.locator("tr[data-security-event]").allInnerTexts();
}

const mentioning = (rows: string[], text: string) => rows.filter((r) => r.includes(text)).length;

/** The access-matrix probe's classifier (verify/access-matrix/lib.ts), for one page GET with no redirects followed. */
function verdict(res: APIResponse, body: string): "allowed" | "refused" | "not-found" | "error" {
  const status = res.status();
  const location = res.headers()["location"] ?? "";
  if (status >= 300 && status < 400) return /\/(login|no-access)/.test(location) ? "refused" : "error";
  if (status === 404) return "not-found";
  if (status !== 200) return "error";
  if (/NEXT_REDIRECT;(?:replace|push);\/(login|no-access);/.test(body)) return "refused";
  if (body.includes("No access to this screen")) return "refused";
  if (/Unable to load this page|Unable to prepare this document|\\?"digest\\?":\\?"\d+/.test(body)) return "error";
  if (/NEXT_HTTP_ERROR_FALLBACK;404/.test(body)) return "not-found";
  return "allowed";
}

async function get(ctx: BrowserContext, path: string, headers: Record<string, string> = {}): Promise<{ v: ReturnType<typeof verdict>; status: number; body: string }> {
  const res = await ctx.request.get(path, { maxRedirects: 0, failOnStatusCode: false, headers });
  const body = await res.text();
  const v = verdict(res, body);
  const status = res.status();
  await res.dispose();
  return { v, status, body };
}

test("GAP-090: a refused screen is recorded once a minute per login and address, never for a prefetch or a signed-out visitor", async ({ browser }) => {
  const probe = await browser.newPage();
  const nurseName = await loginName(probe, "nurse");
  await probe.close();
  const admin = await signedIn(browser, "admin");
  const nurse = await signedIn(browser, "nurse");
  const nurseId = await userIdOf(admin.page, nurseName);
  try {
    // Three visits and two reloads of one refused screen: one event.
    const billing = `/billing/${SEED}`;
    for (let i = 0; i < 3; i++) {
      await nurse.page.goto(billing);
      await expect(nurse.page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
    }
    for (let i = 0; i < 2; i++) expect((await get(nurse.ctx, billing)).v).toBe("refused");

    // Eight requests for another refused screen at the same moment: one event.
    const lab = `/lab/results/${SEED}`;
    const burst = await Promise.all(Array.from({ length: 8 }, () => get(nurse.ctx, lab)));
    expect(burst.map((b) => b.v)).toEqual(Array(8).fill("refused"));

    // A router prefetch of a refused screen is not a visit: nothing recorded.
    const mrd = `/mrd/${SEED}`;
    expect((await get(nurse.ctx, mrd, { RSC: "1", "Next-Router-Prefetch": "1" })).v).not.toBe("allowed");

    // Signed out: refused, and not recorded (there is nobody to attribute it to).
    const anon = await browser.newContext();
    const radiology = `/radiology/report/${SEED}`;
    expect((await get(anon, radiology)).v).toBe("refused");
    await anon.close();

    let rows = await refusalRows(admin.page, nurseId);
    expect(mentioning(rows, billing), "one event for the repeated screen").toBe(1);
    expect(mentioning(rows, lab), "one event for the parallel requests").toBe(1);
    expect(mentioning(rows, mrd), "no event for a prefetch").toBe(0);
    const row = rows.find((r) => r.includes(billing))!;
    expect(row).toContain("Screen refused");
    expect(row).toContain(`${nurseName} (Nurse) was refused the screen ${billing}`);
    // Who, and from where, as every security event records it.
    expect(row).toMatch(/Mozilla|HeadlessChrome|Chrome/);

    // The same screen really opened (not prefetched) is recorded.
    expect((await get(nurse.ctx, mrd)).v).toBe("refused");
    rows = await refusalRows(admin.page, nurseId);
    expect(mentioning(rows, mrd)).toBe(1);

    // Nobody signed in has an event for the signed-out request.
    await admin.page.goto("/audit?view=security&type=access_refused");
    await pageShown(admin.page);
    await expect(admin.page.locator("body")).not.toContainText(radiology);
    // The filter is offered on the Audit Log.
    await expect(admin.page.locator('select[name="type"] option[value="access_refused"]')).toHaveText("Refused screens and actions");
  } finally {
    await admin.ctx.close();
    await nurse.ctx.close();
  }
});

test("GAP-090: twenty-four requests for one refused screen at the same moment: every one refused, exactly one event", async ({ browser }) => {
  const probe = await browser.newPage();
  const nurseName = await loginName(probe, "nurse");
  await probe.close();
  const admin = await signedIn(browser, "admin");
  const nurse = await signedIn(browser, "nurse");
  const nurseId = await userIdOf(admin.page, nurseName);
  try {
    // An address of this run's own, refused to the nurse.
    const screen = `/insurance/claims/${SEED + 7}`;
    expect(canAccess("nurse", screen)).toBe(false);
    const burst = await Promise.all(Array.from({ length: 24 }, () => get(nurse.ctx, screen)));
    expect(burst.map((b) => b.v)).toEqual(Array(24).fill("refused"));
    // Exactly one event: never none, never two. (Whether the others skipped
    // the recording or queued for it is not visible here; see the header.)
    expect(mentioning(await refusalRows(admin.page, nurseId), screen)).toBe(1);
  } finally {
    await admin.ctx.close();
    await nurse.ctx.close();
  }
});

test("GAP-090: a refused action is recorded naming the action, once a minute; a form sent without script by the address it was sent to", async ({ browser }) => {
  const probe = await browser.newPage();
  const nurseName = await loginName(probe, "nurse");
  await probe.close();
  const admin = await signedIn(browser, "admin");
  const nurseId = await userIdOf(admin.page, nurseName);
  const before = await refusalRows(admin.page, nurseId);

  // Two stale administrator forms, sent after this browser signed in as the nurse.
  const stale = await signedIn(browser, "admin");
  const second = await stale.ctx.newPage();
  for (const p of [stale.page, second]) {
    await p.goto("/masters/security");
    // The mode it already has: were the refusal ever to fail, nothing would change.
    await p.getByLabel(/Demo mode/).first().check();
  }
  const switcher = await stale.ctx.newPage();
  await signInAs(switcher, "nurse");
  await switcher.close();
  for (const p of [stale.page, second]) {
    await p.getByRole("button", { name: "Save Sign-in Mode" }).click();
    await expect(p.getByText("Your role does not allow that action.")).toBeVisible();
  }
  await stale.ctx.close();

  // The same form posted as a browser without script posts it: the action id
  // travels in the body (taken from the form's own markup), with no header.
  const html = await (await admin.ctx.request.get("/masters/security")).text();
  const actionId = html.match(/name="\$ACTION_ID_([0-9a-f]+)"/)?.[1];
  expect(actionId, "the sign-in mode form's action id").toBeTruthy();
  const plain = await signedIn(browser, "nurse");
  const posted = await plain.ctx.request.post("/masters/security", {
    multipart: { [`$ACTION_ID_${actionId}`]: "", demoMode: "on" },
    headers: { Origin: new URL(test.info().project.use.baseURL!).origin },
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  expect(posted.status(), "refused with a redirect, not an error").toBeLessThan(400);
  await posted.dispose();
  await plain.ctx.close();

  try {
    const after = await refusalRows(admin.page, nurseId);
    expect(mentioning(after, "saveSecurity") - mentioning(before, "saveSecurity"), "two stale forms: one event").toBe(1);
    const named = after.find((r) => r.includes("saveSecurity"))!;
    expect(named).toContain("Action refused");
    expect(named).toContain(`${nurseName} (Nurse) was refused the action saveSecurity, sent from /masters/security: it is for Administrator`);
    expect(
      mentioning(after, "(not identified) /masters/security") - mentioning(before, "(not identified) /masters/security"),
      "the plain form post: one event by its address"
    ).toBe(1);
    // Demo mode is untouched.
    await admin.page.goto("/masters/security");
    await expect(admin.page.getByText("Currently:")).toContainText("Demo mode");
  } finally {
    await admin.ctx.close();
  }
});

test("GAP-210: for every role, Plan Surgery and Book Appointment open exactly when canAccess says so", async ({ browser }) => {
  const roles: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];
  for (const role of roles) {
    const { ctx, page } = await signedIn(browser, role);
    try {
      for (const path of ["/surgeries/new", "/appointments/new"]) {
        const { v } = await get(ctx, path);
        expect(v, `${role} ${path}`).toBe(canAccess(role, path) ? "allowed" : "refused");
      }
      // Nor is either offered from the lists a role reads.
      if (role === "front_desk" || role === "nurse") {
        await page.goto("/surgeries");
        await pageShown(page);
        await expect(page.locator('a[href^="/surgeries/new"]')).toHaveCount(0);
      }
      if (role === "doctor") {
        await page.goto("/appointments");
        await pageShown(page);
        await expect(page.locator('a[href^="/appointments/new"]')).toHaveCount(0);
      }
    } finally {
      await ctx.close();
    }
  }
});

test("GAP-201: the pharmacy and the insurance desk are not shown billing links they cannot open", async ({ browser }) => {
  const admin = await signedIn(browser, "admin");
  try {
    for (const [role, list, item, label] of [
      ["pharmacy", "/pharmacy", /^\/pharmacy\/\d+$/, "Open Bill"],
      ["insurance", "/insurance", /^\/insurance\/\d+$/, "Open Billing"],
    ] as const) {
      const { ctx, page } = await signedIn(browser, role);
      try {
        await page.goto(list);
        await pageShown(page);
        const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
        const target = hrefs.find((h) => item.test(h));
        expect(target, `an encounter on ${list}`).toBeTruthy();
        await page.goto(target!);
        await pageShown(page);
        await expect(page.locator('a[href^="/billing/"]'), `${role} on ${target}`).toHaveCount(0);
        await expect(page.getByRole("link", { name: label })).toHaveCount(0);
        // The administrator, who opens billing, still has it.
        await admin.page.goto(target!);
        await pageShown(admin.page);
        await expect(admin.page.getByRole("link", { name: label })).toHaveAttribute("href", target!.replace(/^\/\w+\//, "/billing/"));
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await admin.ctx.close();
  }
});

test("GAP-201: the quick view links an upcoming appointment only for roles that open appointments", async ({ browser }) => {
  const desk = await signedIn(browser, "front_desk");
  const billing = await signedIn(browser, "billing");
  try {
    // A patient with an appointment ahead.
    await desk.page.goto("/patients/3");
    // The record's patient header names the patient as the page's h1 (UI-25).
    const heading = desk.page.locator("main").getByRole("heading", { level: 1 }).first();
    await expect(heading).toBeVisible();
    const name = (await heading.innerText()).trim();
    const uhid = (await desk.page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
    let booked = "";
    for (let d = 5; d < 12 && !booked; d++) booked = await bookLatestFreeSlot(desk.page, isoDay(daysFromNow(d)), "1", "3", "Review of reports");
    expect(booked, "an appointment booked ahead").not.toBe("");

    const quickView = async (page: Page) => {
      await page.goto(`/patients?q=${encodeURIComponent(uhid)}`);
      await page.getByRole("button", { name: `Quick view: ${name}` }).first().click();
      const drawer = page.getByRole("dialog");
      await expect(drawer.getByText("Upcoming appointments")).toBeVisible();
      await expect(drawer.getByText("Nothing booked.")).toHaveCount(0);
      return drawer;
    };
    const forDesk = await quickView(desk.page);
    await expect(forDesk.locator(`a[href="/appointments/${booked}"]`)).toHaveCount(1);
    const forBilling = await quickView(billing.page);
    await expect(forBilling.locator('a[href^="/appointments/"]')).toHaveCount(0);
    expect(canAccess("billing", `/appointments/${booked}`)).toBe(false);
  } finally {
    await desk.ctx.close();
    await billing.ctx.close();
  }
});

test("GAP-154: an id beyond the integer range is not found on every id route, never a server error", async ({ browser }) => {
  const big = "99999999999";
  const justOver = "2147483648";
  const byRole: [Role, string[]][] = [
    [
      "front_desk",
      [
        `/patients/${big}`,
        `/patients/${big}/edit`,
        `/patients/${big}/book-opd`,
        `/appointments/${big}`,
        `/beds/${big}`,
        `/follow-ups/${big}`,
        `/admissions/${justOver}/admit`,
      ],
    ],
    ["billing", [`/billing/${big}`, `/insurance/claims/${big}`]],
    ["lab", [`/lab/results/${big}`]],
    ["nurse", [`/nurse/vitals/${big}`, `/nurse/inpatients/${justOver}`]],
    ["doctor", [`/doctor/consult/${big}`, `/doctor/inpatients/${big}`, `/surgeries/${big}`]],
    ["radiology", [`/radiology/report/${big}`]],
    ["pharmacy", [`/pharmacy/${big}`]],
    ["insurance", [`/insurance/${big}`]],
    ["mrd", [`/mrd/${big}`]],
  ];
  const prints = [`/print/bill/${big}`, `/print/lab-report/${big}`, `/print/discharge-summary/${big}`, `/print/prescription/${big}`, `/print/radiology-report/${justOver}`];
  for (const [role, pages] of byRole) {
    const { ctx } = await signedIn(browser, role);
    try {
      for (const path of [...pages, ...prints]) {
        const r = await get(ctx, path);
        expect(r.status, `${role} ${path}`).not.toBe(500);
        // A role that may not print a bill is refused before any id is read (D-10).
        expect(r.v, `${role} ${path}`).toBe(canAccess(role, path) ? "not-found" : "refused");
      }
      for (const id of [big, justOver]) {
        const res = await ctx.request.get(`/api/patients/${id}/summary`, { failOnStatusCode: false });
        expect(res.status(), `${role} summary ${id}`).toBe(404);
        await res.dispose();
      }
    } finally {
      await ctx.close();
    }
  }
  // Ids in search parameters: the page opens as if none was given.
  for (const [role, paths] of [
    ["front_desk", [`/appointments/new?patientId=${big}&followUpId=${big}`, `/emergency/new?patientId=${big}`, `/patients/new?duplicate=${big}`, `/follow-ups?consultantId=${big}`]],
    ["doctor", [`/surgeries/new?patientId=${big}`]],
    ["admin", [`/audit?view=security&user=${big}`, `/audit?user=${big}`]],
  ] as [Role, string[]][]) {
    const { ctx } = await signedIn(browser, role);
    try {
      for (const path of paths) {
        const r = await get(ctx, path);
        expect(r.status, `${role} ${path}`).toBe(200);
        expect(r.v, `${role} ${path}`).toBe("allowed");
      }
    } finally {
      await ctx.close();
    }
  }
});

test("GAP-066: an unbilled visit prints a PROVISIONAL BILL with no bill number; a billed one its FINAL BILL", async ({ browser }) => {
  const billing = await signedIn(browser, "billing");
  const insurance = await signedIn(browser, "insurance");
  const nurse = await signedIn(browser, "nurse");
  try {
    await billing.page.goto("/billing");
    await pageShown(billing.page);
    const open = (await billing.page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).find((h) =>
      /^\/billing\/\d+$/.test(h)
    );
    expect(open, "a visit not billed yet").toBeTruthy();
    const unbilled = open!.replace("/billing/", "/print/bill/");
    // A bill prints for billing and insurance (and the administrator) only
    // (owner decision D-10): a nurse is refused it, with no bill on the page.
    for (const ctx of [billing.ctx, insurance.ctx]) {
      const r = await get(ctx, unbilled);
      expect(r.v).toBe("allowed");
      expect(r.body).toContain("PROVISIONAL BILL");
      expect(r.body).not.toContain("FINAL BILL");
      expect(r.body).not.toMatch(/RFH\/B\/\d{4}\/\d{5}/);
      expect(r.body).toContain("data-provisional-bill");
    }
    const refused = await get(nurse.ctx, unbilled);
    expect(refused.v, "a nurse is refused the bill").toBe("refused");
    expect(refused.body).not.toContain("PROVISIONAL BILL");
    expect(refused.body).not.toContain("data-provisional-bill");

    // The claim screen of an insured visit not billed yet names no bill number
    // either, and opens the provisional bill as such.
    const unbilledIds = (await billing.page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
      .filter((h) => /^\/billing\/\d+$/.test(h))
      .map((h) => h.split("/").pop()!);
    let claimScreen: string | null = null;
    for (const id of [...new Set(unbilledIds)]) {
      // A cash visit has no claim screen (not found); the first insured one does.
      const r = await get(billing.ctx, `/insurance/claims/${id}`);
      if (r.v === "allowed") {
        claimScreen = id;
        expect(r.body).not.toMatch(/RFH\/B\/\d{4}\/\d{5}/);
        break;
      }
    }
    expect(claimScreen, "an insured visit not billed yet").not.toBeNull();
    await billing.page.goto(`/insurance/claims/${claimScreen}`);
    await pageShown(billing.page);
    await expect(billing.page.locator("main")).toContainText("Not billed yet");
    await expect(billing.page.locator("main")).not.toContainText(/RFH\/B\/\d{4}\/\d{5}/);
    await expect(billing.page.getByRole("link", { name: "Open Provisional Bill" })).toHaveAttribute("href", `/print/bill/${claimScreen}`);
    await expect(billing.page.getByRole("link", { name: "Open Final Bill" })).toHaveCount(0);

    await billing.page.goto("/billing/history");
    await pageShown(billing.page);
    const final = (await billing.page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).find((h) =>
      /^\/print\/bill\/\d+$/.test(h)
    );
    expect(final, "a billed visit").toBeTruthy();
    const r = await get(billing.ctx, final!);
    expect(r.v).toBe("allowed");
    expect(r.body).toContain("FINAL BILL");
    expect(r.body).toMatch(/RFH\/B\/\d{4}\/\d{5}/);
    expect(r.body).not.toContain("PROVISIONAL BILL");
    expect(r.body).not.toContain("data-provisional-bill");
  } finally {
    await billing.ctx.close();
    await insurance.ctx.close();
    await nurse.ctx.close();
  }
});

