import { expect, test, type Page } from "@playwright/test";
import { pickProfile } from "./support/ui";

/**
 * Layout guard: every screen, at a desktop and a phone width.
 *
 * Read-only. It only GETs pages (no form is submitted, no action runs), so it
 * is safe against a database mid-walkthrough and never needs a reset after.
 *
 * Each route is checked for:
 *   - a successful response,
 *   - no horizontal page overflow (tables may scroll inside their panel, the
 *     page itself may not),
 *   - no uncaught page errors or console errors,
 *   - no em dashes in anything a user can read (text, options, placeholders,
 *     tooltips, accessible names). Empty cells use an en dash (–) instead.
 *
 * Record IDs change on every demo reset, so detail routes are not hardcoded:
 * `discover()` follows the links the list screens actually render, one level
 * deep, and each detail test takes the first link matching its shape.
 */

const LIST_ROUTES = [
  "/dashboard",
  // The minimal dashboards (24 Nov 2026): each tab is its own page; the administrator reads the doctor's too.
  "/dashboard?tab=analytics",
  "/doctor/dashboard",
  "/doctor/dashboard?tab=analytics",
  "/patients",
  "/patients/new",
  // Feedback Step 2 (17 Nov 2026): the Calendar replaced the appointment book;
  // /appointments now only redirects here.
  "/calendar",
  "/calendar?view=week",
  "/calendar/new",
  "/follow-ups",
  "/emergency",
  "/emergency/new",
  "/opd",
  "/admissions",
  "/beds",
  "/surgeries",
  "/doctor",
  "/doctor/inpatients",
  "/nurse",
  "/nurse/inpatients",
  "/billing",
  "/billing/history",
  // Billing payments (24 Nov 2026): the payments worklist, discount approvals and the day's collections.
  "/billing/payments",
  "/billing/discounts",
  "/billing/collections",
  "/lab",
  "/lab/results",
  "/lab/reports",
  "/radiology",
  "/radiology/reports",
  "/pharmacy",
  "/pharmacy/stock",
  "/pharmacy/indents",
  "/insurance",
  "/insurance/claims",
  "/mrd",
  "/mrd/records",
  "/reports",
  "/masters",
  "/masters/services",
  "/masters/wards",
  "/masters/beds",
  "/masters/specialties",
  "/masters/consultants",
  "/masters/drugs",
  "/masters/payers",
  "/masters/icd",
  "/masters/users",
  "/masters/security",
  // Steps 3 to 5 (PRs #43 to #50): summaries, medicine requests, ward stock and
  // the administration modules, each read by the administrator.
  "/summaries",
  "/medicine-requests",
  "/ward-stock",
  "/pharmacy/requests",
  "/masters/departments",
  "/masters/leave-types",
  "/staff",
  "/staff/new",
  "/staff/reporting",
  "/staff/approval-limits",
  "/module-access",
  "/assets",
  "/assets/new",
  "/assets/transfers",
  "/inventory-overview",
  "/staff-leave",
  "/staff-leave/balances",
  "/staff-requests",
  "/payroll",
  "/payroll/structures",
  // 0033 (owner, 29 Nov 2026): the administrator's read-only Roles & Permissions matrix.
  "/roles-permissions",
  "/leave",
  "/leave/approvals",
  "/leave/calendar",
  "/requests",
  "/requests/approvals",
  // Maintenance (0033, 29 Nov 2026): the team's dashboard and plans, and every login's Report a Fault.
  "/maintenance",
  "/maintenance/plans",
  "/maintenance/plans/new",
  "/report-fault",
  "/audit",
  "/audit?view=security",
  "/account",
];

/** Detail screens, by URL shape. Resolved to a real record at run time. */
const DETAIL_SHAPES = [
  /^\/patients\/\d+$/,
  /^\/patients\/\d+\/book-opd$/,
  /^\/calendar\/\d+$/,
  /^\/summaries\/\d+$/,
  /^\/staff\/\d+$/,
  /^\/assets\/\d+$/,
  /^\/maintenance\/tickets\/\d+$/,
  /^\/maintenance\/plans\/\d+$/,
  /^\/admissions\/\d+\/admit$/,
  /^\/beds\/\d+$/,
  /^\/surgeries\/\d+$/,
  /^\/doctor\/consult\/\d+$/,
  /^\/doctor\/inpatients\/\d+$/,
  /^\/nurse\/vitals\/\d+$/,
  /^\/nurse\/inpatients\/\d+$/,
  /^\/billing\/\d+$/,
  /^\/billing\/payments\/\d+$/,
  /^\/lab\/results\/\d+$/,
  /^\/radiology\/report\/\d+$/,
  /^\/pharmacy\/\d+$/,
  /^\/insurance\/\d+$/,
  /^\/insurance\/claims\/\d+$/,
  /^\/mrd\/\d+$/,
  /^\/print\/bill\/\d+$/,
  /^\/print\/receipt\/\d+$/,
  /^\/print\/refund\/\d+$/,
  /^\/print\/prescription\/\d+$/,
  /^\/print\/discharge-summary\/\d+$/,
  /^\/print\/lab-report\/\d+$/,
  /^\/print\/radiology-report\/\d+$/,
];

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const;

const EM_DASH = "—";

/** Signs in as the administrator, who reads every screen. */
async function signIn(page: Page, card: RegExp = /, Administrator$/) {
  await page.goto("/login");
  // Demo logins sit under the role chips since the login redesign (#39).
  await pickProfile(page, card);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/**
 * Screens checked as the role that works on them: the administrator reads
 * clinical screens with none of their forms (owner decision D-09) and does not
 * open the casualty intake at all, so their forms are laid out only for that
 * role. Every other screen is checked as the administrator.
 */
const CHECKED_AS: { pattern: RegExp; card: RegExp }[] = [
  { pattern: /^\/emergency\/new$/, card: /, Front Desk$/ },
  { pattern: /^\/doctor(\/|$)/, card: /, Doctor$/ },
  { pattern: /^\/surgeries\/\d+$/, card: /, Doctor$/ },
  { pattern: /^\/nurse(\/|$)/, card: /, Nurse$/ },
  { pattern: /^\/lab(\/|$)/, card: /, Laboratory$/ },
  { pattern: /^\/radiology(\/|$)/, card: /, Radiology$/ },
  { pattern: /^\/pharmacy\/\d+$/, card: /, Pharmacy$/ },
  { pattern: /^\/mrd\/\d+$/, card: /, Medical Records$/ },
  { pattern: /^\/billing\/\d+$/, card: /, Billing$/ },
  // A visit's payments: its forms are billing's (and the front desk's); the administrator reads it only.
  { pattern: /^\/billing\/payments\/\d+$/, card: /, Billing$/ },
];

/**
 * The administrator's read-only variants of the clinical screens (D-09): the
 * Read only notice, the placeholder panels and the narrower tables. Checked as
 * the administrator alongside the role pass above. `notice`: the screen says
 * Read only at the top.
 */
const ADMIN_READ_ONLY: { route: string | RegExp; notice: boolean }[] = [
  { route: "/lab", notice: true },
  { route: "/radiology", notice: true },
  { route: /^\/doctor\/consult\/\d+$/, notice: true },
  { route: /^\/doctor\/inpatients\/\d+$/, notice: true },
  { route: /^\/nurse\/vitals\/\d+$/, notice: true },
  { route: /^\/nurse\/inpatients\/\d+$/, notice: true },
  { route: /^\/lab\/results\/\d+$/, notice: true },
  { route: /^\/radiology\/report\/\d+$/, notice: true },
  { route: /^\/pharmacy\/\d+$/, notice: true },
  { route: /^\/mrd\/\d+$/, notice: true },
  { route: /^\/surgeries\/\d+$/, notice: false },
  { route: /^\/billing\/\d+$/, notice: false },
];

/** Every same-origin path rendered as a link on the page, without query strings. */
async function linksOn(page: Page): Promise<string[]> {
  return page.$$eval("a[href^='/']", (as) =>
    as.map((a) => (a.getAttribute("href") ?? "").split("?")[0].split("#")[0])
  );
}

let discovered: string[] | null = null;

async function discover(page: Page): Promise<string[]> {
  if (discovered) return discovered;
  const found = new Set<string>();
  for (const route of LIST_ROUTES) {
    await page.goto(route);
    for (const href of await linksOn(page)) found.add(href);
  }
  // One level deeper: some documents are only linked from a record screen.
  const firstLevel = [...found].filter((h) => DETAIL_SHAPES.some((s) => s.test(h)));
  const seenShape = new Set<string>();
  for (const href of firstLevel) {
    const shape = href.replace(/\d+/g, ":id");
    if (seenShape.has(shape) || href.startsWith("/print/")) continue;
    seenShape.add(shape);
    await page.goto(href);
    for (const h of await linksOn(page)) found.add(h);
  }
  discovered = [...found];
  return discovered;
}

/**
 * A link of the given shape, if the app renders one. The discharge summary is
 * only linked straight after discharging a patient, so it is probed instead:
 * it shares the encounter id of the final bill, and billed inpatient
 * encounters (unlike outpatient ones) have one.
 */
async function resolveDetail(page: Page, shape: RegExp): Promise<string | undefined> {
  const links = await discover(page);
  const direct = links.find((h) => shape.test(h));
  if (direct) return direct;
  if (shape.source.includes("discharge-summary")) {
    const bills = [...new Set(links.filter((h) => /^\/print\/bill\/\d+$/.test(h)))];
    for (const bill of bills) {
      const candidate = bill.replace("/print/bill/", "/print/discharge-summary/");
      // From the page, with its own cookies (page.request leaves the Secure
      // session cookie out on http://127.0.0.1); a redirect (to /login or
      // /account) is not a page.
      const ok = await page.evaluate((u) => fetch(u, { redirect: "manual" }).then((r) => r.ok), candidate);
      if (ok) return candidate;
    }
  }
  return undefined;
}

/** Everything a user can read or a screen reader announces. */
async function readableText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bits: string[] = [document.title, document.body.innerText];
    document.querySelectorAll("option").forEach((o) => bits.push(o.textContent ?? ""));
    for (const attr of ["placeholder", "title", "aria-label"]) {
      document.querySelectorAll(`[${attr}]`).forEach((e) => bits.push(e.getAttribute(attr) ?? ""));
    }
    return bits;
  });
}

async function checkRoute(page: Page, path: string, asAdministrator = false) {
  const as = asAdministrator ? undefined : CHECKED_AS.find((c) => c.pattern.test(path.split("?")[0]));
  if (as) await signIn(page, as.card);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });

  const response = await page.goto(path);
  expect(response?.status(), `${path} responds`).toBeLessThan(400);
  await page.waitForLoadState("networkidle");

  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${path} has no horizontal page overflow`).toBeLessThanOrEqual(clientWidth + 1);

  const dashed = (await readableText(page))
    .flatMap((s) => s.split("\n"))
    .filter((line) => line.includes(EM_DASH))
    .map((line) => line.trim().slice(0, 120));
  expect([...new Set(dashed)], `${path} contains no em dashes`).toEqual([]);

  expect(errors, `${path} logs no errors`).toEqual([]);
}

for (const vp of VIEWPORTS) {
  test.describe(`layout @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ page }) => {
      await signIn(page);
    });

    test("login page", async ({ page, context }) => {
      await context.clearCookies();
      await checkRoute(page, "/login");
    });

    for (const route of LIST_ROUTES) {
      test(route, async ({ page }) => {
        await checkRoute(page, route);
      });
    }

    for (const shape of DETAIL_SHAPES) {
      const label = shape.source.replace(/\\\/|\^|\$/g, (m) => (m === "\\/" ? "/" : "")).replace(/\\d\+/g, ":id");
      test(label, async ({ page }) => {
        const href = await resolveDetail(page, shape);
        test.skip(!href, `no ${label} link is reachable in the current demo data`);
        await checkRoute(page, href!);
      });
    }

    // The patient record's tabs are one route with ?tab=, so they are checked
    // against whichever patient record the app links to first.
    for (const tabName of ["visits", "prescriptions", "investigations", "documents", "history"]) {
      test(`/patients/:id?tab=${tabName}`, async ({ page }) => {
        const href = await resolveDetail(page, /^\/patients\/\d+$/);
        test.skip(!href, "no patient record is linked in the current demo data");
        await checkRoute(page, `${href}?tab=${tabName}`);
      });
    }

    for (const { route, notice } of ADMIN_READ_ONLY) {
      const label =
        typeof route === "string"
          ? route
          : route.source.replace(/\\\/|\^|\$/g, (m) => (m === "\\/" ? "/" : "")).replace(/\\d\+/g, ":id");
      test(`${label} as the administrator (read only)`, async ({ page }) => {
        const href = typeof route === "string" ? route : await resolveDetail(page, route);
        test.skip(!href, `no ${label} link is reachable in the current demo data`);
        await checkRoute(page, href!, true);
        if (notice) await expect(page.locator("[data-read-only-notice]"), `${href} says Read only`).toBeVisible();
      });
    }

    test("/patients/:id/edit", async ({ page }) => {
      const href = await resolveDetail(page, /^\/patients\/\d+$/);
      test.skip(!href, "no patient record is linked in the current demo data");
      await checkRoute(page, `${href}/edit`);
    });
  });
}

/**
 * D-37 (owner-approved D1-a): PageHeader lets its actions wrap under the
 * title, so a wide toolbar never squeezes the title to nothing. Checked at the
 * two laptop widths where the toolbar-heavy headers used to collide.
 */
// The Calendar replaced the appointment book (feedback Step 2); its Day and Week
// views carry the same toolbar-heavy header.
const D1A_ROUTES = ["/calendar", "/calendar?view=week", "/reports"];

for (const vp of [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
] as const) {
  test.describe(`PageHeader title keeps its width @ ${vp.width}px (D1-a)`, () => {
    test.use({ viewport: vp });

    test.beforeEach(async ({ page }) => {
      await signIn(page);
    });

    for (const route of D1A_ROUTES) {
      test(route, async ({ page }) => {
        const response = await page.goto(route);
        expect(response?.status(), `${route} responds`).toBeLessThan(400);
        const h1 = page.getByRole("heading", { level: 1 }).first();
        await expect(h1).toBeVisible();
        const box = await h1.boundingBox();
        expect(box?.width ?? 0, `${route}: the title is at least 200px wide`).toBeGreaterThanOrEqual(200);
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth, `${route} has no horizontal page overflow`).toBeLessThanOrEqual(clientWidth + 1);
      });
    }
  });
}
