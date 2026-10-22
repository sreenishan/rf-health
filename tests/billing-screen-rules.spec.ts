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

test("D-43: no em dash in the questions or the screen", () => {
  const dash = String.fromCharCode(0x2014);
  for (const file of [PAGE, CONFIRM, "src/app/(app)/billing/_lib/confirm-prompts.ts"]) {
    expect(read(file).includes(dash), `${file}: no em dash`).toBe(false);
  }
});
