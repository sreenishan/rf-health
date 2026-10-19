import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { STAND_IN_SCREENS } from "./support/ui";

/**
 * pageShown (tests/support/ui.ts) fails when a stand-in screen is shown where
 * a page was expected (TL-03): an error screen, No access, or not found. It
 * knows them by their headings, so this keeps those markers and the product's
 * own headings in step: reword a heading, or add an error or not-found screen,
 * and this fails until pageShown knows it.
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
    expect(headings[0], file).toMatch(STAND_IN_SCREENS.error);
  }
});

test("the No access heading is the no-access marker", () => {
  const headings = h1s(read("src/components/no-access.tsx"));
  expect(headings).toHaveLength(1);
  expect(headings[0]).toMatch(STAND_IN_SCREENS["no-access"]);
  // The /no-access route shows the same component.
  expect(read("src/app/(app)/no-access/page.tsx")).toContain("<NoAccess ");
});

test("the in-app not-found title and Next's own 404 message are the not-found marker", () => {
  const title = read("src/app/(app)/not-found.tsx").match(/title="([^"]+)"/)?.[1] ?? "";
  expect(title).toMatch(STAND_IN_SCREENS["not-found"]);
  // The printed documents have no not-found of their own: Next's built-in page
  // shows an h1 with the status and an h2 with this message.
  const builtin = fs.readFileSync(path.join(REPO, "node_modules/next/dist/client/components/builtin/not-found.js"), "utf8");
  const message = builtin.match(/message:\s*"([^"]+)"/)?.[1] ?? "";
  expect(message).toMatch(STAND_IN_SCREENS["not-found"]);
});

test("pageShown knows every error and not-found screen the app has", () => {
  const boundaries = (fs.readdirSync(path.join(REPO, "src/app"), { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /(^|\/)(error|global-error|not-found|global-not-found)\.(tsx|ts|jsx|js)$/.test(f))
    .sort();
  expect(boundaries).toEqual(["(app)/error.tsx", "(app)/not-found.tsx", "(print)/error.tsx"]);
});
