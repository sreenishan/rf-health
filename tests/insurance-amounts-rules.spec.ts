import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";

/**
 * Owner decision D-17, option A (GAP-071), checked in the source without a
 * browser: the insurance amounts start empty, each is required for the
 * outcome that uses it, and the outcomes that use none skip the check.
 *
 * - Pre-authorisation (src/app/(app)/insurance/[encounterId]/page.tsx): the
 *   Estimate and the Amount approved carry no value; both are required; the
 *   suggested estimate is offered through UseSuggested ("Use"), never as a
 *   value. Approve in Full (the server takes the estimate) and Record
 *   Rejection (nothing approved) are `formNoValidate`; Approve Partially is
 *   not.
 * - Claim (src/app/(app)/insurance/claims/[encounterId]/page.tsx): Settled and
 *   Disallowed carry no value and are required; Payer Raised Query and Record
 *   Rejection are `formNoValidate`; Record Settlement is not.
 *
 * The screens are driven in tests/insurance-amounts.spec.ts. Source only;
 * nothing is read from or written to the demo.
 */

const REPO = path.resolve(__dirname, "..");
const PREAUTH = "src/app/(app)/insurance/[encounterId]/page.tsx";
const CLAIM = "src/app/(app)/insurance/claims/[encounterId]/page.tsx";

type El = { tag: string; attrs: Map<string, string> };

/** Every JSX element of a file, with its attributes as written (`true` for a bare one). */
function elementsOf(file: string): El[] {
  const sf = ts.createSourceFile(file, fs.readFileSync(path.join(REPO, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: El[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const open = ts.isJsxElement(n) ? n.openingElement : n;
      const attrs = new Map<string, string>();
      for (const p of open.attributes.properties) {
        if (!ts.isJsxAttribute(p)) continue;
        const init = p.initializer;
        attrs.set(
          p.name.getText(),
          !init ? "true" : ts.isStringLiteral(init) ? init.text : ts.isJsxExpression(init) && init.expression ? init.expression.getText() : ""
        );
      }
      out.push({ tag: open.tagName.getText(), attrs });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function field(els: El[], name: string): El {
  const found = els.filter((e) => (e.tag === "Input" || e.tag === "input") && e.attrs.get("name") === name);
  expect(found, `one field named ${name}`).toHaveLength(1);
  return found[0];
}

function button(els: El[], name: string, value: string): El {
  const found = els.filter((e) => e.tag === "SubmitButton" && e.attrs.get("name") === name && e.attrs.get("value") === value);
  expect(found, `one ${name}=${value} button`).toHaveLength(1);
  return found[0];
}

function startsEmptyAndRequired(f: El, what: string) {
  expect(f.attrs.has("defaultValue"), `${what} has no default value`).toBe(false);
  expect(f.attrs.has("value"), `${what} has no value`).toBe(false);
  expect(f.attrs.get("required"), `${what} is required`).toBe("true");
}

test("pre-authorisation: the estimate and the approved amount start empty and are required", () => {
  const els = elementsOf(PREAUTH);
  startsEmptyAndRequired(field(els, "estimatedAmount"), "the Estimate");
  startsEmptyAndRequired(field(els, "approvedAmount"), "the Amount approved");

  // The suggestion is a "Use" for the estimate's own field, never a value.
  const estimateId = field(els, "estimatedAmount").attrs.get("id");
  const use = els.filter((e) => e.tag === "UseSuggested");
  expect(use).toHaveLength(1);
  expect(estimateId, "the Estimate has an id").toBeTruthy();
  expect(use[0].attrs.get("target")).toBe(estimateId);
  expect(use[0].attrs.get("value")).toBe("suggestEstimate(billSoFar)");
});

test("pre-authorisation: only Approve Partially needs the amount", () => {
  const els = elementsOf(PREAUTH);
  expect(button(els, "decision", "approved").attrs.get("formNoValidate"), "Approve in Full").toBe("true");
  expect(button(els, "decision", "rejected").attrs.get("formNoValidate"), "Record Rejection").toBe("true");
  expect(button(els, "decision", "partially_approved").attrs.has("formNoValidate"), "Approve Partially").toBe(false);
});

test("claim: Settled and Disallowed start empty and are required; only Record Settlement needs them", () => {
  const els = elementsOf(CLAIM);
  startsEmptyAndRequired(field(els, "settledAmount"), "Settled");
  startsEmptyAndRequired(field(els, "disallowedAmount"), "Disallowed");
  expect(button(els, "outcome", "queried").attrs.get("formNoValidate"), "Payer Raised Query").toBe("true");
  expect(button(els, "outcome", "rejected").attrs.get("formNoValidate"), "Record Rejection").toBe("true");
  expect(button(els, "outcome", "settled").attrs.has("formNoValidate"), "Record Settlement").toBe(false);
});

test("the Use hint fills only when pressed: a plain button, copying into the field it names", () => {
  const file = "src/app/(app)/insurance/_lib/use-suggested.tsx";
  const text = fs.readFileSync(path.join(REPO, file), "utf8");
  expect(text.startsWith('"use client";'), "a client component").toBe(true);
  const els = elementsOf(file);
  const buttons = els.filter((e) => e.tag === "button");
  expect(buttons).toHaveLength(1);
  // type="button": never a submit button of the form it sits in.
  expect(buttons[0].attrs.get("type")).toBe("button");
  expect(buttons[0].attrs.get("onClick"), "it fills the field on click").toContain("document.getElementById(target)");
  // Nothing in it runs on render: no effect, no state.
  expect(text).not.toMatch(/use(Effect|LayoutEffect|State)\b/);
});
