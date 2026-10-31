import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";

/**
 * UI-34 (go-ahead G-09; CD-5 in the UI Batch 2/3 report): the field captions of
 * the billing, insurance and pharmacy screens are tied to their controls.
 *
 * Those screens caption their compact forms with `Cap`, one in each module
 * (billing/_lib/figures.tsx, insurance/_lib/ui.tsx and pharmacy/_lib/ui.tsx).
 * It rendered a `<label>` with no `htmlFor` and no control inside it, so a
 * screen reader could not name the field ("Estimated amount ₹" was read as an
 * unnamed spin button). `Cap` then took a required `htmlFor` and the control
 * the matching `id`. Since Waves 5 and 6 (UI-34, WAVE-PLAN section 12) the
 * pharmacy, billing and insurance screens caption the same fields with the
 * shared `Label htmlFor` (@/components/ui/field), and no module keeps a `Cap`
 * of its own; the same rule reads their `<Label>`s.
 *
 * This is the rule over the source, read with the TypeScript compiler (no
 * server, no browser):
 * - no module in src/app or src/components declares a `Cap` any more;
 * - the pharmacy, billing and insurance modules keep no `Cap`: their screens
 *   use the shared `Label`;
 * - every `<Cap>` in src/app and src/components (and every `<Label>` of the
 *   pharmacy, billing and insurance screens) names, in `htmlFor`, the id of
 *   the control that follows it as its next element (an input, select,
 *   textarea or output, the labelable elements these forms use), written the
 *   same way in both places;
 * - a fixed id is used once in its file, and an id written as a template
 *   carries a value (the row's id), so a control drawn once per row gets its
 *   own id;
 * - there are 24 of them: the 22 the report found, and the 2 that the
 *   pharmacy's allergy check of a stock item added (consents and patient
 *   history, OD-5c: the pharmacist's reason, and the change's own reason on
 *   that form).
 *
 * A self-test runs the same rule on small samples and proves it reports a
 * caption with no `htmlFor`, one naming another control, and a fixed id used
 * twice. On a running server, tests/field-captions-labels.spec.ts finds the
 * controls with `getByLabel`.
 */

const REPO = path.resolve(__dirname, "..");
const SOURCES = [path.join(REPO, "src", "app"), path.join(REPO, "src", "components")];

/** The pharmacy module, whose `Cap` copy Wave 5 replaced with the shared `Label` (UI-34). */
const PHARMACY_UI = "src/app/(app)/pharmacy/_lib/ui.tsx";

/** The pharmacy screens, whose captions are the shared `<Label htmlFor>` (Wave 5). */
const PHARMACY_LABEL_FILES = [
  "src/app/(app)/pharmacy/[encounterId]/page.tsx",
  "src/app/(app)/pharmacy/indents/page.tsx",
  "src/app/(app)/pharmacy/stock/page.tsx",
];

/** The billing module, whose `Cap` copy Wave 6 replaced with the shared `Label` (UI-34). */
const BILLING_FIGURES = "src/app/(app)/billing/_lib/figures.tsx";

/** The insurance module, whose `Cap` copy Wave 6 replaced with the shared `Label` (UI-34). */
const INSURANCE_UI = "src/app/(app)/insurance/_lib/ui.tsx";

/** The billing screen, whose captions are the shared `<Label htmlFor>` (Wave 6). */
const BILLING_LABEL_FILES = ["src/app/(app)/billing/[encounterId]/page.tsx"];

/** The insurance desk's screens, whose captions are the shared `<Label htmlFor>` (Wave 6). */
const INSURANCE_LABEL_FILES = [
  "src/app/(app)/insurance/[encounterId]/page.tsx",
  "src/app/(app)/insurance/claims/[encounterId]/page.tsx",
];

/** The screens whose captions are the shared `<Label htmlFor>` rather than a `<Cap>`: all 24 captions sit on these. */
const LABEL_CAPTION_FILES = new Set([...PHARMACY_LABEL_FILES, ...BILLING_LABEL_FILES, ...INSURANCE_LABEL_FILES]);

/** The caption element of a file: `Label` on the pharmacy, billing and insurance screens, `Cap` everywhere else. */
const captionTag = (file: string) => (LABEL_CAPTION_FILES.has(file) ? "Label" : "Cap");

/** The captions of each screen: the report's 22, and the pharmacy allergy check's 2 (OD-5c), 24 in all. */
const EXPECTED: Record<string, string[]> = {
  "src/app/(app)/billing/[encounterId]/page.tsx": ["Description", "Category", "Qty", "Rate ₹", "Reason", "Note (optional)"],
  "src/app/(app)/insurance/[encounterId]/page.tsx": [
    "Request No.",
    "Working diagnosis",
    "Estimated amount ₹",
    "Amount approved ₹",
    "Payer remarks",
  ],
  "src/app/(app)/insurance/claims/[encounterId]/page.tsx": ["Settled amount ₹", "Disallowed ₹", "Payer remarks"],
  // The allergy check of a stock item (OD-5c) asks for the change's reason (only when it changes a mapping) and the
  // pharmacist's reason, whose words are the shared ALLERGY_WARNING text; the dispense form's own reason follows.
  "src/app/(app)/pharmacy/[encounterId]/page.tsx": [
    "Reason for the change",
    "{ALLERGY_WARNING.pharmacistReasonLabel}",
    "Reason for the change",
  ],
  "src/app/(app)/pharmacy/indents/page.tsx": ["Ward", "Drug", "Quantity"],
  "src/app/(app)/pharmacy/stock/page.tsx": ["Drug", "Batch No.", "Quantity", "Expiry"],
};

/** The controls a caption may name: the labelable elements, native and design-system. */
const CONTROL_TAGS = new Set(["input", "Input", "select", "Select", "textarea", "Textarea", "output"]);

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement;

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.name.endsWith(".tsx")) out.push(p);
  }
  return out.sort();
}

const rel = (file: string) => path.relative(REPO, file).split(path.sep).join("/");

function parse(file: string, text = fs.readFileSync(file, "utf8")): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function tagOf(el: Jsx): string {
  return (ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName).getText();
}

function attrOf(el: Jsx, name: string): ts.JsxAttribute | undefined {
  const attrs = ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes;
  return attrs.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
}

/** An attribute's value as written: `"x"` and `{"x"}` both read `"x"`; a template keeps its text. */
function valueOf(a: ts.JsxAttribute | undefined): { text: string; template: boolean; dynamic: boolean } | null {
  const init = a?.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return { text: JSON.stringify(init.text), template: false, dynamic: false };
  if (ts.isJsxExpression(init) && init.expression) {
    const x = init.expression;
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return { text: JSON.stringify(x.text), template: false, dynamic: false };
    return { text: x.getText(), template: ts.isTemplateExpression(x), dynamic: true };
  }
  return null;
}

/** The caption's visible text; words drawn from an expression read as that expression, in braces. */
function textOf(el: Jsx): string {
  if (!ts.isJsxElement(el)) return "";
  return el.children
    .map((c) => (ts.isJsxText(c) ? c.text : ts.isJsxExpression(c) && c.expression ? `{${c.expression.getText()}}` : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** The next element after `el` among its parent's children (text, whitespace and `{/* comments *\/}` skipped). */
function nextElement(el: Jsx): Jsx | undefined {
  const parent = el.parent;
  if (!parent || !ts.isJsxElement(parent)) return undefined;
  const kids = [...parent.children];
  for (const c of kids.slice(kids.indexOf(el as ts.JsxChild) + 1)) {
    if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c)) return c;
    if (ts.isJsxExpression(c) && c.expression) return undefined; // something rendered in between
  }
  return undefined;
}

type Caption = { file: string; line: number; text: string; problem: string | null };

/** Every caption (`<Cap>`, or `<Label>` on the pharmacy, billing and insurance screens) in a source file, each with what is wrong with it (null when it names its control). */
function captionsIn(sf: ts.SourceFile, tag = captionTag(rel(sf.fileName))): Caption[] {
  const caps: Jsx[] = [];
  const ids: { text: string; template: boolean; dynamic: boolean }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      if (tagOf(n) === tag) caps.push(n);
      const id = valueOf(attrOf(n, "id"));
      if (id) ids.push(id);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);

  return caps.map((cap) => {
    const at = { file: rel(sf.fileName), line: sf.getLineAndCharacterOfPosition(cap.getStart(sf)).line + 1, text: textOf(cap) };
    const htmlFor = valueOf(attrOf(cap, "htmlFor"));
    if (!htmlFor) return { ...at, problem: "no htmlFor" };
    const control = nextElement(cap);
    if (!control) return { ...at, problem: "no control follows it" };
    if (!CONTROL_TAGS.has(tagOf(control))) return { ...at, problem: `it is followed by <${tagOf(control)}>, not a control` };
    const id = valueOf(attrOf(control, "id"));
    if (!id) return { ...at, problem: `its <${tagOf(control)}> has no id` };
    if (id.text !== htmlFor.text) return { ...at, problem: `htmlFor ${htmlFor.text} but the control's id is ${id.text}` };
    if (htmlFor.dynamic && !htmlFor.template) return { ...at, problem: `id ${htmlFor.text} is not a fixed id or a template` };
    if (!htmlFor.dynamic && ids.filter((i) => i.text === htmlFor.text).length > 1) {
      return { ...at, problem: `id ${htmlFor.text} is used more than once in the file` };
    }
    return { ...at, problem: null };
  });
}

let scanned: Caption[] | undefined;
function captions(): Caption[] {
  scanned ??= SOURCES.flatMap(tsxFiles).flatMap((f) => captionsIn(parse(f)));
  return scanned;
}

/* ── The application ─────────────────────────────────────────────────────── */

test("no module declares a Cap: every caption is the shared Label (UI-34, Waves 5 and 6)", () => {
  // The three Cap copies (pharmacy, billing, insurance) are gone; a new one
  // would bring back a second way to caption a field.
  const declaring = SOURCES.flatMap(tsxFiles)
    .filter((f) =>
      parse(f).statements.some(
        (s) =>
          (ts.isFunctionDeclaration(s) && s.name?.text === "Cap") ||
          (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText() === "Cap"))
      )
    )
    .map(rel);
  expect(declaring, "modules that declare Cap").toEqual([]);
});

test("the pharmacy keeps no Cap of its own: its screens caption with the shared Label (UI-34, Wave 5)", () => {
  const ui = parse(path.join(REPO, PHARMACY_UI));
  const declared = ui.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === "Cap");
  expect(declared, `${PHARMACY_UI} declares no Cap`).toBe(false);
  for (const file of PHARMACY_LABEL_FILES) {
    const text = fs.readFileSync(path.join(REPO, file), "utf8");
    expect(text, `${file}: no <Cap>`).not.toMatch(/<Cap\b/);
    expect(text, `${file}: Label from the shared field module`).toMatch(/import \{[^}]*\bLabel\b[^}]*\} from "@\/components\/ui\/field"/);
  }
});

test("the billing keeps no Cap of its own: its screen captions with the shared Label (UI-34, Wave 6)", () => {
  const figures = parse(path.join(REPO, BILLING_FIGURES));
  const declared = figures.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === "Cap");
  expect(declared, `${BILLING_FIGURES} declares no Cap`).toBe(false);
  for (const file of BILLING_LABEL_FILES) {
    const text = fs.readFileSync(path.join(REPO, file), "utf8");
    expect(text, `${file}: no <Cap>`).not.toMatch(/<Cap\b/);
    expect(text, `${file}: Label from the shared field module`).toMatch(/import \{[^}]*\bLabel\b[^}]*\} from "@\/components\/ui\/field"/);
  }
});

test("the insurance desk keeps no Cap of its own: its screens caption with the shared Label (UI-34, Wave 6)", () => {
  const ui = parse(path.join(REPO, INSURANCE_UI));
  const declared = ui.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === "Cap");
  expect(declared, `${INSURANCE_UI} declares no Cap`).toBe(false);
  for (const file of INSURANCE_LABEL_FILES) {
    const text = fs.readFileSync(path.join(REPO, file), "utf8");
    expect(text, `${file}: no <Cap>`).not.toMatch(/<Cap\b/);
    expect(text, `${file}: Label from the shared field module`).toMatch(/import \{[^}]*\bLabel\b[^}]*\} from "@\/components\/ui\/field"/);
  }
});

test("every caption names the control that follows it", () => {
  const wrong = captions()
    .filter((c) => c.problem)
    .map((c) => `${c.file}:${c.line} "${c.text}": ${c.problem}`);
  expect(wrong, "captions not tied to their control").toEqual([]);
});

test("the 24 captions of the billing, insurance and pharmacy screens are all covered", () => {
  // All 24 are <Label>s: the pharmacy's 8 since Wave 5 and 2 more with its allergy check (OD-5c), the billing screen's 6
  // and the insurance desk's 8 since Wave 6.
  const byFile: Record<string, string[]> = {};
  for (const c of captions()) (byFile[c.file] ??= []).push(c.text);
  expect(byFile).toEqual(EXPECTED);
  expect(Object.values(byFile).flat()).toHaveLength(24);
});

/* ── Self-test ───────────────────────────────────────────────────────────── */

test("self-test: the rule reports a caption with no htmlFor, a wrong id and a repeated id", () => {
  const sample = (body: string) =>
    captionsIn(parse(path.join(REPO, "src", "app", "__caption-sample__", "page.tsx"), `export function P() { return (${body}); }`));

  const good = sample(`
    <form>
      <div><Cap htmlFor="a-rate">Rate</Cap>{/* note */}<Input id="a-rate" name="rate" /></div>
      {lines.map((l) => (
        <div key={l.id}><Cap htmlFor={\`note-\${l.id}\`}>Note</Cap><Input id={\`note-\${l.id}\`} name="note" /></div>
      ))}
      <div><Cap htmlFor="a-no">No.</Cap><output id="a-no">12</output></div>
    </form>`);
  expect(good.map((c) => c.problem)).toEqual([null, null, null]);

  const bad = sample(`
    <form>
      <div><Cap>Rate</Cap><Input name="rate" /></div>
      <div><Cap htmlFor="b-qty">Qty</Cap><Input id="b-rate" name="qty" /></div>
      <div><Cap htmlFor="b-no">No.</Cap><p id="b-no">12</p></div>
      <div><Cap htmlFor="b-x">X</Cap><Input name="x" /></div>
      <div><Cap htmlFor="b-y">Y</Cap><Input id="b-y" name="y" /><Input id="b-y" name="y2" /></div>
      <div><Cap htmlFor={rowId}>Z</Cap><Input id={rowId} name="z" /></div>
    </form>`);
  expect(bad.map((c) => c.problem)).toEqual([
    "no htmlFor",
    'htmlFor "b-qty" but the control\'s id is "b-rate"',
    "it is followed by <p>, not a control",
    "its <Input> has no id",
    'id "b-y" is used more than once in the file',
    "id rowId is not a fixed id or a template",
  ]);
});
