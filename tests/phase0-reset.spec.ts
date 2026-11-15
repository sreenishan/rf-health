import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { resetAllowed, flagOn } from "../src/lib/deployment";
import { signInAs } from "./support/journey";

/**
 * Phase 0: the nightly reset is atomic and runs one at a time (14 Nov 2026
 * review), on a DISPOSABLE schema only. It really empties and re-seeds the
 * data, so it runs only when asked for, alone:
 *
 *   PHASE0_RUN_RESET=1, CRON_SECRET and HMS_ALLOW_RESET=1 (given to the server
 *   and to this process alike, never in an env file), MIG_SCHEMA=mig_<name>
 *   (the schema the server serves) and DATABASE_URL (the dev database, from
 *   the env file the harness names; never printed).
 *
 * 1. A seed that fails half way (a trigger planted on drug_batch in the
 *    disposable schema makes its inserts fail) answers 500 and leaves every
 *    row as it was.
 * 2. Two resets sent at the same moment: one resets (200), the other is told
 *    one is already running (409) and changes nothing; the fresh data has one
 *    "Demo data reset" event.
 * 3. The fresh seed tells its low-stock story: Tab. Pantoprazole is below its
 *    reorder level on the pharmacy's Stock on Hand.
 *
 * The planted trigger and its function live only in MIG_SCHEMA and are
 * dropped in the same test. Every statement runs in a transaction with
 * SET LOCAL search_path (never a session SET through the pooler).
 *
 * Timeouts are long on purpose: the reset is one transaction of sequential
 * statements, so its time here is the statement count times this machine's
 * round trip to the database (about 270 ms from the test laptop, about 1-2 ms
 * from Vercel's bom1 to Supabase Mumbai).
 */

const SCHEMA = process.env.MIG_SCHEMA ?? "";
const SECRET = process.env.CRON_SECRET ?? "";
const RUN = flagOn(process.env.PHASE0_RUN_RESET) && !!SECRET && resetAllowed(process.env) && /^mig_[a-z0-9_]+$/.test(SCHEMA);
/** rf-health-dev's project ref ends so (the guard tests/disposable/setup.ts uses). */
const DEV_REF_SUFFIX = "bczt";
const ROUTE = "/api/cron/reset-demo";

test.describe.configure({ mode: "serial" });
test.skip(!RUN, "needs PHASE0_RUN_RESET=1, CRON_SECRET, a reset allowed and MIG_SCHEMA=mig_<name> (it empties the data)");

/** One transaction on the disposable schema; refuses any database but dev. */
async function inSchema<T>(work: (c: Client) => Promise<T>): Promise<T> {
  const raw = process.env.DATABASE_URL ?? "";
  const u = new URL(raw);
  const user = decodeURIComponent(u.username);
  if (!user.endsWith(DEV_REF_SUFFIX)) throw new Error("refusing: not the dev database");
  u.port = "5432";
  const c = new Client({ connectionString: u.toString(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ WRITE");
    await c.query(`SET LOCAL search_path = ${SCHEMA}`);
    const own = (await c.query(`select to_regclass('${SCHEMA}.patient') is not null as ok`)).rows[0]?.ok;
    if (!own) throw new Error(`refusing: ${SCHEMA} has no patient table`);
    const out = await work(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

type Snapshot = { patients: number; maxPatient: number; events: number; batches: number; drugs: number };
const snapshot = () =>
  inSchema(async (c) => {
    const r = await c.query(
      `select (select count(*)::int from patient) patients, (select coalesce(max(id),0)::int from patient) "maxPatient",
              (select count(*)::int from security_event) events, (select count(*)::int from drug_batch) batches,
              (select count(*)::int from drug) drugs`
    );
    return r.rows[0] as Snapshot;
  });

const cron = (request: import("@playwright/test").APIRequestContext) =>
  request.get(ROUTE, { headers: { Authorization: `Bearer ${SECRET}` }, failOnStatusCode: false, timeout: 20 * 60_000 });

test("a reset whose seed fails half way answers 500 and leaves every row as it was", async ({ request }) => {
  test.setTimeout(25 * 60_000);
  const before = await snapshot();
  expect(before.patients).toBeGreaterThan(0);
  await inSchema(async (c) => {
    await c.query(`CREATE OR REPLACE FUNCTION ${SCHEMA}.p0_fail_seed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'phase 0 test: seed made to fail'; END $$`);
    await c.query(`CREATE TRIGGER p0_fail_seed BEFORE INSERT ON ${SCHEMA}.drug_batch FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.p0_fail_seed()`);
  });
  try {
    const res = await cron(request);
    expect(res.status()).toBe(500);
    expect(((await res.json()) as Record<string, unknown>).ok).toBeUndefined();
    expect(await snapshot(), "nothing emptied, nothing seeded, no event").toEqual(before);
  } finally {
    await inSchema(async (c) => {
      await c.query(`DROP TRIGGER IF EXISTS p0_fail_seed ON ${SCHEMA}.drug_batch`);
      await c.query(`DROP FUNCTION IF EXISTS ${SCHEMA}.p0_fail_seed()`);
    });
  }
});

test("two resets at the same moment: one resets, the other is told one is running (409) and changes nothing", async ({ request }) => {
  test.setTimeout(25 * 60_000);
  const started = Date.now();
  const [a, b] = await Promise.all([cron(request), cron(request)]);
  const statuses = [a.status(), b.status()].sort();
  expect(statuses).toEqual([200, 409]);
  const conflict = a.status() === 409 ? a : b;
  expect(((await conflict.json()) as { error?: string }).error).toBe("A reset is already running. Nothing was changed.");
  const took = Date.now() - started;
  test.info().annotations.push({ type: "reset duration", description: `${Math.round(took / 1000)} s` });
  console.log(`[phase0] reset took ${Math.round(took / 1000)} s`);
  const after = await snapshot();
  expect(after.patients, "the seed's 60 patients").toBe(60);
  expect(after.drugs).toBe(44);
  const resets = await inSchema(async (c) => (await c.query(`select count(*)::int n from security_event where action = 'demo.reset'`)).rows[0].n as number);
  expect(resets, "one reset, one event").toBe(1);
});

test("the fresh seed's low-stock drug reads Below reorder on Stock on Hand", async ({ page }) => {
  const low = await inSchema(async (c) =>
    (
      await c.query(
        `select d.reorder_level::int reorder, sum(b.qty_on_hand)::int on_hand from drug d join drug_batch b on b.drug_id = d.id
          where d.name = 'Tab. Pantoprazole' and b.expiry_at > now() group by d.id`
      )
    ).rows[0] as { reorder: number; on_hand: number }
  );
  expect(low.on_hand).toBeLessThan(low.reorder);
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy/stock");
  const row = page.getByRole("row").filter({ has: page.getByText("Tab. Pantoprazole", { exact: true }) }).filter({ hasText: "Tablet" }).first();
  await expect(row).toContainText("Below reorder");
  await expect(page.getByText("Below reorder", { exact: true }).first()).toBeVisible();
});
