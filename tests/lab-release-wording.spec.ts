import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";
import { LAB_ORDER_STATUS } from "../src/lib/constants";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * D-39 (UI-24, ui-batch23 D1-f), approved A: the stage a laboratory order
 * reaches when its report is released is called "Released" on screen, never
 * "Validated" (nothing in the system checks a result independently, HMIS-009),
 * so one screen no longer calls the same stage two names.
 *
 *  - `src/lib/constants.ts` LAB_ORDER_STATUS.validated, the one approved line of
 *    the frozen file: "Validated" became "Released". Every StageBadge reads it.
 *  - The laboratory screens' own strings: "Awaiting Validation" (Pending
 *    Samples, Result Entry's figure and its panel) became "Awaiting Release";
 *    the Released Reports panel "Validated Reports" became "Released Reports";
 *    the dashboard's laboratory work queue "Awaiting validation" became
 *    "Awaiting release" (its label only).
 *  - D-39 A also says "the laboratory releases" instead of "a pathologist
 *    releases" (ui-batch23 D2-1: no pathologist role exists, GAP-006): no
 *    laboratory screen names a pathologist (the order screen's own rule is in
 *    lab-result-screen-rules.spec.ts). The results-saved message follows it
 *    (decision D9): "Results saved. The report now awaits release by the
 *    laboratory." (was "... awaits pathologist release.").
 *  - Unchanged on purpose: the internal stage key `validated` and the stored
 *    columns `validated_at` / `validated_by` (no migration), and the print
 *    footer, which is with the advisers (D-40).
 *
 * The rules over the source run without a browser; the last test reads the
 * three screens as the laboratory (read only, it writes nothing).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

/** The laboratory screens of this change, by route. */
const SCREENS: Record<string, string> = {
  "/lab": "src/app/(app)/lab/page.tsx",
  "/lab/results": "src/app/(app)/lab/results/page.tsx",
  "/lab/reports": "src/app/(app)/lab/reports/page.tsx",
};

/**
 * Every piece of text a screen's source can put on the page: JSX text and
 * every string or template literal, read with the TypeScript compiler. The
 * stage key "validated" is an internal value compared in code, not a word on
 * screen, so it is left out.
 */
function screenStrings(file: string): string[] {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n)) {
      const t = n.text.replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      out.push(n.text);
    } else if (ts.isTemplateExpression(n)) {
      out.push(n.head.text, ...n.templateSpans.map((s) => s.literal.text));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out.filter((s) => s !== "validated");
}

test("D-39: the released stage reads Released; the stage keys and the other stage labels are unchanged", () => {
  expect(LAB_ORDER_STATUS).toEqual({
    ordered: "Ordered",
    collected: "Sample Collected",
    resulted: "Result Entered",
    validated: "Released",
  });
});

test("D-39: the StageBadge prints the stage's label, so a released order's badge reads Released everywhere", () => {
  const ui = read("src/app/(app)/lab/_lib/ui.tsx");
  // The checkout may have CRLF line ends (core.autocrlf on Windows).
  const badge = ui.match(/export function StageBadge[\s\S]*?\r?\n}\r?\n/)?.[0] ?? "";
  expect(badge, "StageBadge in lab/_lib/ui.tsx").not.toBe("");
  expect(badge).toContain("{LAB_ORDER_STATUS[stage]}");
});

test("D-39: the laboratory screens say Awaiting Release and Released Reports, and none says Validated or Validation", () => {
  for (const [route, file] of Object.entries(SCREENS)) {
    expect(
      screenStrings(file).filter((s) => /validat/i.test(s)),
      `${route}: no screen string says Validated or Validation`
    ).toEqual([]);
  }
  expect(screenStrings(SCREENS["/lab"]), "Pending Samples").toContain("Awaiting Release");
  expect(screenStrings(SCREENS["/lab/results"]), "Result Entry").toContain("Awaiting Release");
  expect(screenStrings(SCREENS["/lab/reports"]), "Released Reports").toContain("Released Reports");
});

test("D-39: the dashboard's laboratory work queue says Awaiting release", () => {
  const file = "src/app/(app)/dashboard/_components/work-queues.tsx";
  const strings = screenStrings(file);
  expect(strings.filter((s) => /validat/i.test(s)), "no dashboard queue says validation").toEqual([]);
  expect(strings).toContain("Awaiting release");
});

test("D-39 A: the laboratory releases; no laboratory screen says a pathologist does", () => {
  for (const [route, file] of Object.entries(SCREENS)) {
    expect(
      screenStrings(file).filter((s) => /pathologist/i.test(s)),
      `${route}: no screen string names a pathologist`
    ).toEqual([]);
  }
  expect(screenStrings(SCREENS["/lab/results"])).toContain("Nothing is waiting for release");
  expect(screenStrings(SCREENS["/lab/reports"]).join(" ")).toContain("once the laboratory releases the entered results");
});

/**
 * Every message a server action file shows with flash(...): the first argument
 * of each call, read with the TypeScript compiler.
 */
function flashMessages(file: string): string[] {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "flash") {
      const arg = n.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) out.push(arg.text);
      else if (arg && ts.isTemplateExpression(arg)) out.push(arg.head.text + arg.templateSpans.map((s) => s.literal.text).join(""));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

test("D-39 A (D9): the results-saved message says the laboratory releases the report, not a pathologist", () => {
  const messages = flashMessages("src/app/actions/diagnostics.ts");
  expect(messages, "the saved message").toContain("Results saved. The report now awaits release by the laboratory.");
  expect(
    messages.filter((m) => /pathologist/i.test(m)),
    "no diagnostics message names a pathologist"
  ).toEqual([]);
});

test("D-39 on a running server: the bench, Result Entry, the critical list and Released Reports never say Validated", async ({
  page,
}) => {
  await signInAs(page, "lab");
  for (const route of ["/lab", "/lab/results", "/lab/results?flag=critical", "/lab/reports"]) {
    await page.goto(route);
    await pageShown(page);
    await expect(page.locator("#main-content"), route).not.toContainText(/validat/i);
    await expect(page.locator("#main-content"), route).not.toContainText(/pathologist/i);
  }

  await page.goto("/lab/results");
  await pageShown(page);
  await expect(panel(page, "Awaiting Release")).toBeVisible();

  await page.goto("/lab/reports");
  await pageShown(page);
  const released = panel(page, "Released Reports");
  await expect(released).toBeVisible();

  // A released order's own screen shows its stage as Released (the demo seeds released reports).
  const order = released.locator('a[href^="/lab/results/"]').first();
  await expect(order, "a released report on the list").toBeVisible();
  await page.goto((await order.getAttribute("href")) ?? "");
  await pageShown(page);
  await expect(
    page.locator("#main-content").getByText("Released", { exact: true }).filter({ visible: true }).first(),
    "the order's stage badge"
  ).toBeVisible();
});
