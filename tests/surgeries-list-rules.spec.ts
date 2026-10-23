import { expect, test } from "@playwright/test";
import { defaultListTab, listHref } from "../src/app/(app)/surgeries/_lib/list-tab";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";

/**
 * D-53 (UI-47, owner-approved A): which surgery list each role opens on, and
 * the links between the lists (src/app/(app)/surgeries/_lib/list-tab.ts),
 * checked without a browser.
 *
 *  - Nurses and the front desk read the theatre list: plain /surgeries (their
 *    menu entry) opens Scheduled. Doctors and the administrator open on
 *    Awaiting review, as before D-53.
 *  - A list link leaves `tab` out only for the role's own opening list, so a
 *    nurse's "Awaiting review" chip says ?tab=awaiting and never falls back
 *    to Scheduled; the date range and the surgeon are kept on every link.
 *
 * Pure functions only; nothing is read from or written to the demo. The page
 * views are in tests/surgeries-redesign.spec.ts.
 */

const ROLES: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];

test("the roles that read the surgery list, and the list each opens on", () => {
  const readers = ROLES.filter((r) => canAccess(r, "/surgeries"));
  expect([...readers].sort()).toEqual(["admin", "doctor", "front_desk", "nurse"]);
  // The two that read the theatre list find Surgeries in their own menu.
  for (const r of ["front_desk", "nurse"] as const) {
    expect(NAV_BY_ROLE[r].some((i) => i.href === "/surgeries"), r).toBe(true);
  }

  expect(defaultListTab("nurse")).toBe("scheduled");
  expect(defaultListTab("front_desk")).toBe("scheduled");
  expect(defaultListTab("doctor")).toBe("awaiting");
  expect(defaultListTab("admin")).toBe("awaiting");
  // Any other role (none opens the list today) keeps the old default.
  for (const r of ROLES.filter((x) => !["front_desk", "nurse"].includes(x))) {
    expect(defaultListTab(r), r).toBe("awaiting");
  }
});

test("a list link names its list unless it is the role's opening list", () => {
  // A nurse or the front desk: Scheduled is plain /surgeries; Awaiting review names itself.
  expect(listHref("scheduled", "scheduled")).toBe("/surgeries");
  expect(listHref("awaiting", "scheduled")).toBe("/surgeries?tab=awaiting");
  expect(listHref("ready", "scheduled")).toBe("/surgeries?tab=ready");
  // A doctor or the administrator: as before D-53.
  expect(listHref("awaiting", "awaiting")).toBe("/surgeries");
  expect(listHref("scheduled", "awaiting")).toBe("/surgeries?tab=scheduled");
  expect(listHref("closed", "awaiting")).toBe("/surgeries?tab=closed");
});

test("every list link keeps the date range and the surgeon", () => {
  const filters = { from: "2026-10-01", to: "2026-10-31", surgeon: 7 };
  expect(listHref("ready", "scheduled", filters)).toBe("/surgeries?tab=ready&from=2026-10-01&to=2026-10-31&surgeon=7");
  expect(listHref("scheduled", "scheduled", filters)).toBe("/surgeries?from=2026-10-01&to=2026-10-31&surgeon=7");
  expect(listHref("awaiting", "awaiting", { surgeon: 7 })).toBe("/surgeries?surgeon=7");
  // Clear filters: the same list, nothing else.
  expect(listHref("completed", "scheduled")).toBe("/surgeries?tab=completed");
});

test("the dashboard's links name their list, so they open it for every role", () => {
  // The dashboard (src/app/(app)/dashboard) links the Scheduled, Completed and
  // Ready lists with ?tab=; only its "Awaiting review" row is plain /surgeries,
  // and the dashboard is the administrator's, who still opens on Awaiting review.
  expect(NAV_BY_ROLE.admin.some((i) => i.href === "/dashboard")).toBe(true);
  for (const r of ["front_desk", "nurse", "doctor"] as const) {
    expect(NAV_BY_ROLE[r].some((i) => i.href === "/dashboard"), r).toBe(false);
  }
  expect(defaultListTab("admin")).toBe("awaiting");
});
