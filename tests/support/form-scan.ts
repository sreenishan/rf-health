import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * A static reading of every `<form>` in the application's TSX, for the rule
 * that Enter never submits a consequential form (tests/no-implicit-submit.spec.ts).
 *
 * For each form it lists, in tree order, the controls that decide what Enter
 * does: the submit buttons (the first one is the button Enter presses), the
 * `<NoImplicitSubmit />` guard, and the one-line fields (an `<input>` that
 * submits its form on Enter). It looks through the components a form renders
 * (a local function, or one imported from `src` by `@/...` or a relative
 * path), placing a component's `children` and JSX props where the component
 * renders them, so a field or a button inside `<Field>`, `<NoteActionBar>` or
 * a confirm control is found where the browser would find it. It also looks
 * through a helper rendered in place: a JSX value (`{fields}`) or a function
 * called for its JSX (`{slotFields({...})}`, `{rows.map(renderRow)}`),
 * declared in an enclosing scope or imported, read where it is rendered and
 * not where it is declared.
 *
 * It is a reading of the source, not a renderer: every branch of a condition
 * counts, and a dynamic `type` is a one-line field unless all its literal
 * values are other types.
 */

/**
 * Input types the browser submits a form from on Enter (HTML: "fields that
 * block implicit submission"). In a guarded form, the guard's disabled default
 * button stops Enter in the text-type ones (text, number, email, tel, search,
 * url, password) and its Enter key handler in the date and time ones, which
 * the browser lets past a disabled default (src/components/no-implicit-submit.tsx).
 */
export const ONE_LINE_TYPES = new Set([
  "text",
  "number",
  "date",
  "time",
  "email",
  "tel",
  "search",
  "url",
  "password",
  "datetime-local",
  "month",
  "week",
]);

/** Elements that are a button: a native one, the design-system Button and SubmitButton (both default to submit in a form). */
const BUTTON_TAGS = new Set(["button", "Button", "SubmitButton"]);
/** Elements that are a field: the native input and the design-system Input (which spreads its props onto one). */
const INPUT_TAGS = new Set(["input", "Input"]);
/** Multi-line or choice controls: Enter in them never submits; nothing inside them matters. */
const LEAF_TAGS = new Set(["textarea", "Textarea", "select", "Select"]);
/** The guard (src/components/no-implicit-submit.tsx). */
export const GUARD_TAG = "NoImplicitSubmit";

export type Control =
  /** `<NoImplicitSubmit />`: a disabled default button, so Enter submits nothing. */
  | { kind: "guard"; line: number; file: string }
  /** A submit button. `formAction` holds the identifiers of its own formAction, if any. */
  | { kind: "submit"; label: string; formAction: string[]; disabled: boolean; line: number; file: string }
  /** A one-line field: Enter in it submits the form (through its default button). */
  | { kind: "oneLine"; label: string; line: number; file: string };

export type ScannedForm = {
  /** Repo-relative, with forward slashes. */
  file: string;
  line: number;
  /** The identifiers in the form's `action` expression (a server action, or a URL for a GET form). */
  actions: string[];
  /** A GET form (`method="get"`): a search or a filter, which sends the browser to a URL and writes nothing. */
  get: boolean;
  /** In tree order. */
  controls: Control[];
};

type Slot = { nodes: ts.Node[]; ctx: Ctx; used: boolean };
type Ctx = { project: Project; sf: ts.SourceFile; slots: Map<string, Slot>; propsName?: string; stack: string[] };
type Component = { sf: ts.SourceFile; fn: ts.SignatureDeclaration & { body?: ts.Node } };

const MAX_DEPTH = 12;

/** The repo-relative path of a file, with forward slashes. */
function rel(repo: string, file: string): string {
  return path.relative(repo, file).split(path.sep).join("/");
}

/** Every `.tsx` file under `dir`, recursively. */
export function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.name.endsWith(".tsx")) out.push(p);
  }
  return out.sort();
}

export class Project {
  private sources = new Map<string, ts.SourceFile | null>();

  /**
   * @param repo the repository root (`@/` is `<repo>/src`).
   * @param virtual source text by absolute path, read in place of the disk (the self-test's samples).
   */
  constructor(
    readonly repo: string,
    private virtual: Record<string, string> = {}
  ) {}

  source(file: string): ts.SourceFile | null {
    const key = path.resolve(file);
    if (!this.sources.has(key)) {
      const text = this.virtual[key] ?? (fs.existsSync(key) ? fs.readFileSync(key, "utf8") : null);
      const kind = key.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      this.sources.set(key, text === null ? null : ts.createSourceFile(key, text, ts.ScriptTarget.Latest, true, kind));
    }
    return this.sources.get(key) ?? null;
  }

  /** A module specifier from `from` to a file of the app, or null for a package. */
  resolveModule(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(this.repo, "src", spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else return null;
    for (const cand of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
      const key = path.resolve(cand);
      if (this.virtual[key] !== undefined) return key;
      if (fs.existsSync(key) && fs.statSync(key).isFile()) return key;
    }
    return null;
  }

  /** The component a JSX tag names in `sf`: a local function, or one imported from the app. */
  component(sf: ts.SourceFile, name: string, depth = 0): Component | null {
    if (depth > 4) return null;
    const local = declaredIn(sf, name, false);
    if (local) return { sf, fn: local };
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause) continue;
      const clause = st.importClause;
      let exported: string | null = null;
      if (clause.name?.text === name) exported = "default";
      const named = clause.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) if (el.name.text === name) exported = (el.propertyName ?? el.name).text;
      }
      if (!exported) continue;
      const target = this.resolveModule(sf.fileName, st.moduleSpecifier.text);
      const tsf = target ? this.source(target) : null;
      return tsf ? this.exportedComponent(tsf, exported, depth + 1) : null;
    }
    return null;
  }

  private exportedComponent(sf: ts.SourceFile, name: string, depth: number): Component | null {
    const own = declaredIn(sf, name, true);
    if (own) return { sf, fn: own };
    for (const st of sf.statements) {
      if (!ts.isExportDeclaration(st) || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
      for (const el of st.exportClause.elements) {
        if (el.name.text !== name) continue;
        const inner = (el.propertyName ?? el.name).text;
        if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
          const target = this.resolveModule(sf.fileName, st.moduleSpecifier.text);
          const tsf = target ? this.source(target) : null;
          return tsf ? this.exportedComponent(tsf, inner, depth + 1) : null;
        }
        return this.component(sf, inner, depth + 1);
      }
    }
    return null;
  }
}

function hasExport(node: ts.Node): boolean {
  return (ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function hasDefault(node: ts.Node): boolean {
  return (ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
}

/** The function behind a component's initializer: an arrow or function, or the one wrapped by forwardRef/memo. */
function functionOf(init: ts.Expression | undefined): (ts.SignatureDeclaration & { body?: ts.Node }) | null {
  if (!init) return null;
  if (ts.isParenthesizedExpression(init)) return functionOf(init.expression);
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
  if (ts.isCallExpression(init)) {
    for (const arg of init.arguments) {
      const fn = functionOf(arg);
      if (fn) return fn;
    }
  }
  return null;
}

/** A top-level function component named `name` in `sf` (`exported`: only an exported one, or the default export). */
function declaredIn(sf: ts.SourceFile, name: string, exported: boolean): (ts.SignatureDeclaration & { body?: ts.Node }) | null {
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.body) {
      if (name === "default" ? hasDefault(st) : st.name?.text === name && (!exported || hasExport(st))) return st;
    }
    if (ts.isVariableStatement(st) && (!exported || hasExport(st))) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return functionOf(d.initializer);
      }
    }
    if (name === "default" && ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
      return declaredIn(sf, st.expression.text, false);
    }
  }
  return null;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function tagName(el: ts.JsxElement | ts.JsxSelfClosingElement): string {
  const tag = ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName;
  return tag.getText();
}

function attributesOf(el: ts.JsxElement | ts.JsxSelfClosingElement): ts.JsxAttributes {
  return ts.isJsxElement(el) ? el.openingElement.attributes : el.attributes;
}

/** An attribute by name: undefined when absent; `true` for a bare attribute; else its initializer. */
function attr(el: ts.JsxElement | ts.JsxSelfClosingElement, name: string): ts.JsxAttributeValue | true | undefined {
  for (const p of attributesOf(el).properties) {
    if (ts.isJsxAttribute(p) && p.name.getText() === name) return p.initializer ?? true;
  }
  return undefined;
}

/** A string literal attribute's value; null when it is dynamic; undefined when absent. */
function literalAttr(el: ts.JsxElement | ts.JsxSelfClosingElement, name: string): string | null | undefined {
  const v = attr(el, name);
  if (v === undefined) return undefined;
  if (v === true) return null;
  if (ts.isStringLiteral(v)) return v.text;
  if (ts.isJsxExpression(v) && v.expression && (ts.isStringLiteral(v.expression) || ts.isNoSubstitutionTemplateLiteral(v.expression))) {
    return v.expression.text;
  }
  return null;
}

/** Every string literal inside a node. */
function literalsIn(node: ts.Node): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** Every identifier inside a node (the names an `action` or `formAction` expression refers to). */
export function identifiersIn(node: ts.Node | undefined): string[] {
  const out: string[] = [];
  if (!node) return out;
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return [...new Set(out)];
}

function attrIdentifiers(el: ts.JsxElement | ts.JsxSelfClosingElement, name: string): string[] {
  const v = attr(el, name);
  return v === undefined || v === true ? [] : identifiersIn(v);
}

/** The visible text of a button (its JSX text and literal strings), for messages. */
function textOf(el: ts.JsxElement | ts.JsxSelfClosingElement): string {
  if (!ts.isJsxElement(el)) return literalAttr(el, "value") ?? "";
  const parts: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n)) parts.push(n.text);
    else if (ts.isStringLiteral(n) && ts.isJsxExpression(n.parent)) parts.push(n.text);
    ts.forEachChild(n, visit);
  };
  el.children.forEach(visit);
  return parts
    .join(" ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether a field of this JSX element is a one-line field. */
function isOneLine(el: ts.JsxElement | ts.JsxSelfClosingElement): boolean {
  const v = attr(el, "type");
  if (v === undefined) return true;
  const t = literalAttr(el, "type");
  if (typeof t === "string") return ONE_LINE_TYPES.has(t.toLowerCase());
  // Dynamic: one-line unless every literal it can take is another type.
  const lits = v === true ? [] : literalsIn(v);
  return lits.length === 0 || lits.some((l) => ONE_LINE_TYPES.has(l.toLowerCase()));
}

/** Whether a button element submits its form. */
function isSubmit(el: ts.JsxElement | ts.JsxSelfClosingElement): boolean {
  const t = literalAttr(el, "type");
  if (t === undefined || t === null) return true;
  return t.toLowerCase() === "submit";
}

function isLogical(op: ts.SyntaxKind): boolean {
  return op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken;
}

/**
 * Whether `id` stands where its value is rendered: `{x}`, `{c ? x : y}`,
 * `{c && x}`. With `returned`, also where a function returns it (`return x`,
 * `() => x`): a helper's own return, or a `.map` callback's.
 */
function inRenderPosition(id: ts.Node, returned = false): boolean {
  const p = id.parent;
  if (!p) return false;
  if (ts.isJsxExpression(p)) return true;
  if (returned && (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === id))) return true;
  if (ts.isParenthesizedExpression(p)) return inRenderPosition(p, returned);
  if (ts.isConditionalExpression(p)) return (p.whenTrue === id || p.whenFalse === id) && inRenderPosition(p, returned);
  if (ts.isBinaryExpression(p)) return isLogical(p.operatorToken.kind) && p.right === id && inRenderPosition(p, returned);
  return false;
}

/* ── Helpers rendered in place ───────────────────────────────────────────── */

type FnLike = ts.SignatureDeclaration & { body?: ts.Node };
type Declared = ts.VariableDeclaration | ts.FunctionDeclaration;

/** A scope whose statements can declare a helper. */
function isScope(n: ts.Node): n is ts.Block | ts.SourceFile | ts.ModuleBlock | ts.CaseClause | ts.DefaultClause {
  return ts.isBlock(n) || ts.isSourceFile(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n);
}

/** Whether a binding (a parameter, a destructured const) binds `name`. */
function bindsName(b: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(b)) return b.text === name;
  return b.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name, name));
}

/**
 * The declaration `id` refers to: a `const`/`let` or a function declared in a
 * scope around it, the nearest first. "bound" when a parameter or a
 * destructuring binds the name first (a prop, a `.map` item, a hook's value:
 * not a helper); null when nothing in the file declares it (an import, a
 * global).
 */
function declarationOf(id: ts.Identifier): Declared | "bound" | null {
  const name = id.text;
  for (let scope: ts.Node | undefined = id.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => bindsName(p.name, name))) return "bound";
    if (!isScope(scope)) continue;
    for (const st of scope.statements) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st;
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return d;
        if (bindsName(d.name, name)) return "bound";
      }
    }
  }
  return null;
}

/** The function a declaration holds (a function declaration, or a const set to an arrow or function), if any. */
function functionDeclared(decl: Declared): FnLike | null {
  return ts.isFunctionDeclaration(decl) ? decl : functionOf(decl.initializer);
}

/**
 * How `id` is rendered, if it is: called for its JSX (`{fields()}`, or
 * `{rows.map(renderRow)}`, once per row), or as a value (`{fields}`).
 */
function renderUse(id: ts.Identifier): "call" | "value" | null {
  const p = id.parent;
  if (ts.isCallExpression(p) && p.expression === id) return inRenderPosition(p, true) ? "call" : null;
  if (
    ts.isCallExpression(p) &&
    p.arguments[0] === id &&
    ts.isPropertyAccessExpression(p.expression) &&
    (p.expression.name.text === "map" || p.expression.name.text === "flatMap")
  ) {
    return inRenderPosition(p, true) ? "call" : null;
  }
  return inRenderPosition(id, true) ? "value" : null;
}

/** Whether a use fits a declaration: a function is called, a value is rendered as it is. */
function fits(use: "call" | "value", decl: Declared): boolean {
  return (use === "call") === (functionDeclared(decl) !== null);
}

const renderedAt = new WeakMap<ts.Node, boolean>();
/**
 * Whether a declaration is rendered by name in its scope. Its JSX is then
 * read where it is rendered, in tree order there, and not where it is
 * declared (a button declared above the guard but rendered after it comes
 * after it).
 */
function renderedByName(decl: Declared): boolean {
  const known = renderedAt.get(decl);
  if (known !== undefined) return known;
  const name = decl.name && ts.isIdentifier(decl.name) ? decl.name.text : undefined;
  let scope: ts.Node | undefined = decl.parent;
  while (scope && !isScope(scope)) scope = scope.parent;
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === name && n !== decl.name) {
      const use = renderUse(n);
      found = !!use && fits(use, decl) && declarationOf(n) === decl;
    } else ts.forEachChild(n, visit);
  };
  if (name && scope) visit(scope);
  renderedAt.set(decl, found);
  return found;
}

/**
 * The helper `id` names, read where it is rendered (`use`): a value's
 * initializer, or a function's body. A helper declared inside a function sees
 * the slots of the component around it (it can render `children`); one
 * declared at the top of a file, or imported, sees none. False when `id`
 * names no helper the scan can read that way, or one it is already inside
 * (the recursion guard).
 */
function walkHelper(id: ts.Identifier, use: "call" | "value", ctx: Ctx, out: Control[]): boolean {
  const found = declarationOf(id);
  if (found === "bound") return false;
  let target: { sf: ts.SourceFile; at: ts.Node; fn: FnLike | null; value?: ts.Expression; local: boolean };
  if (found) {
    if (!fits(use, found)) return false;
    let local = false;
    for (let a: ts.Node | undefined = found.parent; a && !local; a = a.parent) local = ts.isFunctionLike(a);
    target = {
      sf: found.getSourceFile(),
      at: found,
      fn: functionDeclared(found),
      value: ts.isVariableDeclaration(found) ? found.initializer : undefined,
      local,
    };
  } else {
    // An imported function called for its JSX.
    const comp = use === "call" ? ctx.project.component(id.getSourceFile(), id.text) : null;
    if (!comp) return false;
    target = { sf: comp.sf, at: comp.fn, fn: comp.fn, local: false };
  }
  const body = target.fn ? target.fn.body : target.value;
  if (!body) return false;
  const key = `helper ${target.sf.fileName}:${target.at.pos}`;
  if (ctx.stack.length >= MAX_DEPTH || ctx.stack.includes(key)) return false;
  const inner: Ctx = target.local
    ? { ...ctx, sf: target.sf, stack: [...ctx.stack, key] }
    : { project: ctx.project, sf: target.sf, slots: new Map(), stack: [...ctx.stack, key] };
  if (ts.isBlock(body)) walk(body, inner, out);
  else walkRendered(body as ts.Expression, inner, out);
  return true;
}

/** An expression rendered where it stands: a helper's value, or what an arrow returns. */
function walkRendered(expr: ts.Expression, ctx: Ctx, out: Control[]): void {
  if (ts.isParenthesizedExpression(expr)) return walkRendered(expr.expression, ctx, out);
  if (ts.isConditionalExpression(expr)) {
    walkRendered(expr.whenTrue, ctx, out);
    walkRendered(expr.whenFalse, ctx, out);
    return;
  }
  if (ts.isBinaryExpression(expr) && isLogical(expr.operatorToken.kind)) return walkRendered(expr.right, ctx, out);
  if (ts.isIdentifier(expr) && walkHelper(expr, "value", ctx, out)) return;
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression) && walkHelper(expr.expression, "call", ctx, out)) {
    for (const a of expr.arguments) walk(a, ctx, out);
    return;
  }
  walk(expr, ctx, out);
}

/** The prop a node refers to in its component (`children`, or `props.children`), if it is a slot. */
function slotOf(node: ts.Node, ctx: Ctx): Slot | undefined {
  if (ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node.parent)) return ctx.slots.get(node.text);
  if (
    ts.isPropertyAccessExpression(node) &&
    ctx.propsName &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === ctx.propsName
  ) {
    return ctx.slots.get(`${ctx.propsName}.${node.name.text}`);
  }
  return undefined;
}

function walk(node: ts.Node, ctx: Ctx, out: Control[]): void {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    walkElement(node, ctx, out);
    return;
  }
  const slot = slotOf(node, ctx);
  if (slot && !slot.used && inRenderPosition(node)) {
    slot.used = true;
    for (const n of slot.nodes) walk(n, slot.ctx, out);
    return;
  }
  // A helper rendered here: read it here.
  if (ts.isIdentifier(node)) {
    const use = renderUse(node);
    if (use && walkHelper(node, use, ctx, out)) return;
  }
  // A helper rendered by name elsewhere in its scope: read there, not here.
  if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && renderedByName(node)) return;
  ts.forEachChild(node, (n) => walk(n, ctx, out));
}

function walkElement(el: ts.JsxElement | ts.JsxSelfClosingElement, ctx: Ctx, out: Control[]): void {
  const tag = tagName(el);
  const at = { line: lineOf(ctx.sf, el), file: rel(ctx.project.repo, ctx.sf.fileName) };
  if (tag === "form") return; // a form inside a form is a separate form (and invalid HTML)
  if (tag === GUARD_TAG) {
    out.push({ kind: "guard", ...at });
    return;
  }
  if (BUTTON_TAGS.has(tag)) {
    if (isSubmit(el)) {
      out.push({
        kind: "submit",
        label: textOf(el),
        formAction: attrIdentifiers(el, "formAction"),
        disabled: attr(el, "disabled") === true,
        ...at,
      });
    }
    return;
  }
  if (INPUT_TAGS.has(tag)) {
    const t = literalAttr(el, "type")?.toLowerCase();
    if (t === "submit" || t === "image") {
      out.push({ kind: "submit", label: textOf(el), formAction: attrIdentifiers(el, "formAction"), disabled: attr(el, "disabled") === true, ...at });
    } else if (isOneLine(el)) {
      const name = literalAttr(el, "name");
      const nameText = name ?? (attr(el, "name") === undefined ? "(no name)" : `{${(attr(el, "name") as ts.Node).getText(ctx.sf)}}`);
      out.push({ kind: "oneLine", label: `${tag} ${nameText}`, ...at });
    }
    return;
  }
  if (LEAF_TAGS.has(tag)) return;

  const children: ts.Node[] = ts.isJsxElement(el) ? [...el.children] : [];
  const props = attributesOf(el).properties;
  const isComponent = /^[A-Z]/.test(tag) && !tag.includes(".");
  const comp = isComponent && ctx.stack.length < MAX_DEPTH && !ctx.stack.includes(tag) ? ctx.project.component(ctx.sf, tag) : null;
  if (!comp || !comp.fn.body) {
    // A host element, or a component the scan cannot see into: its props' JSX, then its children.
    for (const p of props) if (ts.isJsxAttribute(p) && p.initializer) walk(p.initializer, ctx, out);
    for (const c of children) walk(c, ctx, out);
    return;
  }

  // Slots: the props this element passes, by the names the component reads them by.
  const passed = new Map<string, ts.Node[]>();
  for (const p of props) if (ts.isJsxAttribute(p) && p.initializer) passed.set(p.name.getText(), [p.initializer]);
  if (children.length > 0) passed.set("children", children);
  const slots = new Map<string, Slot>();
  const fresh: Slot[] = [];
  const param = comp.fn.parameters[0];
  let propsName: string | undefined;
  if (param && ts.isObjectBindingPattern(param.name)) {
    for (const b of param.name.elements) {
      if (!ts.isIdentifier(b.name)) continue;
      const prop = (b.propertyName ?? b.name).getText();
      const nodes = passed.get(prop);
      if (nodes) {
        const s: Slot = { nodes, ctx, used: false };
        slots.set(b.name.text, s);
        fresh.push(s);
      }
    }
  } else if (param && ts.isIdentifier(param.name)) {
    propsName = param.name.text;
    for (const [prop, nodes] of passed) {
      const s: Slot = { nodes, ctx, used: false };
      slots.set(`${propsName}.${prop}`, s);
      fresh.push(s);
    }
  }
  const inner: Ctx = { project: ctx.project, sf: comp.sf, slots, propsName, stack: [...ctx.stack, tag] };
  walk(comp.fn.body, inner, out);
  // Props the component renders in a way the scan cannot place (React.cloneElement, a variable): after its own content.
  for (const s of fresh) if (!s.used) for (const n of s.nodes) walk(n, ctx, out);
  // A prop it never reads by name (passed through a spread): the same.
  for (const [prop, nodes] of passed) {
    const read = [...slots.keys()].some((k) => k === prop || k === `${propsName}.${prop}` || slots.get(k)?.nodes === nodes);
    if (!read) for (const n of nodes) walk(n, ctx, out);
  }
}

/** Every `<form>` in the given source files. */
export function scanFiles(project: Project, files: string[]): ScannedForm[] {
  const forms: ScannedForm[] = [];
  for (const file of files) {
    const sf = project.source(file);
    if (!sf) continue;
    const visit = (n: ts.Node) => {
      if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && tagName(n) === "form") {
        const controls: Control[] = [];
        const ctx: Ctx = { project, sf, slots: new Map(), stack: [] };
        if (ts.isJsxElement(n)) for (const c of n.children) walk(c, ctx, controls);
        forms.push({
          file: rel(project.repo, file),
          line: lineOf(sf, n),
          actions: attrIdentifiers(n, "action"),
          get: literalAttr(n, "method")?.toLowerCase() === "get",
          controls,
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return forms;
}

/** The first submit control of a form (the guard, or the button Enter would press), if any. */
export function firstSubmit(f: ScannedForm): Control | undefined {
  return f.controls.find((c) => c.kind === "guard" || c.kind === "submit");
}

/** The button Enter would press without a guard: the first real submit button. */
export function defaultButton(f: ScannedForm): Extract<Control, { kind: "submit" }> | undefined {
  return f.controls.find((c): c is Extract<Control, { kind: "submit" }> => c.kind === "submit");
}

/** The one-line fields of a form. */
export function oneLineFields(f: ScannedForm): Extract<Control, { kind: "oneLine" }>[] {
  return f.controls.filter((c): c is Extract<Control, { kind: "oneLine" }> => c.kind === "oneLine");
}

/** The actions a form sends on Enter: its own action, or its default button's formAction. */
export function enterActions(f: ScannedForm): string[] {
  return [...new Set([...f.actions, ...(defaultButton(f)?.formAction ?? [])])];
}
