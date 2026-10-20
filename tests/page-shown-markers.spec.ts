import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ERROR_SCREEN } from "./support/ui";

/**
 * pageShown (tests/support/ui.ts) fails when an error screen is shown where a
 * page was expected (TL-03). It knows them by their headings, so this keeps
 * that marker and the product's own headings in step: reword an error
 * heading, or add an error screen, and this fails until pageShown knows it.
 * pageShown itself, in a browser, is tests/page-shown.spec.ts.
 *
 * Static, from the source. No page, no server, no database.
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");

/** The text of every <h1> in a component's source. */
const h1s = (source: string) => [...source.matchAll(/<h1\b[^>]*>([^<{]+)<\/h1>/g)].map((m) => m[1].trim());

test("the error screens' headings are the error marker", () => {
  for (const file of ["src/app/(app)/error.tsx", "src/app/(print)/error.tsx"]) {
    const headings = h1s(read(file));
    expect(headings, file).toHaveLength(1);
    expect(headings[0], file).toMatch(ERROR_SCREEN);
  }
});

test("pageShown knows every error screen the app has", () => {
  const boundaries = (fs.readdirSync(path.join(REPO, "src/app"), { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /(^|\/)(error|global-error)\.(tsx|ts|jsx|js)$/.test(f))
    .sort();
  expect(boundaries).toEqual(["(app)/error.tsx", "(print)/error.tsx"]);
});
