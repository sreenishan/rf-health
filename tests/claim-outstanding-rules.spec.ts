import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { outstandingAfter, wholeRupees } from "../src/app/(app)/insurance/_lib/outstanding";

/**
 * Owner decision D-17, option A (GAP-071; D3-4 in the UI Batch 2/3 report),
 * the claim line: on the claim screen (/insurance/claims/[encounterId]) the
 * settlement's two amounts start empty (as released, tests/insurance-amounts
 * and insurance-amounts-rules), and a live "Outstanding after this" line under
 * them says what the claim will still be owed once the settlement is recorded
 * with the amounts as typed. Checked without a server:
 *
 * - The rule (src/app/(app)/insurance/_lib/outstanding.ts) reads the two
 *   fields exactly as the server records them (recordClaimOutcome in
 *   src/app/actions/insurance.ts: whole rupees, never negative, the settled
 *   amount capped at the claim, the disallowed amount at what the settled
 *   amount leaves, an empty field as 0), and what it leaves is what
 *   `recovery()` reports once the claim is closed.
 * - The line (src/app/(app)/insurance/_lib/outstanding-after.tsx) is an
 *   `<output>` naming the two fields: no name, no field, no button, so it is
 *   part of no submission and the form's Enter guard and buttons stay as
 *   they were.
 * - The claim screen renders it inside the outcome form, under the two
 *   amounts it names.
 *
 * The screen itself is driven in tests/insurance-screens.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const CLAIM = "src/app/(app)/insurance/claims/[encounterId]/page.tsx";
const LINE = "src/app/(app)/insurance/_lib/outstanding-after.tsx";

test("both amounts empty: the whole claim is outstanding", () => {
  expect(outstandingAfter(42_500, "", "")).toEqual({ settled: 0, disallowed: 0, outstanding: 42_500 });
  expect(outstandingAfter(42_500, null, undefined).outstanding).toBe(42_500);
});

test("what is neither settled nor disallowed stays outstanding", () => {
  expect(outstandingAfter(42_500, "40000", "").outstanding).toBe(2_500);
  expect(outstandingAfter(42_500, "40000", "1500")).toEqual({ settled: 40_000, disallowed: 1_500, outstanding: 1_000 });
  expect(outstandingAfter(42_500, "", "2500").outstanding).toBe(40_000);
  // Settled in full, nothing disallowed: nil.
  expect(outstandingAfter(42_500, "42500", "0").outstanding).toBe(0);
});

test("read as the server records them: capped, whole, never negative", () => {
  // More than the claim is recorded as the claim.
  expect(outstandingAfter(42_500, "50000", "")).toEqual({ settled: 42_500, disallowed: 0, outstanding: 0 });
  // The disallowed amount is capped at what the settled amount leaves.
  expect(outstandingAfter(42_500, "40000", "9000")).toEqual({ settled: 40_000, disallowed: 2_500, outstanding: 0 });
  // Whole rupees, as typed and rounded; a negative or a word counts as nothing.
  expect(outstandingAfter(1_000, "100.6", "").settled).toBe(101);
  expect(outstandingAfter(1_000, "-50", "-1").outstanding).toBe(1_000);
  expect(outstandingAfter(1_000, "abc", "").outstanding).toBe(1_000);
  expect(wholeRupees("12.4")).toBe(12);
  expect(wholeRupees("12.4", 10)).toBe(10);
  expect(wholeRupees("")).toBe(0);
});

test("the same reading as recordClaimOutcome, and the same outstanding as recovery()", () => {
  const server = read("src/app/actions/insurance.ts");
  // The server's rupees(), line for line.
  expect(server).toContain("const n = Math.max(0, Math.round(Number(value)) || 0);");
  expect(server).toContain("return cap === undefined ? n : Math.min(n, cap);");
  // Settled capped at the claim; disallowed at what the settled amount leaves.
  expect(server).toMatch(/settledAmount = rupees\(formData\.get\("settledAmount"\), existing\.claimedAmount\)/);
  expect(server).toMatch(/disallowedAmount = rupees\(\s*formData\.get\("disallowedAmount"\),\s*existing\.claimedAmount - settledAmount\s*\)/);
  // The rule's own reading, line for line.
  const rule = read("src/app/(app)/insurance/_lib/outstanding.ts");
  expect(rule).toContain("const n = Math.max(0, Math.round(Number(value)) || 0);");
  expect(rule).toContain("return cap === undefined ? n : Math.min(n, cap);");
  // What the closed claim then reports.
  expect(read("src/app/(app)/insurance/_lib/data.ts")).toContain(
    "outstanding: Math.max(0, c.claimedAmount - settled - disallowed),"
  );
  expect(rule).toContain("outstanding: Math.max(0, claimed - settled - disallowed)");
});

test("the line shows only: an output naming the two fields, nothing that is sent or pressed", () => {
  const text = read(LINE);
  expect(text.startsWith('"use client";'), "a client component").toBe(true);
  expect(text).toMatch(/<output\s/);
  expect(text).toContain("htmlFor={`${settledField} ${disallowedField}`}");
  expect(text).toContain("data-outstanding-after");
  expect(text).toContain("data-outstanding-amount");
  expect(text).toContain(">Outstanding after this<");
  // Not part of any submission, and nothing to press or type in.
  expect(text).not.toMatch(/\bname=/);
  expect(text).not.toMatch(/<(input|Input|button|Button|SubmitButton|select|textarea)\b/);
  // It reads the form's own fields as they change (and after a reset); it writes nothing into them.
  expect(text).toContain('addEventListener("input", read)');
  expect(text).toContain('addEventListener("reset", afterReset)');
  expect(text).not.toMatch(/\.value\s*=/);
  expect(text, "no em dash").not.toContain("—");
});

test("the claim screen shows it in the outcome form, under the two amounts it names", () => {
  const page = read(CLAIM);
  const form = page.indexOf("<form action={recordClaimOutcome}");
  const settled = page.indexOf('id="claim-settled"');
  const disallowed = page.indexOf('id="claim-disallowed"');
  const line = page.indexOf("<OutstandingAfter");
  const end = page.indexOf("</form>", form);
  expect(form, "the outcome form").toBeGreaterThan(-1);
  expect(settled).toBeGreaterThan(form);
  expect(disallowed).toBeGreaterThan(settled);
  expect(line, "after both amounts").toBeGreaterThan(disallowed);
  expect(line, "inside the outcome form").toBeLessThan(end);
  expect(page).toMatch(
    /<OutstandingAfter\s+claimed=\{cl\.claimedAmount\}\s+settledField="claim-settled"\s+disallowedField="claim-disallowed"\s*\/>/
  );
  expect(page).toContain('import { OutstandingAfter } from "../../_lib/outstanding-after";');
});
