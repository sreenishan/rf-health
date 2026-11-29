import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, SELF_SERVICE_NAV, MODULE_NAV, canAccess, landingFor, navFor } from "../src/lib/access";
import { QUICK_ACCESS_NOTE, quickAccessItems } from "../src/lib/quick-access";
import { clockDate, clockDayKey, clockTime } from "../src/lib/clock";

/**
 * The minimal dashboards (owner request, 24 Nov 2026), in the source: no
 * browser, no server, no database.
 *
 *  1. The banner's clock prints hospital time (IST) the same way on any
 *     machine, so the server render and the first browser render match; the
 *     client clock starts from the server's instant and drops its seconds
 *     under reduced motion.
 *  2. Quick access offers only what the login's menu lists and canAccess
 *     opens, never the dashboard it sits on, and has a line for every screen
 *     of every menu.
 *  3. Both dashboards keep their safety items: the doctor's strip names the
 *     five lists of Needs my action, the administrator's strip is Needs
 *     Attention's rows; both stay read only, and the tab is ?tab=analytics.
 *  4. Recent activity never reads a lab value or flag, and opens the
 *     patient's record (which every signed-in role may open).
 */

const REPO = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8");
/** Source without comments, for rules about code. */
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const DOCTOR = "src/app/(app)/doctor/dashboard/page.tsx";
const ADMIN = "src/app/(app)/dashboard/page.tsx";
const KIT = "src/components/dashboard-kit.tsx";
const CLOCK = "src/components/live-clock.tsx";
const ACTIVITY = "src/lib/recent-activity.ts";

/* ── 1 · The clock ───────────────────────────────────────────────────────── */

test("the clock prints IST, to the second, in the app's time and date formats", () => {
  // 09:37:04 UTC is 3:07:04 pm in India.
  const d = new Date("2026-11-24T09:37:04Z");
  expect(clockTime(d)).toBe("3:07:04 pm");
  expect(clockTime(d, false)).toBe("3:07 pm");
  expect(clockDate(d)).toBe("Tuesday, 24 Nov 2026");
  expect(clockDayKey(d)).toBe("2026-11-24");
  // Midnight IST is 18:30 UTC the day before: the date turns with the hospital's day.
  const midnight = new Date("2026-11-24T18:30:00Z");
  expect(clockTime(midnight)).toBe("12:00:00 am");
  expect(clockDate(midnight)).toBe("Wednesday, 25 Nov 2026");
  expect(clockDayKey(midnight)).toBe("2026-11-25");
  expect(clockTime(new Date("2026-11-24T06:30:09Z"))).toBe("12:00:09 pm");
  expect(clockTime(new Date("2026-11-24T18:29:59Z"))).toBe("11:59:59 pm");
  // Year end, and a single-digit day keeps two digits as fmtDate does.
  expect(clockDate(new Date("2026-12-31T18:30:00Z"))).toBe("Friday, 01 Jan 2027");
});

test("the clock is hydration-safe and calm under reduced motion", () => {
  const src = code(CLOCK);
  expect(src).toMatch(/^\s*"use client";/);
  // The first render is the server's instant; the browser's own time only after mount.
  expect(src).toContain("React.useState(initial)");
  expect(src.indexOf("Date.now()")).toBeGreaterThan(src.indexOf("React.useEffect("));
  // No Intl or toLocale*: those differ between the server's ICU and the browser's.
  expect(src).not.toMatch(/Intl\.|toLocale/);
  expect(code("src/lib/clock.ts")).not.toMatch(/Intl\.|toLocale/);
  expect(src).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
  expect(src).toContain("clockTime(d, !reduced)");
  // Not a live region: the time is not read out every second.
  expect(src).not.toMatch(/aria-live|role="timer"|role="status"/);
  // The banner gives it the page's instant.
  expect(code(KIT)).toContain("<LiveClock initial={now.getTime()}");
});

/* ── 2 · Quick access ────────────────────────────────────────────────────── */

test("Quick access offers the login's menu, only what canAccess opens, and never its own dashboard", () => {
  for (const role of Object.keys(NAV_BY_ROLE)) {
    const landing = landingFor(role);
    const items = quickAccessItems(role, [], [landing]);
    const menu = navFor(role).map((i) => i.href);
    expect(items.map((i) => i.href), role).toEqual(menu.filter((h) => h !== landing && canAccess(role, h)));
    for (const i of items) {
      expect(canAccess(role, i.href), `${role}: ${i.href}`).toBe(true);
      expect(i.note, `${role}: ${i.href} has a line`).not.toBe("");
    }
    expect(items.some((i) => i.href === landing), `${role}: not its own landing`).toBe(false);
  }
  // A module's screens join only with the module, as in the menu.
  expect(quickAccessItems("nurse").some((i) => i.href === "/payroll")).toBe(false);
  expect(quickAccessItems("nurse", ["payroll"]).some((i) => i.href === "/payroll")).toBe(true);
  // The doctor is never offered the administrator's screens.
  const doctor = quickAccessItems("doctor", [], ["/doctor/dashboard"]).map((i) => i.href);
  for (const h of ["/dashboard", "/reports", "/masters", "/audit", "/billing"]) expect(doctor, h).not.toContain(h);
  expect(doctor).toEqual(expect.arrayContaining(["/doctor", "/doctor/inpatients", "/surgeries", "/beds"]));
});

test("every screen of every menu has a Quick access line, with no em dash", () => {
  const hrefs = new Set([
    ...Object.values(NAV_BY_ROLE).flat(),
    ...Object.values(MODULE_NAV).flat(),
    ...SELF_SERVICE_NAV,
  ].map((i) => i.href));
  for (const h of hrefs) expect(QUICK_ACCESS_NOTE[h], h).toBeTruthy();
  for (const [h, note] of Object.entries(QUICK_ACCESS_NOTE)) expect(note, h).not.toContain("—");
});

/* ── 3 · The pages ───────────────────────────────────────────────────────── */

test("the doctor's strip names every list of Needs my action, each linking to its list", () => {
  const src = code(DOCTOR);
  for (const [key, list] of [
    ["critical", "critical-title"],
    ["results", "results-title"],
    ["unsigned", "unsigned-title"],
    ["round-notes", "round-notes-title"],
    ["discharges", "discharges-title"],
  ]) {
    expect(src, key).toContain(`key: "${key}"`);
    expect(src, key).toContain(`href: \`\${here}#${list}\``);
    // The list it links to is on the page, behind its own count.
    expect(src, list).toContain(`id="${list}"`);
  }
  expect(src).toContain("<AttentionStrip items={attention} />");
  // The lists show while anything is pending; each only while it holds something.
  expect(src).toContain("{attention.length > 0 && (");
  for (const cond of [
    "actions.critical.length > 0 && (",
    "results > 0 && (",
    "actions.awaitingNotes.length > 0 && (",
    "actions.unsigned.length > 0 && (",
    "actions.discharges.length > 0 && (",
  ])
    expect(src, cond).toContain(cond);
  // Before release a critical value names the test only (as before the redesign).
  expect(src).toContain("Critical value on {o.testName}, awaiting release");
});

test("the administrator's strip is Needs Attention's rows, and Needs Attention stays in full", () => {
  const src = code(ADMIN);
  expect(src).toContain("const attention = attentionRows(facts, board, now, { redWaiting: redWaiting.length, longestRed });");
  expect(src).toMatch(/<AttentionStrip\s+items=\{attention\.map\(\(r\) => \(\{\s*key: r\.key,\s*text: r\.title,\s*href: r\.href,/);
  expect(src).toContain("{attention.length > 0 && <AttentionPanel rows={attention} />}");
  // Critical results keep their own list while there are any.
  expect(src).toContain("{facts.critical.length > 0 && <CriticalPanel orders={facts.critical} now={now} />}");
  // Collections today is the Collections screen's read for its own default day, every cashier.
  expect(src).toContain("dayBounds(collectionsFilter({}).day)");
  expect(src).toContain("collections(dayStart, dayEnd, null)");
  expect(src).toContain("value={inr(takings.total.net)}");
});

test("both dashboards check access first, write nothing, and take the tab from ?tab=analytics", () => {
  for (const f of [DOCTOR, ADMIN, KIT, CLOCK, "src/app/(app)/doctor/_components/dashboard-ui.tsx"]) {
    const src = code(f);
    expect(src, f).not.toMatch(/<form\b|formAction|"use server"|@\/app\/actions\//);
    expect(read(f), `${f}: no em dash`).not.toContain("—");
  }
  // The new code sets type on the scale tokens (the doctor's older tiles keep their released 12px note).
  for (const f of [DOCTOR, ADMIN, KIT, CLOCK])
    expect(code(f), `${f}: type on the scale tokens`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
  expect(code(DOCTOR)).toMatch(/const user = await requirePageAccess\(\);/);
  expect(code(ADMIN)).toMatch(/const user = await requirePageAccess\(\);/);
  expect(code(DOCTOR)).toContain('one(rawTab) === "analytics" ? "analytics" : "overview"');
  expect(code(ADMIN)).toContain('one(sp.tab) === "analytics" || !!one(sp.from) || !!one(sp.to) ? "analytics" : "overview"');
  // Both offer Quick access less the dashboard itself.
  expect(code(DOCTOR)).toContain("<QuickAccess role={user.role} modules={modules} exclude={[DASH]} />");
  expect(code(ADMIN)).toContain('<QuickAccess role={user.role} modules={modules} exclude={["/dashboard"]} />');
});

/* ── 4 · Recent activity ─────────────────────────────────────────────────── */

test("Recent activity reads no lab value or flag, only released reports, and opens the patient's record", () => {
  const src = code(ACTIVITY);
  expect(src).not.toMatch(/labResult\.(value|flag|unit)|impression|findings/);
  // Released only: the release stamp is the lab item's time and its filter.
  expect(src).toContain("gte(labResult.validatedAt, since)");
  expect(code(KIT)).toContain("href={`/patients/${a.patientId}`}");
  // /patients/<id> is open to every signed-in role that works with patients: every role but staff
  // (owner decision, 30 Nov 2026: self-service only, never a patient record), which never sees this dashboard either.
  for (const role of Object.keys(NAV_BY_ROLE)) expect(canAccess(role, "/patients/12"), role).toBe(role !== "staff");
  // One consultant's patients by the dashboard's own rule: the visit's or stay's consultant, the surgeon.
  expect(src).toContain("mineOn(encounter.consultantId, consultantId)");
  expect(src).toContain("mineOn(surgery.surgeonId, consultantId)");
});
