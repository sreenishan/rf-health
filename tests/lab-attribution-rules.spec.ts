import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  ENTERER_NOT_RECORDED,
  PATHOLOGIST_CAPTION,
  RELEASED_BY_CAPTION,
  enteredByIds,
  enteredByText,
  enterersName,
  releaseCaption,
} from "../src/lib/lab-attribution";

/**
 * Who a lab report names (owner decision D-03, option A; DG-03, DG-P2, CD-3),
 * without a browser: the caption goes by the releaser's consultant link, never
 * by its role; the "Entered by" line names the logins of the first entry; and
 * each caption is written once in the source, so the advisers' wording is a
 * one-line change. Pure, plus a static read of the source.
 *
 * The browser half (enter as one login, release as another or the same, the
 * screen and the print) is tests/lab-release-caption.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");

test("an unlinked releaser is captioned Released by · Laboratory; only a consultant link prints Reporting Pathologist", () => {
  expect(RELEASED_BY_CAPTION).toBe("Released by · Laboratory");
  expect(releaseCaption({ consultant: null })).toBe(RELEASED_BY_CAPTION);
  expect(releaseCaption(null)).toBe(RELEASED_BY_CAPTION);
  expect(releaseCaption(undefined)).toBe(RELEASED_BY_CAPTION);
  // D-03 B: a login linked to a (pathology) consultant. No laboratory login can carry one today.
  expect(releaseCaption({ consultant: { name: "Dr. S. Ramaswamy" } })).toBe(PATHOLOGIST_CAPTION);
});

test("Entered by names the logins of the first entry, each once, and says so when none is recorded", () => {
  const at = new Date("2026-10-21T10:42:00+05:30");
  const later = new Date("2026-10-21T11:05:00+05:30");
  expect(enteredByIds([])).toEqual([]);
  // One entry by one login: every row carries it.
  expect(
    enteredByIds([
      { id: 11, enteredAt: at, enteredBy: 5 },
      { id: 12, enteredAt: at, enteredBy: 5 },
    ])
  ).toEqual([5]);
  // A row a correction or amendment added later is not the entry: its change names its author.
  expect(
    enteredByIds([
      { id: 21, enteredAt: at, enteredBy: 5 },
      { id: 23, enteredAt: later, enteredBy: 9 },
      { id: 22, enteredAt: at, enteredBy: 5 },
    ])
  ).toEqual([5]);
  // Rows that record no login are left out, never filled in.
  expect(enteredByIds([{ id: 31, enteredAt: at, enteredBy: null }])).toEqual([]);
  expect(
    enteredByIds([
      { id: 42, enteredAt: at, enteredBy: 7 },
      { id: 41, enteredAt: at, enteredBy: 6 },
    ])
  ).toEqual([6, 7]);

  expect(enteredByText(["Kavitha Suresh"])).toBe("Entered by Kavitha Suresh");
  expect(enteredByText(["Kavitha Suresh", "Hospital Administrator"])).toBe(
    "Entered by Kavitha Suresh, Hospital Administrator"
  );
  expect(enteredByText([])).toBe(ENTERER_NOT_RECORDED);
  expect(enteredByText(["  "])).toBe(ENTERER_NOT_RECORDED);
  expect(enterersName([])).toBeNull();
});

test("each caption is written once in the source, in src/lib/lab-attribution.ts", () => {
  const files = (fs.readdirSync(path.join(REPO, "src"), { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /\.(ts|tsx)$/.test(f));
  for (const caption of [RELEASED_BY_CAPTION, PATHOLOGIST_CAPTION]) {
    const holders = files.filter((f) => fs.readFileSync(path.join(REPO, "src", f), "utf8").includes(caption));
    expect(holders, caption).toEqual(["lib/lab-attribution.ts"]);
  }
});
