import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Role } from "../src/lib/access";
import { signInAs } from "./support/journey";
import { enterActions, firstSubmit, oneLineFields, Project, scanFiles } from "./support/form-scan";
import { pageShown, panel } from "./support/ui";

/**
 * Wave 4 (inpatient flow and theatre), track 4: the surgery case record
 * (/surgeries/[id]) and the surgery area's shared pieces (surgeries/_lib/ui.tsx:
 * the status pill, the case list, the status history, the linked orders) on the
 * shared design system. Presentation only: no approved behaviour change lives on
 * these screens, so this spec locks what the new look must keep.
 *
 *  - No page breadcrumb (the app header's is the one breadcrumb navigation).
 *  - The case at a glance is one card of cells (StatCell), not the old strip;
 *    the details are a rail list (a dl of dt and dd); the history a timeline.
 *  - G-10 / CD-6, unchanged: Mark Completed is drawn while the case is
 *    scheduled, disabled until the start, described by its reason
 *    (#mark-completed-when) and enabled once the start has passed; the server
 *    rule is the one tests/surgery.spec.ts and surgery-mark-completed.spec.ts
 *    drive.
 *  - The forms: Record Decision, Schedule and Reschedule still open on
 *    NoImplicitSubmit, the slot fields still come from slotFields(), and each
 *    form keeps its one button.
 *  - The dashboard's Theatre panel (released) draws SurgeryBadge: its look is
 *    unchanged (the dot pill).
 *
 * The rules over the source run without a browser. The page views are READ
 * ONLY (sign-ins and page views): they open a case some earlier spec planned,
 * and skip when the server has none (the demo data has no surgery case).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/surgeries/[id]/page.tsx";
const UI = "src/app/(app)/surgeries/_lib/ui.tsx";
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** The source without its comments, for rules about what the page draws. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/* ── The source ──────────────────────────────────────────────────────────── */

test("the record's source: no page breadcrumb, the shared summary card and rail list, no local copies", () => {
  const page = code(PAGE);
  expect(page, "no page breadcrumb").not.toContain("breadcrumb=");
  // The case at a glance: a Card of StatCells with figures, not the old strip.
  expect(page).toContain('from "@/components/ui/card"');
  expect(page).toMatch(/import \{ FigureValue, StatCell \} from "@\/components\/ui\/stat"/);
  expect(page).toContain('<section aria-label="Case summary"');
  expect(page).not.toMatch(/<StatStrip\b/);
  // The details and the decision's facts are the shared rail list; the local DetailRow copy is gone.
  expect(page).toContain('from "@/components/ui/rail-list"');
  expect(page).not.toMatch(/function DetailRow\b/);
  // The history is the area's timeline.
  expect(page).toMatch(/<SurgeryTimeline\b/);
  // D8 (D-50): the way back to the list is a button, in Title Case.
  expect(page).toContain("Back to Surgery List");
  expect(page).not.toContain("Back to surgery list");
  // Type on the tokens: no new px font sizes (UI-43), no em dash anywhere.
  for (const [file, src] of [
    [PAGE, page],
    [UI, code(UI)],
  ]) {
    expect(src, `${file}: font sizes are type tokens`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
    expect(read(file).includes(String.fromCharCode(0x2014)), `${file} has no em dash`).toBe(false);
  }
});

test("G-10 (CD-6): Mark Completed keeps its rule, its reason and its description", () => {
  const page = code(PAGE);
  // Started is read when the page is drawn, from the scheduled start.
  expect(page).toContain("const started = !!s.scheduledAt && s.scheduledAt.getTime() <= now.getTime();");
  // Drawn while scheduled, for the roles the action accepts.
  expect(page).toContain('const mayComplete = status === SCHEDULED && canAct(role, "completeSurgery");');
  // Disabled until the start, primary once it has passed, described by the reason beside it.
  expect(page).toMatch(
    /<SubmitButton\s+variant=\{started \? "primary" : "secondary"\}\s+disabled=\{!started\}\s+aria-describedby="mark-completed-when"\s*>/
  );
  expect(page).toContain('<p id="mark-completed-when"');
  expect(page).toContain(
    '"The scheduled start has passed. Record the surgery as completed once it has taken place."'
  );
  expect(page).toContain(
    "`Scheduled to start on ${fmtDateTime(s.scheduledAt)}. Mark Completed becomes available once it has started; if this page is still open then, reload it.`"
  );
});

test("the record's forms: the guarded three open on NoImplicitSubmit, every form keeps its one button", () => {
  const forms = scanFiles(new Project(REPO), [path.join(REPO, PAGE)]);
  const byAction = new Map(forms.map((f) => [enterActions(f).join(" | "), f]));
  expect([...byAction.keys()].sort()).toEqual(
    [
      "cancelSurgery",
      "completeSurgery",
      "recordSurgeryDecision",
      "rescheduleSurgery",
      "resumeSurgeryReview",
      "scheduleSurgery",
      "sendSurgeryForReview",
    ].sort()
  );
  const buttons = (a: string) =>
    byAction
      .get(a)!
      .controls.filter((c) => c.kind === "submit")
      .map((c) => (c.kind === "submit" ? c.label : ""));
  for (const [action, button] of [
    ["recordSurgeryDecision", "Record Decision"],
    ["scheduleSurgery", "Schedule Surgery"],
    ["rescheduleSurgery", "Reschedule Surgery"],
  ]) {
    expect(firstSubmit(byAction.get(action)!)?.kind, `${action} opens on the guard`).toBe("guard");
    expect(buttons(action), action).toEqual([button]);
  }
  for (const [action, button] of [
    ["sendSurgeryForReview", "Send for Review"],
    ["resumeSurgeryReview", "Resume Review"],
    ["completeSurgery", "Mark Completed"],
    ["cancelSurgery", "Cancel Surgery"],
  ]) {
    expect(buttons(action), action).toEqual([button]);
  }
  // The slot's fields come from slotFields() in both slot forms.
  for (const action of ["scheduleSurgery", "rescheduleSurgery"]) {
    expect(oneLineFields(byAction.get(action)!).map((o) => o.label)).toEqual(
      expect.arrayContaining(["Input scheduledAt", "Input durationMinutes"])
    );
  }
  expect(code(PAGE).match(/\{slotFields\(\{/g)).toHaveLength(2);
});

test("the area's shared pieces: the dashboard's status pill unchanged, the case list on PatientCell", () => {
  const ui = code(UI);
  // SurgeryBadge: the dot pill the released dashboard (Theatre today) draws.
  expect(ui).toMatch(
    /<Badge tone=\{SURGERY_TONE\[status as SurgeryStatus\] \?\? "neutral"\} dot>\s*\{surgeryStatusLabel\(status\)\}\s*<\/Badge>/
  );
  // UI-06: the case list's patient is one identity cell.
  expect(ui).toContain('from "@/components/patient-cell"');
  expect(ui).toMatch(/<PatientCell\b/);
  // The row's Open link keeps its accessible name.
  expect(ui).toContain("aria-label={`Open surgery: ${r.procedureName}`}");
  // A reschedule reads "Rescheduled" in the history (races.spec.ts counts them).
  expect(ui).toMatch(/<Badge tone="info" dot>\s*Rescheduled\s*<\/Badge>/);
});

/* ── The page (read only) ────────────────────────────────────────────────── */

const LISTS = ["scheduled", "ready", "awaiting", "pending", "completed", "closed"];

/** A surgery case the server already has, found on the surgery lists; undefined when there is none. */
async function anyCase(page: Page): Promise<string | undefined> {
  for (const tab of LISTS) {
    await page.goto(`/surgeries?tab=${tab}`);
    await pageShown(page);
    const hrefs = await page
      .locator('main a[href^="/surgeries/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "").filter((h) => /^\/surgeries\/\d+$/.test(h)));
    if (hrefs.length > 0) return hrefs[0];
  }
  return undefined;
}

test("the record: one breadcrumb navigation, the procedure as the h1, the summary card, the details rail, the timeline", async ({
  page,
}) => {
  await signInAs(page, "doctor");
  const href = await anyCase(page);
  test.skip(!href, "no surgery case on this server");
  await page.goto(href!);
  await pageShown(page);

  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  // The way back is the header action (D8: Title Case), for a role that can open the list.
  await expect(page.getByRole("main").getByRole("link", { name: "Back to Surgery List", exact: true })).toHaveAttribute(
    "href",
    "/surgeries"
  );
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveCount(1);
  const procedure = (await h1.innerText()).trim();
  expect(procedure).not.toBe("");

  // A named section holding the Card, as every summary card is (OPD Queue, Bed Board, Admission Requests).
  const summary = page.getByRole("region", { name: "Case summary" });
  await expect(summary).toBeVisible();
  await expect(summary.getByRole("listitem")).toHaveCount(4);
  await expect(summary.locator(".microlabel").first()).toHaveText("Status");

  const details = panel(page, "Details");
  const term = details.locator("dl dt").filter({ hasText: /^Procedure$/ });
  await expect(term).toHaveCount(1);
  await expect(term.locator("xpath=following-sibling::dd[1]")).toHaveText(procedure);

  const history = panel(page, "Status History");
  await expect(history.locator("ol > li").first()).toBeVisible();

  // G-10, read only: wherever Mark Completed is drawn, its reason describes it.
  const complete = page.getByRole("button", { name: "Mark Completed" });
  if ((await complete.count()) > 0) {
    await expect(complete).toHaveAttribute("aria-describedby", "mark-completed-when");
    if (await complete.isDisabled()) {
      await expect(page.locator("#mark-completed-when")).toHaveText(
        /^Scheduled to start on .+\. Mark Completed becomes available once it has started; if this page is still open then, reload it\.$/
      );
    } else {
      await expect(page.locator("#mark-completed-when")).toHaveText(
        "The scheduled start has passed. Record the surgery as completed once it has taken place."
      );
    }
  }
});

for (const role of ["doctor", "front_desk", "nurse", "admin"] as Role[]) {
  test(`the record fits a phone for ${role}, with no em dash`, async ({ page }) => {
    await signInAs(page, role);
    const href = await anyCase(page);
    test.skip(!href, "no surgery case on this server");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(href!);
    await pageShown(page);
    await page.waitForLoadState("networkidle");
    const { scrollWidth, clientWidth, text } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      text: document.body.innerText,
    }));
    expect(scrollWidth, `${href} has no horizontal page overflow`).toBeLessThanOrEqual(clientWidth + 1);
    expect(text.includes(String.fromCharCode(0x2014)), `${href} contains no em dashes`).toBe(false);
    await expect(page.getByRole("region", { name: "Case summary" })).toBeVisible();
  });
}
