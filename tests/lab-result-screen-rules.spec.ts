import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { oneLineFields, Project, scanFiles } from "./support/form-scan";
import { releasePrompt } from "../src/app/(app)/lab/_lib/release-prompt";

/**
 * Wave 5, track 2: the lab result screen (/lab/results/[labOrderId]) on the
 * shared design system, read from the source (no server, no browser). The
 * browser half is tests/lab-result-screen.spec.ts.
 *
 *  - D-39 (owner decision A): the screen says "Release", never "Validation"
 *    or "Validated", and "the laboratory releases", never "a pathologist
 *    releases" (the stage key `validated` and the database columns stay).
 *  - D-43 (owner decision A): Release Report goes through the inline
 *    "Confirm · Back" control (src/components/confirm-submit.tsx), which asks
 *    on the first press with the figures being released, and sends the form
 *    only on Confirm. The release form itself (action, hidden labOrderId and
 *    basis) is unchanged.
 *  - UI-30: the correction and amendment form sits behind a closed native
 *    disclosure (its guard, fields and button unchanged), and below 1280px
 *    the release panel is ordered straight after the results.
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/lab/results/[labOrderId]/page.tsx";
const CONFIRM = "src/components/confirm-submit.tsx";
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

test("D-43: the release question says what is released, and as whom", () => {
  expect(releasePrompt({ results: 9, outside: 4, critical: 0, by: "Kavitha Suresh" })).toBe(
    "Release 9 results (4 outside range, 0 critical) as Kavitha Suresh?"
  );
  expect(releasePrompt({ results: 1, outside: 1, critical: 1, by: "Lab Login" })).toBe(
    "Release 1 result (1 outside range, 1 critical) as Lab Login?"
  );
  // No signed-in name: the clause is left out, nothing invented.
  expect(releasePrompt({ results: 2, outside: 0, critical: 0, by: null })).toBe("Release 2 results (0 outside range, 0 critical)?");
  expect(releasePrompt({ results: 2, outside: 0, critical: 0, by: "  " })).toBe("Release 2 results (0 outside range, 0 critical)?");
});

test("D-43: Release Report goes through the inline confirm; the release form is otherwise unchanged", () => {
  const page = code(PAGE);
  // The form: its hook, its two hidden fields, and the confirm in place of the bare button.
  expect(page).toMatch(/<form action=\{releaseLabReport\} data-release-form/);
  expect(page).toContain('<input type="hidden" name="labOrderId" value={order.id} />');
  expect(page).toContain('<input type="hidden" name="basis" value={ctx.revisions.length} />');
  expect(page).toMatch(
    /<ConfirmSubmit\s+prompt=\{releasePrompt\(\{ results: results\.length, outside: abnormal, critical, by: user\?\.name \}\)\}\s+buttonClassName="w-full"\s*>\s*Release Report\s*<\/ConfirmSubmit>/
  );
  expect(page, "no bare one-press release button").not.toMatch(/<SubmitButton[^>]*>\s*Release Report/);
  // Read with the form scan: no one-line field and no guard; two submit buttons, both the
  // confirm control's (the button, then Confirm). Back is type="button".
  const release = scanFiles(new Project(REPO), [path.join(REPO, PAGE)]).filter((f) => f.actions.includes("releaseLabReport"));
  expect(release).toHaveLength(1);
  expect(oneLineFields(release[0])).toEqual([]);
  expect(release[0].controls.filter((c) => c.kind === "guard")).toEqual([]);
  expect(release[0].controls.filter((c) => c.kind === "submit")).toHaveLength(2);
});

test("D-43: the confirm control asks on the first press and sends only on Confirm", () => {
  const src = read(CONFIRM);
  const body = code(CONFIRM);
  expect(src.trimStart().startsWith('"use client"'), "a client component").toBe(true);
  // The first press: the browser's own checks run first; then the question, not the submit.
  expect(body).toMatch(/if \(form && !form\.checkValidity\(\)\) return;\s*e\.preventDefault\(\);\s*setConfirming\(true\);/);
  expect(body).toContain("<SubmitButton variant={variant} size={size} className={buttonClassName} onClick={ask}>");
  // The question is a group named by its words; Confirm is a SubmitButton; Back never submits; Escape goes back.
  expect(body).toMatch(/role="group"\s+aria-labelledby=\{promptId\}/);
  expect(body).toMatch(/<SubmitButton\s+variant=\{variant\}\s+size=\{size\}\s+aria-describedby=\{promptId\}/);
  expect(body).toContain('<Button ref={backRef} type="button"');
  expect(body).toContain('if (e.key === "Escape")');
  // It renders buttons only: no form and no field of its own.
  expect(body).not.toMatch(/<form[\s>]/);
  expect(body).not.toMatch(/<(input|Input|select|Select|textarea|Textarea)[\s>]/);
  // The hook: idle in the server HTML, ready once the script runs, confirming while it asks.
  expect(body).toContain('data-confirm-submit={confirming ? "confirming" : ready ? "ready" : "idle"}');
  // No em dash in what it says.
  expect(src.includes(String.fromCharCode(0x2014)), "no em dash").toBe(false);
});

test("UI-30: the correction and amendment form sits behind a closed disclosure; its guard and fields are unchanged", () => {
  const page = code(PAGE);
  // A native disclosure, closed on arrival (no `open`), its summary saying what it opens.
  expect(page).toMatch(/<details data-revision-disclosure className="group\/revise">/);
  expect(page).not.toMatch(/<details[^>]*\bopen\b/);
  expect(page).toContain('{amending ? "Amend a released result…" : "Correct a value before release…"}');
  // The form around it: same action, hook and hidden fields; NoImplicitSubmit first, one button.
  expect(page).toMatch(
    /<form action=\{amending \? amendLabResult : correctLabResult\} data-revision-form=\{stage\}[^>]*>\s*<NoImplicitSubmit \/>\s*<input type="hidden" name="labOrderId" value=\{ctx\.order\.id\} \/>\s*<input type="hidden" name="basis" value=\{ctx\.revisions\.length\} \/>/
  );
  const forms = scanFiles(new Project(REPO), [path.join(REPO, PAGE)]).filter(
    (f) => f.actions.includes("correctLabResult") || f.actions.includes("amendLabResult")
  );
  expect(forms).toHaveLength(1);
  const [revise] = forms;
  expect(revise.controls[0]?.kind, "the guard is the first submit control").toBe("guard");
  expect(revise.controls.filter((c) => c.kind === "submit"), "one real button (Save Correction or Amend Result)").toHaveLength(1);
  // The one-line fields are still the new value (per analyte) and the note.
  // (The scan names a field by its `name`; `{{id}}` is the per-analyte `name={id}`, c_0, c_1, ...)
  expect(oneLineFields(revise).map((o) => o.label).sort()).toEqual(["Input note", "Input {{id}}"].sort());
});

test("UI-30: below 1280px the release panel is ordered straight after the results", () => {
  const page = code(PAGE);
  // Each column's wrapper steps aside below xl, so the panels' order decides the reading order.
  expect(page.match(/className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-stack"/g)).toHaveLength(2);
  expect(page).toMatch(/<Panel\s+title="Results"[\s\S]*?className="order-1"/);
  expect(page).toMatch(/<Panel title="Release" className="order-2"/);
  expect(page).toMatch(/data-revision-form=\{stage\} className="order-3 min-w-0"/);
  expect(page).toMatch(/title="Changes to These Results"[\s\S]*?className="order-4"/);
  expect(page).toMatch(/<Panel title="Investigation" className="order-5"/);
  expect(page).toMatch(/<Panel title="Specimen" className="order-5"/);
});

test("D10: below 1280px the release panel follows the results, so its words point nowhere (no left or right)", () => {
  const page = code(PAGE);
  expect(page).not.toMatch(/\b(on|to) the (left|right)\b/i);
  expect(page).toContain(
    '"Enter the analyte values first. The laboratory then releases the report. Until then it cannot be printed."'
  );
});

test("the screen's source: no page breadcrumb, the shared set, no local rail copy, type on the tokens", () => {
  const page = code(PAGE);
  expect(page, "no page breadcrumb (the app header's is the one breadcrumb navigation)").not.toContain("breadcrumb=");
  // The way back to the bench, where the page breadcrumb's link used to be (the wave's one BackLink).
  expect(page).toContain('<BackLink href="/lab/results">Back to Result Entry</BackLink>');
  // The rails are the shared rail list; the lab's local copy is gone (WAVE-PLAN 12).
  expect(page).toContain('import { RailList, RailRow } from "@/components/ui/rail-list";');
  const labUi = code("src/app/(app)/lab/_lib/ui.tsx");
  expect(labUi).not.toMatch(/function RailRow\b/);
  expect(labUi).not.toMatch(/function RailList\b/);
  // Titles are the shared Panel titles with their basis (no hand-rolled 12px h2s); statuses are pills.
  expect(page).not.toMatch(/<h2\b/);
  expect(page).toMatch(/<StatusPill tone="warn">Not yet released<\/StatusPill>/);
  // Type on the tokens: no px font sizes in the page (UI-43), and no em dash in the files of this track.
  expect(page).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
  for (const file of [PAGE, CONFIRM, "src/app/(app)/lab/_lib/release-prompt.ts"]) {
    expect(read(file).includes(String.fromCharCode(0x2014)), `${file} has no em dash`).toBe(false);
  }
});

test("the screen's test hooks and accessible names are kept", () => {
  const page = code(PAGE);
  for (const hook of [
    "data-result-row={r.analyte}",
    "data-revision={v.stage}",
    "data-revision-form={stage}",
    "<RailList data-entered-by",
    "data-release-form",
  ]) {
    expect(page, hook).toContain(hook);
  }
  // The analyte fields keep their names and their visually hidden labels.
  expect(page).toContain("name={`v_${i}`}");
  expect(page).toContain("{`New value for ${a.name}`}");
  expect(page).toContain('name="reason"');
  expect(page).toContain('name="note"');
  // The panel titles the specs find (panel()).
  for (const title of [
    '"Sample Not Collected"',
    '"Collect Sample"',
    '"Awaiting Results"',
    '"Enter Results"',
    '"Results"',
    '"Changes to These Results"',
    '"Amend Released Result" : "Correct a Value"',
    '"Release"',
    '"Investigation"',
    '"Specimen"',
  ]) {
    expect(page, title).toContain(`title=${title.startsWith('"Amend') ? `{amending ? ${title}}` : title}`);
  }
  // The prompt fields keep their italic opt-in (ui-safety-cues).
  expect(page).toContain('className={cn(CELL_CONTROL, "w-[194px] text-caption", PROMPT_PLACEHOLDER)}');
});
