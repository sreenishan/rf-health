import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess } from "../src/lib/access";

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

/** Every .ts and .tsx file under src/, as [path, source]. */
function sources(dir = "src"): [string, string][] {
  return fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return sources(rel);
    return /\.tsx?$/.test(e.name) ? [[rel, read(rel)] as [string, string]] : [];
  });
}

/**
 * D-42 (owner decision A; UI-42, UI-44): the doctor's menu names its two lists
 * for what they are. Both show every consultant's patients (the owner kept
 * "everyone"), so "My Queue" and "My Inpatients" promised a filter that does
 * not exist:
 *
 *  1. "My Queue" is "OPD Queue" (the page's own h1) and "My Inpatients" is
 *     "Inpatients"; the addresses, icons and order are unchanged.
 *  2. No menu item in any role starts with "My ".
 *  3. Labels only: the nurse keeps "OPD Queue" and "Ward Patients", and what
 *     each role may open is unchanged (tests/access-matrix.spec.ts walks it).
 *  4. The headings and links say the same names (D-42 covers them, applied
 *     once Waves 2 and 3 were both in): the Inpatients page's h1, the OPD
 *     Queue heading's Inpatients link, the empty queue's "Go to Inpatients",
 *     the follow-up list's "Open OPD Queue", the appointment's "OPD Queue" and
 *     "Open OPD queue" (the desk's own words for its queue), and the empty
 *     Inpatients list's "Back to OPD Queue". No screen says "My Queue" or
 *     "My Inpatients" any more.
 *
 * Pure: no browser, no database.
 */

test("the doctor's menu: OPD Queue and Inpatients, same addresses, icons and order", () => {
  // The doctor's dashboard heads the menu since 15 Nov 2026 (owner approval): the doctor's landing.
  expect(NAV_BY_ROLE.doctor.slice(1, 3)).toEqual([
    { href: "/doctor", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/doctor/inpatients", label: "Inpatients", icon: "BedDouble" },
  ]);
  expect(NAV_BY_ROLE.doctor.map((i) => i.href)).toEqual([
    "/doctor/dashboard",
    "/doctor",
    "/doctor/inpatients",
    // AI Assist demo (30 Nov 2026): sample data, under /doctor.
    "/doctor/ai-assist",
    // Summaries (feedback Step 3, 17 Nov 2026), Medicine Requests and Ward Stock (Step 4, 18 Nov 2026).
    "/summaries",
    "/medicine-requests",
    "/ward-stock",
    "/emergency",
    "/surgeries",
    // The Calendar replaced Appointments (feedback Step 2, 17 Nov 2026).
    "/calendar",
    "/follow-ups",
    "/patients",
    "/beds",
    // The consents dashboard (B6) was added last on 31 Oct 2026 and taken off the
    // doctor's menu by the owner on 13 Nov 2026 (hospital feedback round 1, 1.1).
  ]);
});

test("no menu item promises a personal list", () => {
  for (const [role, items] of Object.entries(NAV_BY_ROLE)) {
    for (const item of items) expect(item.label, `${role}: ${item.href}`).not.toMatch(/^My /);
  }
});

test("labels only: the nurse's names and the doctor's access are unchanged", () => {
  expect(NAV_BY_ROLE.nurse.slice(0, 2).map((i) => [i.href, i.label])).toEqual([
    ["/nurse", "OPD Queue"],
    ["/nurse/inpatients", "Ward Patients"],
  ]);
  for (const path of ["/doctor", "/doctor/inpatients", "/doctor/inpatients/12", "/doctor/consult/34"]) {
    expect(canAccess("doctor", path), path).toBe(true);
  }
  expect(canAccess("nurse", "/doctor")).toBe(false);
  expect(canAccess("doctor", "/nurse/inpatients")).toBe(false);
});

test("the headings and links use the menu's names: no 'My Queue' or 'My Inpatients' on any screen", () => {
  for (const [file, src] of sources()) {
    expect(src, file).not.toMatch(/\bMy (Queue|Inpatients)\b|\bmy (queue|inpatients)\b/);
  }
  expect(read("src/app/(app)/doctor/inpatients/page.tsx")).toMatch(/<PageHeader\s+title="Inpatients"/);
  expect(read("src/app/(app)/doctor/inpatients/page.tsx")).toMatch(/>\s*Back to OPD Queue\s*<\/Link>/);
  expect(read("src/app/(app)/doctor/_components/queue-heading.tsx")).toMatch(
    /<Link\s+href="\/doctor\/inpatients"[\s\S]*?<BedDouble [^>]*\/>\s*Inpatients\s*<\/Link>/
  );
  expect(read("src/app/(app)/doctor/_components/queue-table.tsx")).toMatch(
    /<Link href="\/doctor\/inpatients"[^>]*>\s*Go to Inpatients\s*<\/Link>/
  );
  expect(read("src/app/(app)/follow-ups/page.tsx")).toMatch(/<Link href="\/doctor"[^>]*>\s*Open OPD Queue\s*<\/Link>/);
  // The appointment page's "Open OPD queue" went with patient appointments (feedback Step 2, 17 Nov 2026).
});
