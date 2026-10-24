import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess } from "../src/lib/access";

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
 *
 * Pure: no browser, no database.
 */

test("the doctor's menu: OPD Queue and Inpatients, same addresses, icons and order", () => {
  expect(NAV_BY_ROLE.doctor.slice(0, 2)).toEqual([
    { href: "/doctor", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/doctor/inpatients", label: "Inpatients", icon: "BedDouble" },
  ]);
  expect(NAV_BY_ROLE.doctor.map((i) => i.href)).toEqual([
    "/doctor",
    "/doctor/inpatients",
    "/emergency",
    "/surgeries",
    "/appointments",
    "/follow-ups",
    "/patients",
    "/beds",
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
