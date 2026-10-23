import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";

/**
 * UI-34 (go-ahead G-09; CD-5 in the UI Batch 2/3 report): the field captions of
 * the billing, insurance and pharmacy screens are tied to their controls.
 *
 * Those screens caption their compact forms with `Cap`, one in each module
 * (billing/_lib/figures.tsx, insurance/_lib/ui.tsx and pharmacy/_lib/ui.tsx
 * until Wave 6). It rendered a `<label>` with no `htmlFor` and no control
 * inside it, so a screen reader could not name the field ("Estimated amount ₹"
 * was read as an unnamed spin button). Now `Cap` takes a required `htmlFor`
 * and the control carries the matching `id`. Since Wave 6 (UI-34, WAVE-PLAN
 * section 12) the billing and insurance screens caption the same fields with
 * the shared `Label htmlFor` (@/components/ui/field) and keep no `Cap` of
 * their own; the same rule reads their `<Label>`s.
 *
 * This is the rule over the source, read with the TypeScript compiler (no
 * server, no browser):
 * - each `Cap` renders `<label htmlFor={htmlFor}>`, and `htmlFor` is a required prop;
 * - the billing and insurance modules keep no `Cap`: their screens use the
 *   shared `Label`;
 * - every `<Cap>` in src/app and src/components (and every `<Label>` of the
 *   billing and insurance screens) names, in `htmlFor`, the id of
 *   the control that follows it as its next element (an input, select,
 *   textarea or output, the labelable elements these forms use), written the
 *   same way in both places;
 * - a fixed id is used once in its file, and an id written as a template
 *   carries a value (the row's id), so a control drawn once per row gets its
 *   own id;
 * - there are 22 of them, the count the report found.
 *
 * A self-test runs the same rule on small samples and proves it reports a
 * caption with no `htmlFor`, one naming another control, and a fixed id used
 * twice. On a running server, tests/field-captions-labels.spec.ts finds the
 * controls with `getByLabel`.
 */

const REPO = path.resolve(__dirname, "..");
const SOURCES = [path.join(REPO, "src", "app"), path.join(REPO, "src", "components")];

const CAP_MODULES = ["src/app/(app)/pharmacy/_lib/ui.tsx"];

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

/** The screens whose captions are the shared `<Label htmlFor>` rather than a `<Cap>`. */
const LABEL_CAPTION_FILES = new Set([...BILLING_LABEL_FILES, ...INSURANCE_LABEL_FILES]);

/** The caption element of a file: `Label` on the billing and insurance screens, `Cap` everywhere else. */
const captionTag = (file: string) => (LABEL_CAPTION_FILES.has(file) ? "Label" : "Cap");

/** The captions of each screen, as the report counted them (22 in all). */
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
  "src/app/(app)/pharmacy/[encounterId]/page.tsx": ["Reason for the change"],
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

/** The caption's visible text. */
function textOf(el: Jsx): string {
  if (!ts.isJsxElement(el)) return "";
  return el.children
    .map((c) => (ts.isJsxText(c) ? c.text : ""))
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

/** Every caption (`<Cap>`, or `<Label>` on the billing and insurance screens) in a source file, each with what is wrong with it (null when it names its control). */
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

test("each Cap renders a label tied to its control by a required htmlFor", () => {
  for (const file of CAP_MODULES) {
    const sf = parse(path.join(REPO, file));
    const cap = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "Cap");
    expect(cap, `${file} declares Cap`).toBeTruthy();

    // The prop is required: a caption cannot be written without naming its control.
    const param = cap!.parameters[0];
    const type = param?.type;
    expect(type && ts.isTypeLiteralNode(type), `${file}: Cap's props are a type literal`).toBe(true);
    const prop = (type as ts.TypeLiteralNode).members.find(
      (m): m is ts.PropertySignature => ts.isPropertySignature(m) && m.name.getText() === "htmlFor"
    );
    expect(prop, `${file}: Cap has an htmlFor prop`).toBeTruthy();
    expect(prop!.questionToken, `${file}: htmlFor is required`).toBeUndefined();
    expect(prop!.type?.getText(), `${file}: htmlFor is a string`).toBe("string");

    // It renders one <label>, with htmlFor={htmlFor}.
    const labels: Jsx[] = [];
    const visit = (n: ts.Node) => {
      if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && tagOf(n) === "label") labels.push(n);
      ts.forEachChild(n, visit);
    };
    visit(cap!);
    expect(labels, `${file}: Cap renders one label`).toHaveLength(1);
    expect(valueOf(attrOf(labels[0], "htmlFor"))?.text, `${file}: the label's htmlFor`).toBe("htmlFor");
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

test("the 22 captions of the billing, insurance and pharmacy screens are all covered", () => {
  // The billing screen's 6 and the insurance desk's 8 are their <Label>s (Wave 6); pharmacy's 8 are <Cap>s.
  const byFile: Record<string, string[]> = {};
  for (const c of captions()) (byFile[c.file] ??= []).push(c.text);
  expect(byFile).toEqual(EXPECTED);
  expect(Object.values(byFile).flat()).toHaveLength(22);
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
