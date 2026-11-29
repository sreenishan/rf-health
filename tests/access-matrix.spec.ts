import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test, type APIRequestContext, type APIResponse, type Browser, type BrowserContext } from "@playwright/test";
import { ACTION_SCREENS, NAV_BY_ROLE, canAccess, canSearchPatients, isSelfServicePath, landingFor, type Role } from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, canAct, type ActionName } from "../src/lib/action-roles";
import { MAX_ROW_ID } from "../src/lib/ids";
import { REFUSAL_REPEAT_MS } from "../src/lib/security-events";
import { RUN, loginName, registerPatient, signInAs } from "./support/journey";

/**
 * The access matrix, as a permanent regression (from the access-matrix probe
 * of the W3 verification, .harness/verify/access-matrix). Every expectation is
 * derived at run time from the rules the application itself uses, never
 * written out by hand: canAccess, landingFor and ACTION_SCREENS in
 * src/lib/access.ts, and ACTION_ROLES in src/lib/action-roles.ts. The routes
 * are read from src/app (every page.tsx and route.ts) and the server actions
 * from the build's own manifest, so a new screen, document, endpoint or action
 * is in the matrix the day it is added.
 *
 *  1. Every server action begins with its role check, `authorize([...])`, as
 *     its first statement, and ACTION_ROLES is an exact copy of that list
 *     (source, no server). The check names its own action exactly when the
 *     action is in ADMIN_REFUSED. ACTION_SCREENS screens open for exactly the
 *     roles of their action, the administrator included.
 *  2. Every server action x every role it does not allow (canAct), and signed
 *     out: a crafted post (as a form without script sends it) is refused by
 *     the role check ("Your role does not allow that action.", or sign-in),
 *     never an error, and writes nothing: no audit row, no security event
 *     other than the refusal itself (GAP-090). The administrator is in the
 *     refused set for exactly ADMIN_REFUSED (owner decision D-09, option B,
 *     P0-15: clinical records are authored by clinical roles only, and the
 *     bill is voided and reversed by billing only; G-07: now implemented), and
 *     each of those refusals is one security event naming the action.
 *  3. Every page route x every role and signed out: a screen the role may
 *     open renders; any other shows No access (signed out: sign-in), and a
 *     refused response carries no patient's UHID.
 *  4. Every API route x every role and signed out, every method. Patient
 *     search answers only PATIENT_SEARCH_ROLES (owner decision D-10); any
 *     other signed-in role is refused with nothing (no results, no phone).
 *  5. Every printed document x every role and signed out, as canAccess says:
 *     a bill prints for BILL_PRINT_ROLES only (D-10; any other role is shown
 *     No access, with no patient data); a prescription, discharge summary, lab
 *     or imaging report for CLINICAL_PRINT_ROLES (stage 2: not billing); a
 *     consent form for its own roles; signed out, sign-in.
 *
 * Ids for the dynamic routes are read off the administrator's own screens
 * (the links they show, and the links on the records they lead to); a route
 * with nothing to link to is probed with an id no row has, where a role that
 * may open it is answered "not found". One patient is registered if the
 * database has none, and one surgery case planned if it has none.
 *
 * HTTP-level throughout (signed-in request contexts, redirects not followed),
 * a few requests at a time. WRITES DATA: security events (each refusal of a
 * signed-in login, once a minute per login and target) and sign-ins; at most
 * one patient and one planned surgery case. Run on a disposable copy. It ends at least REFUSAL_REPEAT_MS
 * after its last refused action, so a spec run straight after it (one that
 * counts its own refusal events) never finds them folded into this one's.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(8 * 60_000);

const REPO = path.resolve(__dirname, "..");
const APP = path.join(REPO, "src", "app");
const ROLES = Object.keys(NAV_BY_ROLE) as Role[];
const SIGNED_OUT = "signed out" as const;
type Subject = Role | typeof SIGNED_OUT;
const SUBJECTS: Subject[] = [...ROLES, SIGNED_OUT];
const ROLE_REFUSAL = "Your role does not allow that action.";
const UHID = /RFH\/\d{4}\/\d{5}/g;
/** Requests in flight at once: the server's database pool is small. */
const PARALLEL = 6;

const baseURL = () => test.info().project.use.baseURL ?? "http://localhost:3000";

/* ── Routes and actions, from the source and the build ──────────────────── */

/** Files named `file` under `dir`, recursively. */
function filesNamed(dir: string, file: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesNamed(p, file));
    else if (e.name === file) out.push(p);
  }
  return out;
}

/** The route a file under src/app serves: route groups dropped ("/patients/[id]"). */
function routeOf(file: string): string {
  const segments = path.relative(APP, path.dirname(file)).split(path.sep);
  return "/" + segments.filter((s) => s && !/^\(.*\)$/.test(s)).join("/");
}

/** Every page.tsx: the application's screens, and its printed documents. */
function pageRoutes(): { screens: string[]; prints: string[] } {
  const all = filesNamed(APP, "page.tsx")
    .map(routeOf)
    .sort();
  return { screens: all.filter((r) => !r.startsWith("/print/")), prints: all.filter((r) => r.startsWith("/print/")) };
}

/** Every route.ts under src/app/api. */
function apiRoutes(): string[] {
  return filesNamed(path.join(APP, "api"), "route.ts").map(routeOf).sort();
}

/** "/patients/[id]/edit" -> /^\/patients\/(\d+)\/edit$/ */
function patternOf(route: string): RegExp {
  const src = route
    .split("/")
    .map((s) => (/^\[.+\]$/.test(s) ? "(\\d+)" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("\\/");
  return new RegExp(`^${src}$`);
}

const isDynamic = (route: string) => route.includes("[");

type SourceAction = { name: string; file: string; roles: string[] | null; named: string | null; first: string };

/**
 * Every exported function of src/app/actions/*.ts: its first statement, and
 * the roles of `authorize([...])` when that statement is the role check, with
 * the action's name when the check names it (`authorize(["doctor"],
 * "addPrescription")`). session.ts holds the sign-in actions, which have no
 * role to check.
 */
function sourceActions(): SourceAction[] {
  const dir = path.join(APP, "actions");
  const out: SourceAction[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    // A file-level role list the role check names by its identifier (leave.ts, feedback Step 5d:
    // `const EVERY_ROLE: Role[] = [...]`): read as its literal, so the check is still compared with ACTION_ROLES.
    const roleLists = new Map<string, string>();
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && ts.isArrayLiteralExpression(d.initializer)) {
          roleLists.set(d.name.text, d.initializer.getText(sf).replace(/\s+/g, " "));
        }
      }
    }
    for (const st of sf.statements) {
      const exported = (ts.canHaveModifiers(st) ? (ts.getModifiers(st) ?? []) : []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      // Only function declarations are server actions here; an exported arrow or class would be missed.
      expect(ts.isFunctionDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st), `${file}: an export that is not a function`).toBe(
        true
      );
      if (!ts.isFunctionDeclaration(st) || !st.name) continue;
      const written = st.body?.statements[0]?.getText(sf).replace(/\s+/g, " ") ?? "";
      const first = written.replace(/^((?:const \w+ = )?await authorize\()(\w+)(?=[,)])/, (all, head, id) => (roleLists.has(id) ? head + roleLists.get(id) : all));
      const m = /^(?:const \w+ = )?await authorize\(\[([^\]]*)\](?:, "(\w+)")?\);$/.exec(first);
      const roles = m ? [...m[1].matchAll(/"([a-z_]+)"/g)].map((r) => r[1]) : null;
      out.push({ name: st.name.text, file, roles, named: m?.[2] ?? null, first });
    }
  }
  return out;
}

type BuiltAction = { id: string; name: string; postPath: string };

/** "app/(app)/masters/security/page" -> "/masters/security" */
function routeOfWorker(worker: string): string {
  return "/" + worker.replace(/^app\//, "").replace(/\/?page$/, "").split("/").filter((s) => s && !/^\(.*\)$/.test(s)).join("/");
}

/**
 * The server actions of the build the server under test runs: id, exported
 * name, and a page that carries it to post to (a fixed address where there is
 * one; a dynamic one with any id, since the role check runs before the page).
 */
function builtActions(): BuiltAction[] {
  const candidates = [".next/server/server-reference-manifest.json", ".next/dev/server/server-reference-manifest.json"]
    .map((p) => path.join(REPO, p))
    .filter((p) => fs.existsSync(p))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  expect(candidates.length, "the build's server action manifest (.next/server/server-reference-manifest.json): build before running").toBeGreaterThan(0);
  const manifest = JSON.parse(fs.readFileSync(candidates[0], "utf8")) as {
    node: Record<string, { exportedName: string; workers: Record<string, unknown> }>;
  };
  return Object.entries(manifest.node)
    .map(([id, v]) => {
      const routes = Object.keys(v.workers).map(routeOfWorker);
      const pick = routes.find((r) => !isDynamic(r) && r !== "/login") ?? routes.find((r) => r !== "/login") ?? routes[0];
      return { id, name: v.exportedName, postPath: pick.replace(/\[[^\]]+\]/g, "1") };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ── Requests ────────────────────────────────────────────────────────────── */

type Sent = Parameters<APIRequestContext["fetch"]>[1];

/**
 * One request, redirects not followed. Each on its own connection
 * (Connection: close): a kept-alive socket the server has just closed would
 * otherwise fail now and then with ECONNRESET. A reset before an answer is
 * retried once; every request here is a read or a refused post, so sending
 * it again changes nothing.
 */
async function send(r: APIRequestContext, url: string, options: Sent = {}): Promise<APIResponse> {
  const sent = { maxRedirects: 0, failOnStatusCode: false, timeout: 60_000, ...options, headers: { Connection: "close", ...options?.headers } };
  try {
    return await r.fetch(url, sent);
  } catch (e) {
    if (!/ECONNRESET|socket hang up|EPIPE/.test(String(e))) throw e;
    return r.fetch(url, sent);
  }
}

/** Run `fn` over `items`, a few at a time, results in order. */
async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>, n = PARALLEL): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/** The flash message a response sets, decoded; "" when none. */
function flashOf(res: APIResponse): string {
  for (const h of res.headersArray()) {
    if (h.name.toLowerCase() !== "set-cookie") continue;
    const m = /^rf_flash=([^;]*)/.exec(h.value);
    if (!m?.[1]) continue;
    let v = m[1];
    for (let i = 0; i < 4 && v.startsWith("%"); i++) v = decodeURIComponent(v);
    try {
      return (JSON.parse(v) as { message: string }).message ?? "";
    } catch {
      return v;
    }
  }
  return "";
}

/**
 * What a page answered (redirects not followed): "allowed" (it rendered),
 * "not-found", "login", "no-access" (the guard, the shell, or a redirect to
 * it), "elsewhere:<path>" (a redirect anywhere else), or "error".
 */
type Seen = { verdict: string; status: number; uhids: number };

function seenOf(target: string, res: APIResponse, body: string): Seen {
  const status = res.status();
  const uhids = (body.match(UHID) ?? []).length;
  const to = (where: string) => (where === "/login" ? "login" : where === "/no-access" ? "no-access" : `elsewhere:${where}`);
  if (status >= 300 && status < 400) return { verdict: to(new URL(res.headers()["location"] ?? "", baseURL()).pathname), status, uhids };
  if (status === 404) return { verdict: "not-found", status, uhids };
  if (status !== 200) return { verdict: "error", status, uhids };
  const stream = /NEXT_REDIRECT;(?:replace|push);([^;"\\]+);/.exec(body)?.[1];
  if (stream) return { verdict: to(stream), status, uhids };
  if (target !== "/no-access" && body.includes("No access to this screen")) return { verdict: "no-access", status, uhids };
  if (/Unable to load this page|Unable to prepare this document|\\?"digest\\?":\\?"\d+/.test(body)) return { verdict: "error", status, uhids };
  if (/NEXT_HTTP_ERROR_FALLBACK;404/.test(body)) return { verdict: "not-found", status, uhids };
  return { verdict: "allowed", status, uhids };
}

async function getPage(req: APIRequestContext, target: string): Promise<Seen> {
  const res = await send(req, target);
  const body = await res.text();
  const seen = seenOf(target, res, body);
  await res.dispose();
  return seen;
}

/** Hrefs in a page's markup (addresses within the application). */
async function linksOn(req: APIRequestContext, target: string): Promise<string[]> {
  const res = await send(req, target);
  const body = res.status() === 200 ? await res.text() : "";
  await res.dispose();
  return [...body.matchAll(/href="(\/[^"#?]*)/g)].map((m) => m[1]);
}

/* ── Sessions ────────────────────────────────────────────────────────────── */

const contexts = new Map<Subject, BrowserContext>();
const req = (s: Subject): APIRequestContext => contexts.get(s)!.request;

async function signedInContext(browser: Browser, s: Subject): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: baseURL() });
  if (s !== SIGNED_OUT) {
    const page = await ctx.newPage();
    await signInAs(page, s);
    await page.close();
  }
  return ctx;
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  for (const s of SUBJECTS) contexts.set(s, await signedInContext(browser, s));
});

/** When the last refused action was posted: the spec ends a full repeat window after it. */
let lastRefusedPost = 0;

test.afterAll(async () => {
  test.setTimeout(3 * 60_000);
  // A later spec that counts its own refusal events for these logins (once a
  // minute per login and target) must not find them folded into this run's.
  const wait = lastRefusedPost + REFUSAL_REPEAT_MS + 1_000 - Date.now();
  if (lastRefusedPost > 0 && wait > 0) await new Promise((r) => setTimeout(r, wait));
  for (const ctx of contexts.values()) await ctx.close();
  contexts.clear();
});

/* ── Ids for the dynamic routes, off the administrator's screens ───────── */

/** A real id for each dynamic route, where one is linked; MAX_ROW_ID (no such row) otherwise. */
const ids = new Map<string, { path: string; real: boolean }>();

async function discoverIds(browser: Browser): Promise<void> {
  if (ids.size > 0) return;
  const { screens, prints } = pageRoutes();
  const dynamic = [...screens, ...prints].filter(isDynamic);
  const records = screens.filter(isDynamic);
  const admin = req("admin");
  const found = new Map<string, string>();
  const take = (links: string[]) => {
    for (const route of dynamic) {
      if (found.has(route)) continue;
      const hit = links.find((l) => patternOf(route).test(l));
      if (hit) found.set(route, hit);
    }
  };
  // Every fixed screen first, then the records they link to (a few of each
  // kind a round; more patient records, opened on their Documents tab, which
  // lists every document printed for the patient), until each route has a row
  // or three rounds have passed.
  const visited = new Set<string>();
  const isRecord = (l: string) => patternOf("/patients/[id]").test(l);
  const perRound = (route: string) => (route === "/patients/[id]" ? 12 : 3);
  let frontier = screens.filter((r) => !isDynamic(r));
  for (let round = 0; round < 3 && frontier.length > 0 && dynamic.some((r) => !found.has(r)); round++) {
    for (const p of frontier) visited.add(p);
    const links = [...new Set((await pool(frontier, (p) => linksOn(admin, isRecord(p) ? `${p}?tab=documents` : p))).flat())];
    take(links);
    const perRoute = new Map<string, number>();
    frontier = links.filter((l) => {
      const route = records.find((r) => patternOf(r).test(l));
      if (!route || visited.has(l) || (perRoute.get(route) ?? 0) >= perRound(route)) return false;
      perRoute.set(route, (perRoute.get(route) ?? 0) + 1);
      return true;
    });
  }
  if (!found.has("/patients/[id]")) {
    // An empty register: one patient, so the record and its lookups have a row.
    const ctx = await browser.newContext({ baseURL: baseURL() });
    const page = await ctx.newPage();
    await signInAs(page, "front_desk");
    const p = await registerPatient(page, {
      name: `Kamala Subramaniam ${RUN.slice(-4)}`,
      age: "52",
      sex: "Female",
      phone: `98${RUN}`,
      address: "No. 12, Nehru Street, Tambaram, Chennai 600045",
    });
    await ctx.close();
    found.set("/patients/[id]", `/patients/${p.id}`);
    take(await linksOn(admin, `/patients/${p.id}`));
  }
  if (!found.has("/surgeries/[id]")) {
    // No surgery case on record: the doctor plans one for that patient (it
    // stays tentative), so the case screen has a row to render.
    const patientId = found.get("/patients/[id]")!.split("/")[2];
    const page = await contexts.get("doctor")!.newPage();
    await page.goto(`/surgeries/new?patientId=${patientId}`);
    const surgeon = page.locator('select[name="surgeonId"]');
    const offered = surgeon.locator('option:not([value=""])');
    if ((await offered.count()) > 0) {
      if (!(await surgeon.inputValue())) await surgeon.selectOption((await offered.first().getAttribute("value"))!);
      await page.locator('input[name="procedureName"]').fill("Diagnostic laparoscopy");
      await page.getByRole("button", { name: "Plan Surgery" }).click();
      await page.waitForURL(/\/surgeries\/\d+$/, { timeout: 30_000 }).catch(() => {});
      const planned = new URL(page.url()).pathname;
      if (patternOf("/surgeries/[id]").test(planned)) found.set("/surgeries/[id]", planned);
    }
    await page.close();
  }
  const idIn = (route: string) => found.get(route)?.match(patternOf(route))?.[1];
  for (const route of dynamic) {
    // A route under one found (/patients/[id]/edit under /patients/[id]) takes its id.
    const parent = [...found.keys()].find((r) => r.endsWith("]") && route.startsWith(`${r}/`));
    const id = idIn(route) ?? (parent ? idIn(parent) : undefined);
    ids.set(route, { path: route.replace(/\[[^\]]+\]/g, id ?? String(MAX_ROW_ID)), real: !!id });
  }
  test.info().annotations.push({
    type: "ids",
    description: [...ids.entries()].map(([r, v]) => `${r} -> ${v.path}${v.real ? "" : " (no row linked: not-found expected)"}`).join("; "),
  });
}

/* ── Module grants (hospital feedback step 5a) ───────────────────────────── */

/**
 * The administration modules each subject's login holds. A module is not a
 * role (step 5a): an administrator's grant to one login opens a module's
 * screens for that login only, so what a role may open also depends on the
 * grants this database holds. They are read off the administrator's Module
 * Access screen (each active grant has a "Revoke <module> from <login>"
 * control), the module names from ADMIN_MODULE_LABEL in src/lib/modules.ts,
 * and each role's login from its sign-in button (the login signInAs takes).
 */
const granted = new Map<Subject, string[]>();
const modulesOf = (s: Subject): string[] => granted.get(s) ?? [];

function moduleLabels(): Map<string, string> {
  const text = fs.readFileSync(path.join(REPO, "src", "lib", "modules.ts"), "utf8");
  const block = /export const ADMIN_MODULE_LABEL[^=]*=\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
  const labels = new Map([...block.matchAll(/(\w+):\s*"([^"]+)"/g)].map((m) => [m[2], m[1]] as [string, string]));
  expect(labels.size, "ADMIN_MODULE_LABEL in src/lib/modules.ts").toBeGreaterThan(0);
  return labels;
}

async function discoverModules(browser: Browser): Promise<void> {
  if (granted.size > 0) return;
  const labels = moduleLabels();
  const res = await send(req("admin"), "/module-access");
  const body = (await res.text()).replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
  await res.dispose();
  const grants = [...body.matchAll(/aria-label="Revoke (.+?) from ([^"]+)"/g)].map((m) => ({ module: labels.get(m[1]), login: m[2] }));
  for (const g of grants) expect(g.module, `a module named on the Module Access screen`).toBeTruthy();
  const ctx = await browser.newContext({ baseURL: baseURL() });
  const page = await ctx.newPage();
  for (const role of ROLES) {
    const name = await loginName(page, role);
    granted.set(role, [...new Set(grants.filter((g) => g.login === name).map((g) => g.module!))]);
  }
  await ctx.close();
  test.info().annotations.push({
    type: "modules",
    description: ROLES.filter((r) => modulesOf(r).length > 0).map((r) => `${r}: ${modulesOf(r).join(", ")}`).join("; ") || "no grants",
  });
}

const concrete = (route: string) => (isDynamic(route) ? ids.get(route)!.path : route);
const realRow = (route: string) => !isDynamic(route) || ids.get(route)!.real;

/* ── 1 · The role check, in the source ───────────────────────────────────── */

test("every server action starts with its role check, ACTION_ROLES is an exact copy of it, and ACTION_SCREENS open for exactly their action's roles", () => {
  const actions = sourceActions();
  const sessionActions = actions.filter((a) => a.file === "session.ts");
  const checked = actions.filter((a) => a.file !== "session.ts");
  expect(sessionActions.map((a) => a.name).sort()).toEqual(["changePassword", "loginAs", "logout", "signIn"]);
  for (const a of checked) {
    expect(a.roles, `${a.file} ${a.name}: the first statement is the role check (found: ${a.first.slice(0, 100)})`).not.toBeNull();
    expect(a.roles!.length, `${a.name}: names at least one role`).toBeGreaterThan(0);
    expect(a.name in ACTION_ROLES, `${a.name} is listed in ACTION_ROLES`).toBe(true);
    expect([...(ACTION_ROLES[a.name as ActionName] as readonly string[])].sort(), `${a.name}: ACTION_ROLES matches authorize()`).toEqual(
      [...a.roles!].sort()
    );
    // D-09: the role check refuses the administrator an action that names itself
    // there and is in ADMIN_REFUSED; every listed action does. An action may name
    // only itself: authorize() refuses the administrator by ADMIN_REFUSED alone, so
    // a self-name outside it (the Step 4 ward stock actions and the Step 5
    // administration actions name themselves for the refusal's event) refuses
    // nobody more; canAct("admin", ...) below proves the administrator keeps them.
    const refused = ADMIN_REFUSED.has(a.name as ActionName);
    if (refused) expect(a.named, `${a.name}: authorize() names it (ADMIN_REFUSED)`).toBe(a.name);
    else expect([null, a.name], `${a.name}: authorize() names no action, or only itself (not in ADMIN_REFUSED)`).toContain(a.named);
    expect(canAct("admin", a.name as ActionName), `${a.name}: the administrator ${refused ? "is refused it" : "keeps it"}`).toBe(!refused);
  }
  expect(Object.keys(ACTION_ROLES).sort(), "every ACTION_ROLES entry is an action").toEqual(checked.map((a) => a.name).sort());
  // No admin-only action is refused to the administrator.
  for (const name of ADMIN_REFUSED) expect([...ACTION_ROLES[name]], `${name} is not an administrator's action`).not.toContain("admin");

  // GAP-210: a screen that only runs one action opens for exactly its roles.
  const { screens } = pageRoutes();
  for (const s of ACTION_SCREENS) {
    const routes = screens.filter((r) => s.pattern.test(r.replace(/\[[^\]]+\]/g, "1")));
    expect(routes.length, `${s.pattern} is a screen`).toBeGreaterThan(0);
    for (const route of routes) {
      for (const role of ROLES) {
        expect(canAccess(role, route.replace(/\[[^\]]+\]/g, "1")), `${role} ${route} (${s.action})`).toBe(canAct(role, s.action));
      }
    }
  }
});

/* ── 2 · Every server action x every role it does not allow ─────────────── */

/** Totals on the Audit Log: data changes, and security events other than refusals. */
async function writeTotals(): Promise<{ changes: number; events: number }> {
  const admin = req("admin");
  const total = async (q: string) => {
    const res = await send(admin, `/audit?${q}`);
    const body = await res.text();
    await res.dispose();
    const n = /data-security-event-total="(\d+)"/.exec(body)?.[1];
    expect(n, `the security events total on /audit?${q}`).toBeTruthy();
    return Number(n);
  };
  const res = await send(admin, "/audit");
  const body = await res.text();
  await res.dispose();
  const changes = /<span class="[^"]*tnum[^"]*">(\d+)<\/span>\s*(?:<!-- -->)?\s*(?:<!-- -->)?\s*changes?/.exec(body)?.[1];
  expect(changes, "the changes total on /audit").toBeTruthy();
  return { changes: Number(changes), events: (await total("view=security")) - (await total("view=security&type=access_refused")) };
}

/** The administrator's login id, off the Users master (the seeded username "admin"). */
async function adminUserId(): Promise<string> {
  const res = await send(req("admin"), "/masters/users");
  const body = await res.text();
  await res.dispose();
  const row = [...body.matchAll(/<tr\b[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes('data-username="admin"'));
  const id = row && /data-user-id="(\d+)"/.exec(row)?.[1];
  expect(id, "the administrator's row on the Users master").toBeTruthy();
  return id!;
}

/** How many refused screens and actions are on record for a login (the Audit Log's own total). */
async function refusalEventsOf(userId: string): Promise<number> {
  const res = await send(req("admin"), `/audit?view=security&type=access_refused&user=${userId}`);
  const body = await res.text();
  await res.dispose();
  const n = /data-security-event-total="(\d+)"/.exec(body)?.[1];
  expect(n, "the refusal events total on the Audit Log").toBeTruthy();
  return Number(n);
}

test("every server action x every role it does not allow, and signed out: refused by the role check, nothing written", async () => {
  const built = builtActions();
  const source = sourceActions();
  const sessionNames = new Set(source.filter((a) => a.file === "session.ts").map((a) => a.name));
  // The build carries exactly the actions in the source.
  expect(built.map((a) => a.name).sort(), "the build's actions are the source's").toEqual(source.map((a) => a.name).sort());

  // The ids are this server's: a form it serves names the same id.
  const security = built.find((a) => a.name === "saveSecurity")!;
  const html = await (await send(req("admin"), "/masters/security")).text();
  expect(html, "the server under test runs this build (saveSecurity's id on its form)").toContain(`$ACTION_ID_${security.id}`);

  const before = await writeTotals();
  const adminId = await adminUserId();
  const adminRefusalsBefore = await refusalEventsOf(adminId);
  const origin = new URL(baseURL()).origin;
  const posts = built
    .filter((a) => !sessionNames.has(a.name))
    .flatMap((a) =>
      SUBJECTS.filter((s) => s === SIGNED_OUT || !canAct(s, a.name as ActionName)).map((s) => ({ action: a, subject: s }))
    );
  expect(posts.length).toBeGreaterThan(ROLES.length * 10);
  // D-09: the administrator is refused exactly the ADMIN_REFUSED actions.
  const adminPosts = posts.filter((p) => p.subject === "admin").map((p) => p.action.name);
  expect(adminPosts.sort(), "the actions refused to the administrator").toEqual([...ADMIN_REFUSED].sort());
  const answers = await pool(posts, async ({ action, subject }) => {
    const res = await send(req(subject), action.postPath, {
      method: "POST",
      multipart: { [`$ACTION_ID_${action.id}`]: "" },
      headers: { Origin: origin },
    });
    const answer = {
      status: res.status(),
      to: new URL(res.headers()["location"] ?? "/", baseURL()).pathname,
      flash: flashOf(res),
    };
    await res.dispose();
    return answer;
  });
  lastRefusedPost = Date.now();

  const wrong: string[] = [];
  posts.forEach(({ action, subject }, i) => {
    const a = answers[i];
    const ok = subject === SIGNED_OUT ? a.status === 303 && a.to === "/login" && a.flash === "" : a.status === 303 && a.flash === ROLE_REFUSAL;
    if (!ok) wrong.push(`${action.name} as ${subject} at ${action.postPath}: ${a.status} -> ${a.to} "${a.flash}"`);
  });
  expect(wrong, `${posts.length} refused posts`).toEqual([]);

  // Nothing written but the refusals themselves.
  expect(await writeTotals(), "no audit row and no security event other than refusals").toEqual(before);
  // Each refusal of the administrator is one security event: the action names
  // itself, so a form sent without its script is recorded by name too.
  expect(await refusalEventsOf(adminId), "one refusal event for each action refused to the administrator").toBe(
    adminRefusalsBefore + ADMIN_REFUSED.size
  );
  test.info().annotations.push({
    type: "actions",
    description: `${posts.length} refused posts over ${new Set(posts.map((p) => p.action.name)).size} actions (${adminPosts.length} to the administrator); audit changes ${before.changes}, other security events ${before.events}, unchanged`,
  });
});

/* ── 3 · Every page route x every role ───────────────────────────────────── */

/** What canAccess (and the sign-in rules) say a subject gets on a screen. */
function expectedScreen(s: Subject, route: string): string {
  if (route === "/login") return "allowed";
  // A seeded database sends this set-up notice on to sign-in.
  if (route === "/not-initialised") return "login";
  if (s === SIGNED_OUT) return "login";
  if (route === "/") return `elsewhere:${landingFor(s)}`;
  return canAccess(s, concrete(route), modulesOf(s)) ? "allowed" : "no-access";
}

/**
 * A self-service record (a leave request, a staff request: step 5d and 5e)
 * opens only for the people it involves (the staff member, whoever applied
 * for them, their managers, an approver); for any other login the page
 * answers "not found" (PR #48, #49), so a role that may open the screen may
 * still be answered "not found" for a record that is not its own.
 */
const othersRecord = (s: Subject, route: string) => s !== SIGNED_OUT && isDynamic(route) && isSelfServicePath(concrete(route));

test("every page route x every role and signed out: what the role may open renders, anything else is refused with no patient data", async ({ browser }) => {
  await discoverIds(browser);
  await discoverModules(browser);
  const { screens } = pageRoutes();
  expect(screens.length).toBeGreaterThan(50);
  const pairs = SUBJECTS.flatMap((s) => screens.map((route) => ({ s, route })));
  const seen = await pool(pairs, ({ s, route }) => getPage(req(s), concrete(route)));
  const wrong: string[] = [];
  pairs.forEach(({ s, route }, i) => {
    const want = expectedScreen(s, route);
    const got = seen[i];
    // A route with no row to link to is probed with an id no row has: the guard lets the role through to "not found".
    const ok = got.verdict === want || (want === "allowed" && (!realRow(route) || othersRecord(s, route)) && got.verdict === "not-found");
    const leak = (got.verdict === "no-access" || got.verdict === "login") && got.uhids > 0;
    if (!ok || leak) wrong.push(`${s} ${concrete(route)}: expected ${want}, got ${got.verdict} [${got.status}]${leak ? ` with ${got.uhids} UHIDs` : ""}`);
  });
  expect(wrong, `${pairs.length} screen requests`).toEqual([]);
  const rendered = pairs.filter((_, i) => seen[i].verdict === "allowed").length;
  const refused = pairs.filter((_, i) => seen[i].verdict === "no-access" || seen[i].verdict === "login").length;
  test.info().annotations.push({ type: "screens", description: `${pairs.length} requests: ${rendered} rendered, ${refused} refused` });
});

/* ── 4 · Every API route x every role ────────────────────────────────────── */

test("every API route x every role and signed out, every method", async ({ browser }) => {
  await discoverIds(browser);
  // The expectations below are per route: a new endpoint must be added here.
  expect(apiRoutes(), "the API routes").toEqual(["/api/alerts", "/api/cron/jobs/[job]", "/api/cron/reset-demo", "/api/patients/[id]/summary", "/api/search"]);
  const patientId = ids.get("/patients/[id]")!.path.split("/")[2];
  expect(ids.get("/patients/[id]")!.real, "a patient on record").toBe(true);

  const wrong: string[] = [];
  const check = (what: string, ok: boolean, got: string) => {
    if (!ok) wrong.push(`${what}: ${got}`);
  };
  for (const s of SUBJECTS) {
    const r = req(s);
    const signedIn = s !== SIGNED_OUT;
    const json = async (url: string) => {
      const res = await send(r, url);
      const status = res.status();
      let body: Record<string, unknown> = {};
      try {
        body = (await res.json()) as Record<string, unknown>;
      } catch {}
      await res.dispose();
      return { status, body };
    };

    // Header notifications: signed out, an empty list; signed in, a list (filtered to the role's audience).
    const alerts = await json("/api/alerts");
    const list = alerts.body.alerts;
    check(`${s} GET /api/alerts`, alerts.status === 200 && Array.isArray(list) && (signedIn || (list as unknown[]).length === 0), `${alerts.status} ${JSON.stringify(list)?.slice(0, 80)}`);

    // Patient search: the patient register's roles get results (D-10); any
    // other signed-in role is refused before anything is read.
    const opens = signedIn && canAccess(s, `/patients/${patientId}`);
    const searches = signedIn && canSearchPatients(s);
    for (const q of ["RFH", "x"]) {
      const res = await json(`/api/search?q=${q}`);
      const n = Array.isArray(res.body.patients) ? (res.body.patients as unknown[]).length : -1;
      const ok = !signedIn
        ? res.status === 401
        : searches
          ? res.status === 200 && (q === "RFH" ? n > 0 : n === 0)
          : res.status === 403 && n === -1 && !/RFH\/|\d{10}/.test(JSON.stringify(res.body));
      check(`${s} GET /api/search?q=${q}`, ok, `${res.status} patients=${n}`);
    }

    // The quick view's summary: a role that opens the record, else 403; ids that name no row, 404.
    for (const [label, id, want] of [
      ["a patient", patientId, opens ? 200 : 403],
      ["no such patient", String(MAX_ROW_ID), opens ? 404 : 403],
      ["beyond the id range", "99999999999", opens ? 404 : 403],
      ["not a number", "abc", 403],
    ] as const) {
      const res = await json(`/api/patients/${id}/summary`);
      const expected = signedIn ? want : 401;
      check(`${s} GET summary of ${label}`, res.status === expected, `${res.status}, expected ${expected}`);
      if (res.status !== 200) check(`${s} summary of ${label} carries no patient`, !("patient" in res.body), JSON.stringify(res.body).slice(0, 80));
    }

    // The nightly reset (phase 0): no session opens it, signed in or out, as any
    // role. Without its bearer it answers 401 and carries nothing; a guessed
    // bearer is refused the same. It takes no write and HEAD never runs it.
    for (const auth of [undefined, "Bearer guess", "Bearer "]) {
      const res = await send(r, "/api/cron/reset-demo", auth ? { headers: { Authorization: auth } } : {});
      const body = await res.text();
      check(`${s} GET /api/cron/reset-demo (${auth ? "a wrong bearer" : "no bearer"})`, res.status() === 401 && !/RFH\/|\d{10}|"ok"/.test(body), `${res.status()} ${body.slice(0, 80)}`);
      await res.dispose();
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
      const res = await send(r, "/api/cron/reset-demo", { method, headers: { Origin: new URL(baseURL()).origin }, data: method === "HEAD" ? undefined : "{}" });
      check(`${s} ${method} /api/cron/reset-demo`, res.status() === 405, String(res.status()));
      await res.dispose();
    }

    // The background jobs (jobs lane): no session opens a job either, a known
    // name or not; without the bearer it is 401 and carries nothing; HEAD never runs one.
    for (const job of ["overdue-doses", "nightly-backup", "no-such-job"]) {
      for (const auth of [undefined, "Bearer guess"]) {
        const res = await send(r, `/api/cron/jobs/${job}`, auth ? { headers: { Authorization: auth } } : {});
        const body = await res.text();
        check(`${s} GET /api/cron/jobs/${job} (${auth ? "a wrong bearer" : "no bearer"})`, res.status() === 401 && !/RFH\/|\d{10}|"ok"/.test(body), `${res.status()} ${body.slice(0, 80)}`);
        await res.dispose();
      }
      for (const method of ["POST", "HEAD"]) {
        const res = await send(r, `/api/cron/jobs/${job}`, { method, headers: { Origin: new URL(baseURL()).origin }, data: method === "HEAD" ? undefined : "{}" });
        check(`${s} ${method} /api/cron/jobs/${job}`, res.status() === 405, String(res.status()));
        await res.dispose();
      }
    }

    // No route takes a write; HEAD answers as GET does; OPTIONS lists methods only.
    for (const url of ["/api/alerts", "/api/search?q=RFH", `/api/patients/${patientId}/summary`]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const res = await send(r, url, { method, headers: { Origin: new URL(baseURL()).origin }, data: "{}" });
        check(`${s} ${method} ${url}`, res.status() === 405, String(res.status()));
        await res.dispose();
      }
      const head = await send(r, url, { method: "HEAD" });
      const headWant =
        !signedIn && url !== "/api/alerts"
          ? 401
          : (url.includes("summary") && !opens) || (url.includes("/api/search") && !searches)
            ? 403
            : 200;
      check(`${s} HEAD ${url}`, head.status() === headWant, `${head.status()}, expected ${headWant}`);
      await head.dispose();
      const options = await send(r, url, { method: "OPTIONS" });
      const optionsBody = await options.text();
      check(`${s} OPTIONS ${url}`, [200, 204].includes(options.status()) && optionsBody.length === 0, `${options.status()} ${optionsBody.length}B`);
      await options.dispose();
    }
  }
  expect(wrong).toEqual([]);
});

/* ── 5 · Every printed document x every role ─────────────────────────────── */

test("every printed document x every role and signed out: what canAccess allows prints (a bill: billing, insurance, administrator), anything else No access; signed out, sign-in", async ({ browser }) => {
  await discoverIds(browser);
  await discoverModules(browser);
  const { prints } = pageRoutes();
  expect(prints.length).toBeGreaterThanOrEqual(5);
  const pairs = SUBJECTS.flatMap((s) => prints.map((route) => ({ s, route })));
  const seen = await pool(pairs, ({ s, route }) => getPage(req(s), concrete(route)));
  const wrong: string[] = [];
  pairs.forEach(({ s, route }, i) => {
    const want = s === SIGNED_OUT ? "login" : !canAccess(s, concrete(route), modulesOf(s)) ? "no-access" : realRow(route) ? "allowed" : "not-found";
    const got = seen[i];
    const leak = (got.verdict === "login" || got.verdict === "no-access") && got.uhids > 0;
    if (got.verdict !== want || leak) wrong.push(`${s} ${concrete(route)}: expected ${want}, got ${got.verdict} [${got.status}]${leak ? " with UHIDs" : ""}`);
  });
  expect(wrong, `${pairs.length} document requests`).toEqual([]);
});
