import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { oneLineFields, Project, scanFiles } from "./support/form-scan";
import { finalBillPrompt, voidBillPrompt } from "../src/app/(app)/billing/_lib/confirm-prompts";

/**
 * Wave 6, track 2: the billing screen (/billing/[encounterId]) on the shared
 * design system, read from the source (no server, no browser). The browser
 * half is tests/billing-final-confirm.spec.ts.
 *
 *  - D-43 (owner decision A): Generate Final Bill and Void Bill go through the
 *    inline "Confirm · Back" control (src/components/confirm-submit.tsx),
 *    which asks on the first press with the figures on the screen, and sends
 *    the form only on Confirm. The two forms themselves (action, hidden
 *    encounterId, the void's required reason) are unchanged.
 *  - The redesign (presentation only): no page breadcrumb (the app header's is
 *    the one), the way back as the heading's action; the shared pieces in
 *    place of billing's own copies (WAVE-PLAN section 12: RailList/RailRow,
 *    LedgerRow, Progress for the payer split, StatValue for the figures,
 *    Label htmlFor for the captions); panel titles on the shared CardTitle
 *    rather than hand-rolled 12px h2s; type on the tokens, no px font
 *    literals; and every hook the other specs read kept (data-* attributes,
 *    the ledger's seven columns, UI-17's layout classes).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/billing/[encounterId]/page.tsx";
const CONFIRM = "src/components/confirm-submit.tsx";
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** The source without its comments, for rules about what the page draws. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/* ── D-43: the inline confirm on the two one-way commits ─────────────────── */

test("D-43: the final bill's question says what is raised: the gross, the lines and the balance", () => {
  expect(finalBillPrompt({ gross: 4250, lines: 6, balance: 1250, excess: false })).toBe(
    "Generate the final bill for ₹4,250 (6 lines, balance payable ₹1,250)? Its charges are then final."
  );
  // One line; the advance held exceeds the patient share.
  expect(finalBillPrompt({ gross: 600, lines: 1, balance: 400, excess: true })).toBe(
    "Generate the final bill for ₹600 (1 line, excess advance ₹400)? Its charges are then final."
  );
  // Indian grouping, and a balance of nothing (the payer bears it all).
  expect(finalBillPrompt({ gross: 125000, lines: 12, balance: 0, excess: false })).toBe(
    "Generate the final bill for ₹1,25,000 (12 lines, balance payable ₹0)? Its charges are then final."
  );
});

test("D-43: the void's question names the bill and its gross", () => {
  expect(voidBillPrompt({ billNo: "RFH/B/2026/00012", gross: 4250 })).toBe(
    "Void bill RFH/B/2026/00012 for ₹4,250? It stays on record and the visit reopens for billing."
  );
  expect(voidBillPrompt({ billNo: "RFH/B/2026/00012-R1", gross: 600 })).toBe(
    "Void bill RFH/B/2026/00012-R1 for ₹600? It stays on record and the visit reopens for billing."
  );
});

test("D-43: Generate Final Bill and Void Bill go through the inline confirm; their forms are otherwise unchanged", () => {
  const page = code(PAGE);
  expect(page).toContain('import { ConfirmSubmit } from "@/components/confirm-submit";');

  // Generate Final Bill: the form, its hidden encounterId, and the confirm in place of the bare button.
  expect(page).toMatch(
    /<form action=\{generateFinalBill\} data-final-bill-form>\s*<input type="hidden" name="encounterId" value=\{encounterId\} \/>\s*<ConfirmSubmit\s+prompt=\{finalBillPrompt\(\{\s*gross: summary\.gross,\s*lines: summary\.lines\.length,\s*balance,\s*excess: isExcess,\s*\}\)\}\s+buttonClassName="w-full"\s*>\s*Generate Final Bill\s*<\/ConfirmSubmit>\s*<\/form>/
  );
  expect(page, "no bare one-press Generate Final Bill").not.toMatch(/<SubmitButton[^>]*>\s*Generate Final Bill/);

  // Void Bill: the form, its hidden encounterId, the required reason with none chosen, and the confirm (danger).
  expect(page).toMatch(/<form action=\{voidBill\} data-void-bill-form>\s*<input type="hidden" name="encounterId" value=\{enc\.id\} \/>/);
  expect(page).toMatch(/<Select name="reason" required defaultValue="">/);
  expect(page).toMatch(
    /<ConfirmSubmit\s+variant="danger"\s+prompt=\{voidBillPrompt\(\{ billNo: billNumber, gross: summary\.gross \}\)\}\s*>\s*<Ban size=\{15\} strokeWidth=\{2\} \/>\s*Void Bill\s*<\/ConfirmSubmit>/
  );
  expect(page, "no bare one-press Void Bill").not.toMatch(/<SubmitButton[^>]*>\s*(<Ban[^>]*\/>\s*)?Void Bill/);

  // Read with the form scan: no one-line field and no guard; two submit buttons, both the
  // confirm control's (the button, then Confirm). Back is type="button".
  const forms = scanFiles(new Project(REPO), [path.join(REPO, PAGE)]);
  for (const action of ["generateFinalBill", "voidBill"]) {
    const form = forms.filter((f) => f.actions.includes(action));
    expect(form, `${action}: one form`).toHaveLength(1);
    expect(oneLineFields(form[0]), `${action}: no one-line field`).toEqual([]);
    expect(form[0].controls.filter((c) => c.kind === "guard"), `${action}: no guard`).toEqual([]);
    expect(form[0].controls.filter((c) => c.kind === "submit"), `${action}: the button and Confirm`).toHaveLength(2);
  }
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
});

/* ── The redesign: presentation only ─────────────────────────────────────── */

const FIGURES = "src/app/(app)/billing/_lib/figures.tsx";

test("no page breadcrumb: the way back to the worklist is the heading's action", () => {
  const page = code(PAGE);
  const header = page.match(/<PageHeader[\s\S]*?\/>\s*\n\s*<PatientHeader/)?.[0] ?? "";
  expect(header, "the page heading").not.toBe("");
  expect(header, "no breadcrumb prop").not.toMatch(/\bbreadcrumb=/);
  expect(header).toContain('title="Post Charges"');
  expect(header).toMatch(
    /actions=\{\s*<Link href="\/billing" className=\{buttonVariants\(\{ variant: "ghost" \}\)\}>\s*<ArrowLeft size=\{15\} strokeWidth=\{2\} aria-hidden \/>\s*Back to Billable Encounters\s*<\/Link>\s*\}/
  );
});

test("billing keeps no copy of a shared piece: rail rows, ledger rows, split bar and captions are the shared set", () => {
  // The module declares only the Figure adapter and the payer split; none of the replaced copies.
  const figures = code(FIGURES);
  for (const copy of ["Cap", "SplitBar", "LedgerRow", "RailRow", "RailList"]) {
    expect(figures, `${FIGURES}: no ${copy}`).not.toMatch(new RegExp(`function ${copy}\\b`));
  }
  // Figure, kept only while the worklist and the bill history import it (Wave 6 T1 moves them onto the
  // shared set, after which it can go), is the shared StatValue with no look of its own. The split is the
  // shared Progress.
  if (/function Figure\b/.test(figures)) {
    expect(figures).toMatch(
      /return \(?\s*<StatValue label=\{label\} value=\{value\} note=\{note\} tone=\{tone\} size=\{FIGURE_SIZE\[size\]\} className=\{className\} \/>\s*\)?;/
    );
  }
  expect(figures).toContain('import { Progress } from "@/components/ui/progress";');
  expect(figures).toMatch(/<Progress\s+total=\{payer \+ patient\}/);

  // The screen takes each piece from the shared set.
  const page = code(PAGE);
  expect(page).toContain('import { LedgerRow } from "@/components/ui/ledger-row";');
  expect(page).toContain('import { RailList, RailRow } from "@/components/ui/rail-list";');
  expect(page).toContain('import { Input, Label, Select } from "@/components/ui/field";');
  expect(page).toContain('import { FIGURE_SIZE, FigureValue, StatValue } from "@/components/ui/stat";');
  expect(page).toContain('import { PayerPatientSplit } from "../_lib/figures";');
  expect(page, "no SplitBar left").not.toMatch(/<SplitBar\b/);
  expect(page, "no Cap left").not.toMatch(/<Cap\b/);
  expect(page).toMatch(/<StatValue\s+label="Gross charges posted"\s+value=\{inr\(summary\.gross\)\}\s+size="lg"/);
});

test("panel titles are the shared CardTitle and the type is on the tokens", () => {
  const page = code(PAGE);
  // No hand-rolled panel heading and no px font size: the type scale's tokens only.
  expect(page, "no hand-rolled 12px h2").not.toMatch(/<h2 className="[^"]*text-\[/);
  expect(page, "no px font sizes").not.toMatch(/text-\[\d+(\.\d+)?px\]/);
  // Tailwind's numeric steps are 3.25px here: px values and tokens only (p-0 is nothing at any root size).
  expect(page, "no numeric spacing steps").not.toMatch(/\b(?:p|px|py|pt|pb|m|mt|mb|ml|gap|space-y|h)-[1-9](?:\.\d)?\b/);
  // String titles with their basis beside them.
  for (const title of ["Add Charge", "Posted Charges", "Prescriptions"]) {
    expect(page, title).toMatch(new RegExp(`<Panel\\s+title="${title}"\\s+note=`));
  }
  expect(page).toMatch(/<CardTitle\s+title="Unbilled Items"/);
});

test("every hook the specs read is kept: data attributes, the ledger's columns, the layout of UI-17", () => {
  const page = code(PAGE);
  for (const hook of [
    "data-bill-layout",
    "data-bill-rail",
    "data-add-charge",
    "data-possibly-charged",
    "data-reversal-hint",
    "data-running-note",
    "data-line-id={l.id}",
    "data-source={`${item.sourceKind}:${item.sourceId}`}",
    'data-running={item.running ? "" : undefined}',
  ]) {
    expect(page, hook).toContain(hook);
  }
  // Two columns from xl with the rail sticky only there; the Add Charge row by its own width (UI-17).
  expect(page).toContain("xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]");
  expect(page).toContain("xl:sticky xl:top-[184px]");
  expect(page).toContain("@min-[680px]:grid-cols-[minmax(0,1fr)_140px_58px_104px_auto]");
  // The posted ledger keeps its seven columns, in order, and its totals row its seven cells.
  const head = page.match(/<TH className="w-\[44px\]">#<\/TH>[\s\S]*?<\/tr>/)?.[0] ?? "";
  expect([...head.matchAll(/<TH\b[^>]*>\s*([^<]*?)\s*<\/TH>/g)].map((m) => m[1])).toEqual([
    "#",
    "Description",
    "Qty",
    "Rate",
    "Amount",
    "Payer",
    "Patient",
  ]);
  const foot = page.match(/<tfoot className="border-t-2 border-ink">[\s\S]*?<\/tfoot>/)?.[0] ?? "";
  expect(foot.match(/<TD\b/g) ?? []).toHaveLength(7);
  expect(foot).toContain("Gross Total");
  // The NoImplicitSubmit guards stay first in their forms.
  expect(page).toMatch(/<form\s+action=\{addManualLine\}\s+data-add-charge[^>]*>\s*<NoImplicitSubmit \/>/);
  expect(page).toMatch(/<form\s+action=\{reverseBillLine\}[^>]*>\s*<NoImplicitSubmit \/>/);
});

test("D-43: no em dash in the questions or the screen", () => {
  const dash = String.fromCharCode(0x2014);
  for (const file of [PAGE, CONFIRM, "src/app/(app)/billing/_lib/confirm-prompts.ts"]) {
    expect(read(file).includes(dash), `${file}: no em dash`).toBe(false);
  }
});
