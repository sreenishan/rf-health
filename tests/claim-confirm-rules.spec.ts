import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { oneLineFields, Project, scanFiles } from "./support/form-scan";
import { submitClaimPrompt } from "../src/app/(app)/insurance/_lib/confirm-prompts";

/**
 * Owner decision D-43, option A (UI-23; D3-3 in the UI Batch 2/3 report), on
 * the claim screen (/insurance/claims/[encounterId]), read from the source (no
 * server, no browser): Submit Claim, a one-way commit, goes through the inline
 * "Confirm · Back" control (src/components/confirm-submit.tsx). The first
 * press asks, with the figures the Raise Claim panel shows; only Confirm sends
 * the form, and the form itself (its action, its one-time token, the hidden
 * encounterId) is unchanged. The browser half is
 * tests/insurance-screens.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/insurance/claims/[encounterId]/page.tsx";
const PROMPTS = "src/app/(app)/insurance/_lib/confirm-prompts.ts";
const CONFIRM = "src/components/confirm-submit.tsx";
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** The source without its comments (JSX comments first), for rules about what the page draws. */
const code = (p: string) =>
  read(p)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("D-43: Submit Claim's question names the claim, the payer, the amount and the bill it locks", () => {
  expect(
    submitClaimPrompt({ claimNo: "RFH/CL/2026/00012", payer: "Arogya TPA Services", amount: 4250, billNo: "RFH/B/2026/00012" })
  ).toBe(
    "Submit claim RFH/CL/2026/00012 to Arogya TPA Services for ₹4,250? Once it is filed, bill RFH/B/2026/00012 can no longer be voided."
  );
  // Indian grouping; a revised bill's number as the bill prints it.
  expect(
    submitClaimPrompt({ claimNo: "RFH/CL/2026/00038", payer: "Star Corporate Care", amount: 125000, billNo: "RFH/B/2026/00038-R1" })
  ).toBe(
    "Submit claim RFH/CL/2026/00038 to Star Corporate Care for ₹1,25,000? Once it is filed, bill RFH/B/2026/00038-R1 can no longer be voided."
  );
});

test("D-43: what the question says about voiding is the billing desk's own rule", () => {
  // voidBill refuses any bill with a claim filed against it, whatever the claim's state.
  const billing = read("src/app/actions/billing.ts");
  expect(billing).toContain("An insurance claim has been filed against this bill. Resolve the claim before voiding.");
  expect(billing).toMatch(/\.from\(claim\)\s*\.where\(eq\(claim\.encounterId, encounterId\)\)/);
});

test("D-43: Submit Claim goes through the inline confirm; its form is otherwise unchanged", () => {
  const page = code(PAGE);
  expect(page).toContain('import { ConfirmSubmit } from "@/components/confirm-submit";');
  expect(page).toContain('import { submitClaimPrompt } from "../../_lib/confirm-prompts";');

  // The number the claim gets if submitted now: one value, on the panel and in the question.
  expect(page).toContain("const nextClaimNo = claimNo(encounterId, new Date());");
  expect(page).toContain('<Fact label="Claim No." value={nextClaimNo} />');

  // The form: its action, its token, the hidden encounterId, and the confirm in place of the bare button.
  expect(page).toMatch(
    /<form action=\{submitClaim\} data-submit-claim-form[^>]*>\s*<SubmissionToken \/>\s*<input type="hidden" name="encounterId" value=\{encounterId\} \/>\s*<ConfirmSubmit\s+prompt=\{submitClaimPrompt\(\{\s*claimNo: nextClaimNo,\s*payer: payer\.name,\s*amount: claimable,\s*billNo: billNumber,\s*\}\)\}\s*>\s*Submit Claim · \{inr\(claimable\)\}\s*<\/ConfirmSubmit>\s*<\/form>/
  );
  expect(page, "no bare one-press Submit Claim").not.toMatch(/<SubmitButton[^>]*>\s*Submit Claim/);
  // Offered as before: on a final bill with something for the payer to pay.
  expect(page).toContain("{isBilled && billNumber && claimable > 0 ? (");

  // Read with the form scan: no one-line field and no guard; two submit buttons, both the
  // confirm control's (the button, then Confirm). Back is type="button".
  const forms = scanFiles(new Project(REPO), [path.join(REPO, PAGE)]).filter((f) => f.actions.includes("submitClaim"));
  expect(forms, "submitClaim: one form").toHaveLength(1);
  expect(oneLineFields(forms[0]), "no one-line field").toEqual([]);
  expect(forms[0].controls.filter((c) => c.kind === "guard"), "no guard").toEqual([]);
  expect(forms[0].controls.filter((c) => c.kind === "submit"), "the button and Confirm").toHaveLength(2);
});

test("D-43: the confirm control asks on the first press and sends only on Confirm", () => {
  const body = code(CONFIRM);
  expect(read(CONFIRM).trimStart().startsWith('"use client"'), "a client component").toBe(true);
  // The browser's own checks run first; then the question, not the submit.
  expect(body).toMatch(/if \(form && !form\.checkValidity\(\)\) return;\s*e\.preventDefault\(\);\s*setConfirming\(true\);/);
  // The question is a group named by its words; Confirm is a SubmitButton; Back never submits; Escape goes back.
  expect(body).toMatch(/role="group"\s+aria-labelledby=\{promptId\}/);
  expect(body).toContain('<Button ref={backRef} type="button"');
  expect(body).toContain('if (e.key === "Escape")');
  // Buttons only: no form and no field of its own.
  expect(body).not.toMatch(/<form[\s>]/);
  expect(body).not.toMatch(/<(input|Input|select|Select|textarea|Textarea)[\s>]/);
  // The hook: idle in the server HTML, ready once the script runs, confirming while it asks.
  expect(body).toContain('data-confirm-submit={confirming ? "confirming" : ready ? "ready" : "idle"}');
});

test("D-43: the other insurance commits are unchanged: no confirm on the outcome or the pre-authorisation forms", () => {
  // D-43 names Submit Claim only on these screens; the outcome forms keep their Enter guard and buttons.
  const claim = code(PAGE);
  expect(claim.match(/<ConfirmSubmit\b/g) ?? [], "one confirm on the claim screen").toHaveLength(1);
  expect(claim).toMatch(/<form action=\{recordClaimOutcome\}[^>]*>\s*<NoImplicitSubmit \/>/);
  const preauth = code("src/app/(app)/insurance/[encounterId]/page.tsx");
  expect(preauth).not.toMatch(/ConfirmSubmit/);
  expect(preauth).toMatch(/<form action=\{decidePreauth\}[^>]*>\s*<NoImplicitSubmit \/>/);
});

test("D-43: no em dash in the question, the control or the screen", () => {
  const dash = String.fromCharCode(0x2014);
  for (const file of [PROMPTS, CONFIRM]) expect(read(file).includes(dash), `${file}: no em dash`).toBe(false);
  // The screen's own words (its comments carry section marks).
  expect(code(PAGE).includes(dash), `${PAGE}: no em dash outside comments`).toBe(false);
});
