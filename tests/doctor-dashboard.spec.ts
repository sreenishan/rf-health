import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { LANDING, NAV_BY_ROLE, canAccess, landingFor } from "../src/lib/access";
import { fillRemainingRequired, pageShown, panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";
import { releaseReport } from "./support/lab-release";

/**
 * The doctor's dashboard (/doctor/dashboard; owner approval, 15 Nov 2026).
 *
 *  1. Landing and menu: a doctor lands on it after sign-in, and it heads the
 *     doctor's menu as "Dashboard"; every other role's landing and menu are
 *     unchanged. Billing and the nurse are refused it; the administrator
 *     reads it (every consultant's patients: no consultant link).
 *  2. Each "Today at a glance" count equals the list it opens, for the
 *     doctor's own patients and for all consultants; the scope switch is a
 *     plain link and says which scope is on.
 *  3. A critical value before release names the test and the patient, never
 *     the value; once released it shows, and the result is listed to review.
 *     The consultation left unsigned is listed to sign.
 *  4. A round note a nurse entered on the doctor's behalf is listed to
 *     confirm, and leaves the list once a doctor confirms it on the chart.
 *  5. Schedule items open their own records.
 *  6. The 30-day figures equal Reports & MIS (and the Surgeries list) for the
 *     same dates.
 *  7. No sideways scroll at 390, 768, 1024, 1440 and 1920, in both scopes.
 *
 * WRITES DATA (one patient, one OPD visit, one blood sugar collected, entered
 * past the panic limit and released, one round note entered and confirmed on
 * an open stay): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..");
const DASH = "/doctor/dashboard";
const DEPARTMENT = "General Medicine";
const RBS = "Random Blood Sugar (RBS)";
const num = (s: string | null | undefined) => Number((s ?? "").replace(/[^\d]/g, ""));

/** Today as the hospital's calendar day (the server and these tests run on IST). */
function todayKey(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function openDash(page: Page, scope: "mine" | "all") {
  await page.goto(scope === "all" ? `${DASH}?scope=all` : DASH);
  await pageShown(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
}

const tile = (page: Page, figure: string): Locator => page.locator(`[data-figure="${figure}"]`);
const tileValue = async (page: Page, figure: string) => num(await tile(page, figure).locator("[data-value]").textContent());
const linkCount = async (page: Page, figure: string) => num(await tile(page, figure).textContent());

/** The count on the current chip of a FilterChips nav ("Scheduled 3"). */
async function currentChip(page: Page, nav: string): Promise<number> {
  const text = await page.getByRole("navigation", { name: nav }).locator('a[aria-current="page"]').textContent();
  return num(text?.match(/(\d+)\s*$/)?.[1]);
}

type Glance = Record<string, number>;

async function readGlance(page: Page): Promise<Glance> {
  const out: Glance = {};
  for (const f of ["opd-waiting", "opd-seen", "inpatients", "surgeries-today", "casualty-waiting", "calendar-today", "follow-ups-due"])
    out[f] = await tileValue(page, f);
  out["surgeries-completed-today"] = await linkCount(page, "surgeries-completed-today");
  out["follow-ups-overdue"] = await linkCount(page, "follow-ups-overdue");
  return out;
}

/** What each source list says, for every consultant or for one (by the You marker or the consultant's name). */
async function readSources(page: Page, consultant: { id: string; name: string } | null): Promise<Glance> {
  const out: Glance = {};
  const day = todayKey();

  // The OPD Queue: still to be seen (Waiting, Vitals Done, In Consultation) and seen.
  await page.goto("/doctor");
  await pageShown(page);
  const queue = page.locator('table[aria-label="OPD queue"] tbody tr[role="row"]');
  const statuses: string[] = [];
  for (const row of await queue.all()) {
    if (consultant && (await row.locator("[data-you]").count()) === 0) continue;
    statuses.push(((await row.locator("td").last().textContent()) ?? "").trim());
  }
  const pending = statuses.filter((s) => /^(Waiting|Vitals Done|In Consultation)/.test(s)).length;
  out["opd-waiting"] = pending;
  out["opd-seen"] = statuses.length - pending;

  // Inpatients: one row per open stay.
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const stays = page.locator('table[aria-label="Inpatients"] tr[role="row"]:has(td)');
  out["inpatients"] = consultant ? await stays.filter({ has: page.locator("[data-you]") }).count() : await stays.count();

  // Surgeries: the Scheduled and Completed tabs for today, by the same surgeon filter.
  const surgeon = consultant ? `&surgeon=${consultant.id}` : "";
  await page.goto(`/surgeries?tab=scheduled&from=${day}&to=${day}${surgeon}`);
  await pageShown(page);
  out["surgeries-today"] = await currentChip(page, "Surgery lists");
  await page.goto(`/surgeries?tab=completed&from=${day}&to=${day}${surgeon}`);
  await pageShown(page);
  out["surgeries-completed-today"] = await currentChip(page, "Surgery lists");

  // Casualty: the board's rows still waiting.
  await page.goto("/emergency");
  await pageShown(page);
  let board = page.locator('table[aria-label="Casualty board"] tbody tr[role="row"]').filter({ has: page.locator("[data-waiting]") });
  if (consultant) board = board.filter({ hasText: consultant.name });
  out["casualty-waiting"] = await board.count();

  // Calendar (hospital feedback Step 2: it replaced the appointments): today's events not cancelled, from the
  // Calendar's day view, for the doctor or, for every consultant, across every department (an event counted once).
  const scopes: string[] = [];
  if (consultant) scopes.push(`/calendar?doctor=${consultant.id}&date=${day}`);
  else {
    await page.goto(`/calendar?date=${day}`);
    await pageShown(page);
    const depts = await page
      .locator('#main-content a[href*="dept="]')
      .evaluateAll((as) => as.map((a) => new URL(a.getAttribute("href") ?? "", "http://x").searchParams.get("dept") ?? ""));
    for (const d of [...new Set(depts)].filter(Boolean)) scopes.push(`/calendar?${new URLSearchParams({ dept: d, date: day })}`);
  }
  const events = new Set<string>();
  for (const url of scopes) {
    await page.goto(url);
    await pageShown(page);
    for (const row of await page.locator("li[data-calendar-event]").all()) {
      if ((await row.getByText("Cancelled", { exact: true }).count()) > 0) continue;
      events.add((await row.getAttribute("data-calendar-event")) ?? "");
    }
  }
  out["calendar-today"] = events.size;

  // Follow-ups: due today (the "Due this week" tab narrowed to today), and overdue, by the consultant filter.
  const fc = consultant ? `&consultantId=${consultant.id}` : "";
  await page.goto(`/follow-ups?view=week&from=${day}&to=${day}${fc}`);
  await pageShown(page);
  out["follow-ups-due"] = await currentChip(page, "Follow-up tabs");
  await page.goto(`/follow-ups?view=overdue${fc}`);
  await pageShown(page);
  out["follow-ups-overdue"] = await currentChip(page, "Follow-up tabs");
  return out;
}

/** The doctor login's consultant, as the dashboard names it, and its id (from the surgeries link). */
async function myConsultant(page: Page): Promise<{ id: string; name: string }> {
  await openDash(page, "mine");
  const name = (await page.locator('[data-scope="mine"]').getAttribute("data-consultant")) ?? "";
  const href = (await tile(page, "surgeries-today").getAttribute("href")) ?? "";
  const id = new URL(href, "http://x").searchParams.get("surgeon") ?? "";
  expect(name, "the doctor login is linked to a consultant").not.toBe("");
  expect(id).toMatch(/^\d+$/);
  return { id, name };
}

/* ── 1 · Landing, menu and access (rules: no browser) ───────────────────── */

test("rules: the doctor lands on Dashboard, the first item of the doctor's menu; no other role's landing or menu changes", () => {
  expect(landingFor("doctor")).toBe(DASH);
  expect(NAV_BY_ROLE.doctor[0]).toEqual({ href: DASH, label: "Dashboard", icon: "LayoutDashboard" });
  // OPD Queue stays in the menu, right after it.
  expect(NAV_BY_ROLE.doctor[1]).toEqual({ href: "/doctor", label: "OPD Queue", icon: "ClipboardList" });
  expect(LANDING).toEqual({
    front_desk: "/opd",
    doctor: DASH,
    nurse: "/nurse",
    billing: "/billing",
    lab: "/lab",
    radiology: "/radiology",
    pharmacy: "/pharmacy",
    insurance: "/insurance",
    mrd: "/mrd",
    admin: "/dashboard",
    // Specialty EMR Phase 3 (migration 0021): the refractionist lands on the Refraction Queue.
    refractionist: "/refraction",
  });
  // Every other role's menu starts where it lands, as before; none of them is given this screen.
  for (const role of Object.keys(NAV_BY_ROLE).filter((r) => r !== "doctor")) {
    expect(NAV_BY_ROLE[role].some((i) => i.href === DASH), role).toBe(false);
  }
  expect(NAV_BY_ROLE.admin[0].href).toBe("/dashboard");
  // Who opens it: the doctor, and the administrator (who reads every screen); nobody else.
  for (const role of Object.keys(NAV_BY_ROLE)) expect(canAccess(role, DASH), role).toBe(role === "doctor" || role === "admin");
  // The administrator's dashboard stays closed to a doctor.
  expect(canAccess("doctor", "/dashboard")).toBe(false);
});

test("rules: the page checks access first and writes nothing", () => {
  const page = fs.readFileSync(path.join(REPO, "src/app/(app)/doctor/dashboard/page.tsx"), "utf8");
  expect(page).toMatch(/const user = await requirePageAccess\(\);/);
  expect(page).toContain('export const dynamic = "force-dynamic";');
  // No form, no server action: confirming, signing and the rest stay on their own screens.
  for (const src of [page, fs.readFileSync(path.join(REPO, "src/app/(app)/doctor/_components/dashboard-ui.tsx"), "utf8")]) {
    expect(src).not.toMatch(/<form\b|formAction|"use server"|@\/app\/actions\//);
  }
});

test("a doctor signs in to the dashboard, the first item of the menu", async ({ page }) => {
  await signInAs(page, "doctor");
  expect(new URL(page.url()).pathname).toBe(DASH);
  await pageShown(page);
  const item = page.locator(`nav a[href="${DASH}"]`).first();
  await expect(item).toHaveText(/Dashboard/);
  await expect(item).toHaveAttribute("aria-current", "page");
  // The menu's order: Dashboard, then OPD Queue.
  const hrefs = await page.locator('nav a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const di = hrefs.indexOf(DASH);
  const qi = hrefs.indexOf("/doctor");
  expect(di).toBeGreaterThanOrEqual(0);
  expect(qi).toBeGreaterThan(di);
  for (const h of ["Today at a glance", "Needs my action", "My schedule", "My 30-day figures"])
    await expect(page.getByRole("heading", { name: h, level: 2, exact: true })).toBeVisible();
});

test("billing and the nurse are refused the dashboard; the administrator reads every consultant's", async ({ page }) => {
  for (const role of ["billing", "nurse"] as const) {
    await signInAs(page, role);
    await page.goto(DASH);
    await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
    await expect(page.locator("[data-figure]")).toHaveCount(0);
  }
  await signInAs(page, "admin");
  await page.goto(DASH);
  await pageShown(page);
  await expect(page.locator('[data-scope="all"]')).toContainText("not linked to a consultant");
  await expect(page.getByRole("navigation", { name: "Whose patients" })).toHaveCount(0);
  // ?scope=mine or anything else changes nothing for a login with no consultant.
  await page.goto(`${DASH}?scope=mine`);
  await expect(page.locator('[data-scope="all"]')).toBeVisible();
});

/* ── 2 · Today at a glance against the source lists ─────────────────────── */

test("the scope switch is a plain link and says which scope is on", async ({ page }) => {
  await signInAs(page, "doctor");
  await openDash(page, "mine");
  const nav = page.getByRole("navigation", { name: "Whose patients" });
  await expect(nav.getByRole("link", { name: "My patients" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "All consultants" })).toHaveAttribute("href", `${DASH}?scope=all`);
  await expect(page.locator('[data-scope="mine"]')).toContainText("your patients");
  await nav.getByRole("link", { name: "All consultants" }).click();
  await page.waitForURL((u) => u.pathname === DASH && u.searchParams.get("scope") === "all");
  await expect(page.getByRole("navigation", { name: "Whose patients" }).getByRole("link", { name: "All consultants" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-scope="all"]')).toContainText("every consultant");
  await expect(page.getByRole("heading", { name: "Needs action", level: 2, exact: true })).toBeVisible();
  // No patient identifier in any link the page builds into its own address.
  for (const href of await page.locator(`a[href^="${DASH}"]`).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
    expect(href).toMatch(/^\/doctor\/dashboard(\?scope=all)?$/);
});

for (const scope of ["mine", "all"] as const) {
  test(`today at a glance (${scope}): each count equals the list it opens`, async ({ page }) => {
    await signInAs(page, "doctor");
    const me = await myConsultant(page);
    await openDash(page, scope);
    const shown = await readGlance(page);
    // Each count is a link to its list.
    for (const f of Object.keys(shown)) await expect(tile(page, f)).toHaveAttribute("href", /^\//);
    const listed = await readSources(page, scope === "mine" ? me : null);
    expect(shown).toEqual(listed);
  });
}

/* ── 3 · Results: nothing before release ────────────────────────────────── */

let patient: Registered | undefined;
let orderId = "";
let encounterId = "";

test("a critical value before release names the test and patient, never the value; after release it is listed to review", async ({ page }) => {
  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Kalaiselvi Murugan ${RUN}`,
    age: "61",
    sex: "Female",
    phone: `95${RUN}`,
    address: "No. 18, Kamarajar Salai, Madurai 625009",
  });
  await signInAs(page, "doctor");
  const me = await myConsultant(page);
  await signInAs(page, "front_desk");
  await bookWalkIn(page, patient.id, DEPARTMENT, me.name);

  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));

  // Opened and not signed: listed to sign, opening the consultation.
  await openDash(page, "mine");
  const consult = page.locator(`[data-item="consult-${encounterId}"]`);
  await expect(consult).toHaveAttribute("href", `/doctor/consult/${encounterId}`);
  await expect(consult).toContainText(patient.uhid);

  await signInAs(page, "lab");
  const toCollect = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  await toCollect.getByRole("button", { name: "Collect" }).click();
  await expect(page.getByText("Sample collected.").first()).toBeVisible();
  await page.goto("/lab/results");
  const bench = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  orderId = ((await bench.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "").match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
  expect(orderId).not.toBe("");
  await page.goto(`/lab/results/${orderId}`);
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  // 37 mg/dL: past the panic limit, so critical.
  await entry.locator('input[name="v_0"]').fill("37");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();

  // Before release: the alert names the test and the patient, and no value, in both scopes.
  await signInAs(page, "doctor");
  for (const scope of ["mine", "all"] as const) {
    await openDash(page, scope);
    const critical = page.locator(`[data-item="critical-${orderId}"]`);
    await expect(critical).toContainText(RBS);
    await expect(critical).toContainText(patient.uhid);
    await expect(critical).toContainText("awaiting release");
    // The value as the lab writes it ("Blood Glucose, Random 37 mg/dL"), not a bare "37" a UHID or time may hold.
    await expect(critical).not.toContainText(/Glucose[^·]*\b37\b|\b37 mg\/dL/);
    await expect(critical.locator(".text-critical")).toHaveCount(0);
    // Nowhere else on the page either, and not yet a result to review.
    expect(await page.locator("main").innerText()).not.toMatch(/Blood Glucose, Random\s*37/);
    await expect(page.locator(`[data-item="lab-${orderId}"]`)).toHaveCount(0);
  }

  // Released: the value shows, and the result is listed to review, opening the patient's investigations.
  await signInAs(page, "lab");
  await page.goto(`/lab/results/${orderId}`);
  await releaseReport(page);
  await page.waitForURL(/\/print\/lab-report\//);
  await signInAs(page, "doctor");
  await openDash(page, "mine");
  await expect(page.locator(`[data-item="critical-${orderId}"]`)).toContainText("37");
  const review = page.locator(`[data-item="lab-${orderId}"]`);
  await expect(review).toContainText(RBS);
  await expect(review).toContainText("1 critical");
  await expect(review).toHaveAttribute("href", `/patients/${patient.id}?tab=investigations`);
  await review.click();
  await page.waitForURL((u) => u.pathname === `/patients/${patient!.id}`);
  await pageShown(page);
});

/* ── 4 · Round notes awaiting confirmation ──────────────────────────────── */

test("a round note a nurse entered is listed to confirm, and leaves the list once confirmed", async ({ page }) => {
  await signInAs(page, "doctor");
  // An open stay under this doctor's consultant (the seeded ward has them), else any open stay.
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const stays = page.locator('table[aria-label="Inpatients"] tr[role="row"]:has(td)');
  const mine = stays.filter({ has: page.locator("[data-you]") });
  const row = (await mine.count()) > 0 ? mine.first() : stays.first();
  // The seeded ward always has open stays; none at all is a broken environment, not a reason to skip.
  expect(await stays.count(), "an open stay to write a round note on").toBeGreaterThan(0);
  const ownStay = (await mine.count()) > 0;
  const chart = (await row.getByRole("link", { name: "Open Chart" }).getAttribute("href")) ?? "";
  const admissionId = chart.match(/\/doctor\/inpatients\/(\d+)$/)?.[1] ?? "";
  expect(admissionId).not.toBe("");

  await signInAs(page, "nurse");
  await page.goto(`/nurse/inpatients/${admissionId}`);
  await pageShown(page);
  const text = `Dashboard check: plan dictated on the round. Ref ${RUN}.`;
  const round = page.locator("#round-form form");
  await round.locator('textarea[name^="f_"]').first().fill(text);
  await fillRemainingRequired(round, text);
  await round.getByRole("button", { name: "Save Round Note" }).click();
  await expect(page.getByText("Round note saved. It awaits a doctor's confirmation.").first()).toBeVisible();
  const entry = panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]').filter({ hasText: text });
  const noteId = (await entry.getAttribute("data-note-id")) ?? "";
  expect(noteId).toMatch(/^\d+$/);

  await signInAs(page, "doctor");
  for (const scope of ownStay ? (["mine", "all"] as const) : (["all"] as const)) {
    await openDash(page, scope);
    const item = page.locator(`[data-item="note-${noteId}"]`);
    await expect(item, `${scope}: the note is listed to confirm`).toHaveCount(1);
    await expect(item).toHaveAttribute("href", `/doctor/inpatients/${admissionId}?notes=round`);
    await expect(item).toContainText("Awaiting confirmation");
  }

  // Confirmed on the chart (the dashboard has no button of its own), then gone from the list.
  await page.locator(`[data-item="note-${noteId}"]`).click();
  await page.waitForURL((u) => u.pathname === `/doctor/inpatients/${admissionId}`);
  await page.locator(`li[data-note-id="${noteId}"]`).getByRole("button", { name: "Confirm Note" }).click();
  await expect(page.getByText("Round note confirmed and signed.").first()).toBeVisible();
  for (const scope of ["mine", "all"] as const) {
    await openDash(page, scope);
    await expect(page.locator(`[data-item="note-${noteId}"]`)).toHaveCount(0);
  }
});

/* ── 5 · Schedule items open their own records ──────────────────────────── */

test("schedule items open the right record", async ({ page }) => {
  await signInAs(page, "doctor");
  let opened = 0;
  for (const scope of ["mine", "all"] as const) {
    await openDash(page, scope);
    for (const [kind, pattern] of [
      ["calendar-event", /^\/calendar\/(\d+)$/],
      ["surgery", /^\/surgeries\/(\d+)$/],
      ["follow-up", /^\/follow-ups\/(\d+)$/],
    ] as const) {
      const item = page.locator(`[data-item^="${kind}-"]`).first();
      if ((await item.count()) === 0) continue;
      const id = ((await item.getAttribute("data-item")) ?? "").slice(kind.length + 1);
      const href = (await item.getAttribute("href")) ?? "";
      expect(href.match(pattern)?.[1], `${scope} ${kind}: the link names its own record`).toBe(id);
      // The patient the item names (its UHID) is on the record it opens.
      const uhid = ((await item.textContent()) ?? "").match(/RFH\/\d{4}\/\d{5}/)?.[0] ?? "";
      await item.click();
      await page.waitForURL((u) => pattern.test(u.pathname));
      await pageShown(page);
      if (uhid) await expect(page.locator("main")).toContainText(uhid);
      opened++;
      await openDash(page, scope);
    }
  }
  test.info().annotations.push({ type: "schedule", description: `${opened} schedule items opened` });
});

/* ── 6 · The 30-day figures against Reports & MIS ───────────────────────── */

async function figures(page: Page) {
  const out: Record<string, number> = {};
  for (const f of ["seen-30", "admissions-30", "discharges-30", "surgeries-30"]) {
    out[f] = await tileValue(page, f);
    // The daily line adds up to the tile.
    const svg = tile(page, f).locator("svg[aria-label]");
    const spark = (await svg.count()) > 0 ? await svg.getAttribute("aria-label") : null;
    if (spark) {
      const points = spark.split(":").pop()!.split(",").map((s) => Number(s.trim()));
      expect(points, `${f}: one point a day`).toHaveLength(30);
      expect(points.reduce((a, b) => a + b, 0), `${f}: the daily line adds up to the tile`).toBe(out[f]);
    }
  }
  return out;
}

test("the 30-day figures equal Reports & MIS and the Surgeries list for the same dates", async ({ page }) => {
  await signInAs(page, "doctor");
  const me = await myConsultant(page);
  await openDash(page, "mine");
  const mine = await figures(page);
  const surgeriesHref = (await tile(page, "surgeries-30").getAttribute("href")) ?? "";
  const u = new URL(surgeriesHref, "http://x");
  const from = u.searchParams.get("from") ?? "";
  const to = u.searchParams.get("to") ?? "";
  expect(to).toBe(todayKey());
  expect(u.searchParams.get("surgeon")).toBe(me.id);
  // The doctor opens no Reports & MIS: those three tiles are not links for a doctor.
  for (const f of ["seen-30", "admissions-30", "discharges-30"]) expect(await tile(page, f).getAttribute("href")).toBeNull();
  await page.goto(surgeriesHref);
  await pageShown(page);
  expect(await currentChip(page, "Surgery lists"), "my surgeries completed").toBe(mine["surgeries-30"]);

  await openDash(page, "all");
  const all = await figures(page);
  await page.goto(`/surgeries?tab=completed&from=${from}&to=${to}`);
  await pageShown(page);
  expect(await currentChip(page, "Surgery lists"), "all surgeries completed").toBe(all["surgeries-30"]);

  // Reports & MIS for the same dates (the administrator's screen), and the administrator's dashboard.
  await signInAs(page, "admin");
  await page.goto(`/reports?from=${from}&to=${to}`);
  await pageShown(page);
  const opd = page.locator("section").filter({ has: page.getByRole("heading", { name: "OPD Activity", exact: true }) }).last();
  expect(num((await opd.locator("header").textContent())?.match(/(\d+)\s*Visits/)?.[1]), "OPD visits").toBe(all["seen-30"]);
  // Mine: Reports' own "By consultant" row for this consultant (none: 0).
  const byConsultant = opd.getByRole("row").filter({ hasText: me.name });
  const mineSeen = (await byConsultant.count()) > 0 ? num((await byConsultant.first().locator("td").nth(1).textContent()) ?? "") : 0;
  expect(mineSeen, "patients seen by this consultant").toBe(mine["seen-30"]);
  const census = await page.locator("section").filter({ has: page.getByRole("heading", { name: "Census & Occupancy", exact: true }) }).last().textContent();
  const movement = census?.match(/(\d+) in · (\d+) out/);
  expect(num(movement?.[1]), "admissions").toBe(all["admissions-30"]);
  expect(num(movement?.[2]), "discharges").toBe(all["discharges-30"]);
  // Mine is part of all: no screen counts admissions or discharges per consultant, so this is the
  // independent bound (each daily line adds up to its own tile, checked above).
  for (const f of ["seen-30", "admissions-30", "discharges-30", "surgeries-30"])
    expect(mine[f], `${f}: mine within all`).toBeLessThanOrEqual(all[f]);

  await page.goto(`/dashboard?from=${from}&to=${to}`);
  await pageShown(page);
  expect(await tileValue(page, "surgeries-completed"), "the administrator's dashboard: surgeries completed").toBe(all["surgeries-30"]);
  // The administrator reads the doctor's dashboard as every consultant's, and its tiles open Reports.
  await page.goto(DASH);
  await pageShown(page);
  expect(await figures(page)).toEqual(all);
  await expect(tile(page, "seen-30")).toHaveAttribute("href", `/reports?from=${from}&to=${to}`);
});

/* ── 7 · No sideways scroll ─────────────────────────────────────────────── */

test("no page-level horizontal scroll at 390, 768, 1024, 1440 and 1920, in both scopes", async ({ page }) => {
  await signInAs(page, "doctor");
  for (const width of [390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const scope of ["mine", "all"] as const) {
      await openDash(page, scope);
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll, `${width}px, ${scope}: no sideways scroll`).toBeLessThanOrEqual(client);
    }
  }
});

