import pg from "pg";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Try Again on the app's error screen (#11; D-57 A, TL-06), against a running
 * server:
 *
 * 1. A page whose data cannot be read shows "Unable to load this page" with
 *    the shell (header, sidebar) still in place, Try Again, a way back to the
 *    workspace, and nothing technical. The masters rail goes with the page:
 *    the nearest boundary, (app)/error.tsx, sits above masters/layout.tsx.
 *    pageShown fails on it (TL-03).
 * 2. Try Again asks the server again; while the cause remains, the failure
 *    stays.
 * 3. Once the cause is gone, Try Again brings the page back in place (same
 *    address). This step fails if Try Again goes back to reset(), which only
 *    re-shows what the browser already holds.
 *
 * The cause is real and confined: the spec renames icd_code, which Masters,
 * ICD-10 (/masters/icd) reads in its own page segment, INSIDE THE DISPOSABLE
 * SCHEMA the server under test reads (MIG_SCHEMA), so that query fails as a
 * dropped table would (42P01), and renames it back. No product code is
 * changed. It never touches public or production:
 *
 * - it is skipped unless MIG_SCHEMA names a mig_* schema (never public, never
 *   mig_test, the schema full-suite runs share), TRY_AGAIN_SCHEMA names the
 *   same schema (its own opt-in, so a MIG_SCHEMA left in the shell never
 *   un-skips it in a full suite), DATABASE_URL is set (the dev database's,
 *   given to Playwright with --env-file), and HMS_URL is set explicitly to a
 *   server on this computer (never the config's default, the shared suite
 *   server on 3100);
 * - every statement names the schema; the renames each run in their own short
 *   transaction with SET LOCAL lock_timeout, and nothing sets anything for the
 *   session;
 * - the table is put back in a finally block and in afterAll, and beforeAll
 *   puts it back if an earlier run crashed with it aside.
 *
 * While icd_code is aside, the MRD screens and the Reports clinical mix fail
 * too: run this spec alone, on a schema and server of its own (never one
 * another run is using). Writes nothing but the two renames.
 *
 *   # schema and server: .harness/test-schema.mjs create, build, serve 3130 (MIG_SCHEMA=mig_retry)
 *   $env:MIG_SCHEMA = 'mig_retry'; $env:TRY_AGAIN_SCHEMA = 'mig_retry'; $env:HMS_URL = 'http://localhost:3130'
 *   node --env-file=.env.local node_modules/@playwright/test/cli.js test -c .harness/playwright.disposable.config.ts tests/try-again.spec.ts
 */

test.describe.configure({ mode: "serial" });

const SCHEMA = process.env.MIG_SCHEMA ?? "";
/** The schema every full-suite run shares: never this spec's. */
const SHARED_SCHEMA = "mig_test";
const DISPOSABLE = /^mig_[a-z0-9_]+$/.test(SCHEMA) && SCHEMA !== SHARED_SCHEMA;
/** This spec's own opt-in: the same schema named a second time. */
const OPTED_IN = DISPOSABLE && process.env.TRY_AGAIN_SCHEMA === SCHEMA;
const HMS_URL = process.env.HMS_URL ?? "";
const LOCAL_SERVER = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/;

test.skip(!/^mig_[a-z0-9_]+$/.test(SCHEMA), "needs MIG_SCHEMA: the disposable mig_* schema the server under test reads (never public)");
test.skip(SCHEMA === SHARED_SCHEMA, "mig_test is the shared suite schema: use a schema of this spec's own, e.g. mig_retry");
test.skip(!OPTED_IN, "needs TRY_AGAIN_SCHEMA set to the same schema as MIG_SCHEMA (this spec renames a table in it)");
test.skip(!process.env.DATABASE_URL, "needs DATABASE_URL for that schema's database (start Playwright with node --env-file=.env.local)");
test.skip(!LOCAL_SERVER.test(HMS_URL), "needs HMS_URL set explicitly to this spec's own local server (never the config's 3100 default)");
test.skip(({ baseURL }) => baseURL !== HMS_URL, "the config's baseURL is not HMS_URL: run it with .harness/playwright.disposable.config.ts");

/** The table the page reads, and the name it is moved aside to. */
const TABLE = "icd_code";
const ASIDE = "icd_code_try_again_aside";
const inSchema = (table: string) => `"${SCHEMA}"."${table}"`;

/** One connection, closed afterwards. TLS as the app's own connection (src/lib/db). */
async function withClient<T>(work: (c: pg.Client) => Promise<T>): Promise<T> {
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
  const c = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15_000,
  });
  await c.connect();
  try {
    return await work(c);
  } finally {
    await c.end().catch(() => {});
  }
}

/** Whether the table is in place, and whether this spec's renamed copy is there. */
async function tableState(): Promise<{ inPlace: boolean; aside: boolean }> {
  return withClient(async (c) => {
    const { rows } = await c.query<{ in_place: boolean; aside: boolean }>(
      "select to_regclass($1) is not null as in_place, to_regclass($2) is not null as aside",
      [inSchema(TABLE), inSchema(ASIDE)]
    );
    return { inPlace: rows[0].in_place, aside: rows[0].aside };
  });
}

/** Renames a table of the disposable schema, in one short transaction that gives up rather than queue the server. */
async function rename(from: string, to: string): Promise<void> {
  if (!OPTED_IN) throw new Error("refusing: MIG_SCHEMA is not this spec's own disposable mig_* schema (never mig_test; TRY_AGAIN_SCHEMA must name it too)");
  await withClient(async (c) => {
    await c.query("begin");
    try {
      await c.query("set local lock_timeout = '10s'");
      await c.query(`alter table ${inSchema(from)} rename to "${to}"`);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    }
  });
}

/** The cause: icd_code moved aside, so the page's query fails (undefined table). */
async function breakIcd(): Promise<void> {
  const state = await tableState();
  expect(state, `${inSchema(TABLE)} is in place before the spec moves it`).toEqual({ inPlace: true, aside: false });
  await rename(TABLE, ASIDE);
}

/** The cause removed: icd_code back in place, if this spec (or a crashed run of it) moved it aside. Safe to repeat. */
async function mendIcd(): Promise<void> {
  if (!OPTED_IN || !process.env.DATABASE_URL) return;
  const state = await tableState();
  if (state.aside && !state.inPlace) await rename(ASIDE, TABLE);
}

test.beforeAll(mendIcd);
test.afterAll(mendIcd);

test("Try Again: the failure is shown in the shell, stays while its cause remains, and the page comes back in place once it is gone", async ({ page }) => {
  await signInAs(page, "admin");
  const failed = page.getByRole("heading", { name: "Unable to load this page" });
  const icd = page.getByRole("heading", { name: "ICD-10 Master" });
  const tryAgain = page.getByRole("button", { name: "Try Again" });
  /** The next request for /masters/icd: Try Again's refresh from the server (an RSC request), or a full load. */
  const askedAgain = () =>
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/masters/icd" && (r.request().headers()["rsc"] === "1" || r.request().resourceType() === "document")
    );

  try {
    // The page works on this schema.
    await page.goto("/masters/icd");
    await pageShown(page);
    await expect(icd).toBeVisible();

    // 1. The cause: the page's table is gone. The failure is shown, in the shell.
    await breakIcd();
    await page.goto("/masters/icd");
    await expect(failed).toBeVisible();
    // pageShown fails on the error screen (TL-03): its h1 is not the page's.
    await expect(pageShown(page), "pageShown passed on the error screen").rejects.toThrow(/toHaveCount/);
    await expect(icd).toHaveCount(0);
    await expect(tryAgain).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to my workspace" })).toHaveAttribute("href", "/");
    await expect(page.locator("[data-app-header]")).toBeVisible();
    await expect(page.locator("[data-app-sidebar]")).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Masters sections" }),
      "(app)/error.tsx sits above masters/layout.tsx, so the masters rail goes with the page"
    ).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/icd_code|relation|does not exist|digest|stack|42P01/i);

    // 2. Try Again while the cause remains: the server is asked again, and the failure stays.
    let asked = askedAgain();
    await tryAgain.click();
    await asked;
    await expect(failed).toBeVisible();
    await expect(icd).toHaveCount(0);
    await expect(page).toHaveURL(/\/masters\/icd$/);

    // 3. The cause is gone: Try Again brings the page back, in place.
    await mendIcd();
    expect(await tableState(), `${inSchema(TABLE)} is back`).toEqual({ inPlace: true, aside: false });
    asked = askedAgain();
    await tryAgain.click();
    await asked;
    await expect(icd).toBeVisible();
    await expect(failed).toHaveCount(0);
    await expect(page).toHaveURL(/\/masters\/icd$/);
    await pageShown(page);
  } finally {
    await mendIcd();
  }
});
