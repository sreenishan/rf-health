import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ERROR_SCREEN, NOT_FOUND_SCREEN } from "./support/ui";

/**
 * pageShown (tests/support/ui.ts) fails when an error screen is shown where a
 * page was expected (TL-03). It knows them by their headings, so this keeps
 * that marker and the product's own headings in step: reword an error
 * heading, or add an error screen, and this fails until pageShown knows it.
 * pageShown itself, in a browser, is tests/page-shown.spec.ts.
 *
 * The screens draw their one h1 either as a literal <h1> or through the shared
 * StatusScreen (src/components/status-screen.tsx, UI-25), whose `title` is
 * that h1; both count as the screen's heading here.
 *
 * Static, from the source. No page, no server, no database.
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");

/** The text of every <h1> in a component's source, and every StatusScreen's title (it renders as the h1). */
const h1s = (source: string) => [
  ...[...source.matchAll(/<h1\b[^>]*>([^<{]+)<\/h1>/g)].map((m) => m[1].trim()),
  ...[...source.matchAll(/<StatusScreen\b[\s\S]*?\btitle="([^"]+)"/g)].map((m) => m[1].trim()),
];

test("StatusScreen renders its title as the screen's one h1", () => {
  const source = read("src/components/status-screen.tsx");
  const headings = [...source.matchAll(/<h1\b[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1].trim());
  expect(headings).toEqual(["{title}"]);
  expect(source).not.toMatch(/<h[2-6]\b/);
});

test("the error screens' headings are the error marker", () => {
  for (const file of ["src/app/(app)/error.tsx", "src/app/(print)/error.tsx"]) {
    const headings = h1s(read(file));
    expect(headings, file).toHaveLength(1);
    expect(headings[0], file).toMatch(ERROR_SCREEN);
  }
});

test("the not-found screen's heading is the not-found marker", () => {
  const headings = h1s(read("src/app/(app)/not-found.tsx"));
  expect(headings).toHaveLength(1);
  expect(headings[0]).toMatch(NOT_FOUND_SCREEN);
  const screens = (fs.readdirSync(path.join(REPO, "src/app"), { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /(^|\/)not-found\.(tsx|ts|jsx|js)$/.test(f))
    .sort();
  expect(screens, "pageShown knows every not-found screen the app has").toEqual(["(app)/not-found.tsx", "not-found.tsx"]);
  // The root one (an address no route matches) draws the group's own screen, so it has the same one h1.
  const root = read("src/app/not-found.tsx");
  expect(root).toContain('import NotFound from "./(app)/not-found";');
  expect(root).toContain("<NotFound />");
  expect(h1s(root), "no heading of its own").toEqual([]);
});

test("pageShown knows every error screen the app has", () => {
  const boundaries = (fs.readdirSync(path.join(REPO, "src/app"), { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /(^|\/)(error|global-error)\.(tsx|ts|jsx|js)$/.test(f))
    .sort();
  expect(boundaries).toEqual(["(app)/error.tsx", "(print)/error.tsx"]);
});
