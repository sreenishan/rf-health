import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 5, track 2: the lab result screen (/lab/results/[labOrderId]) on the
 * shared design system, read from the source (no server, no browser). The
 * browser half is tests/lab-result-screen.spec.ts.
 *
 *  - D-39 (owner decision A): the screen says "Release", never "Validation"
 *    or "Validated", and "the laboratory releases", never "a pathologist
 *    releases" (the stage key `validated` and the database columns stay).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/lab/results/[labOrderId]/page.tsx";
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** The source without its comments, for rules about what the page draws. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("D-39: the result screen says Release, and the laboratory releases", () => {
  const page = code(PAGE);
  // The release panel's title (it was "Validation").
  expect(page).toMatch(/<Panel title="Release"/);
  // No "Validation" or "Validated" on screen; the internal key and columns
  // (`validated`, `validatedAt`, `validatedByName`) are lower case and stay.
  expect(page).not.toMatch(/\bValidat/);
  // "the laboratory releases", never "a pathologist releases" (D-39 A).
  expect(page).not.toMatch(/pathologist/i);
  expect(page).toMatch(/Nothing prints until\s+the laboratory releases the report\./);
  expect(page).toMatch(/The laboratory then releases the report\. Until then it cannot be printed\./);
});
