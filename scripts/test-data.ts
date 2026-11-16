/**
 * Additive test data: one fixed batch of realistic, fictional records added on
 * top of whatever a database already holds (see README, "Test data"). The
 * generator itself is `loadTestData` (src/lib/seed/test-data.ts), which the
 * nightly reset and Reset Demo also load inside their own transaction; this
 * is its command-line wrapper for an existing database.
 *
 * One transaction, all or nothing. Refuses to run twice (batch marker: patient
 * phones 70000xxxxx, consultant reg. nos SMC/7xxxx), refuses a connection that
 * is not the named target, and refuses a rolled-back run against the real
 * schema (that would burn id sequence numbers). Writes the inserted ids per
 * table to backups/testdata-<schema>-<time>.json.
 *
 *   npm run db:testdata          dev (.env.local)
 *   npm run db:testdata:prod     production (.env.prod.local, --target=prod); back up first
 *   npm run db:testdata:check    read-only consistency check of the batch (…:prod for production)
 *
 * It prints which database it acts on first (project reference and port
 * only), and a production run refuses when a DATABASE_URL in the shell would
 * win over .env.prod.local (./database-target.mjs).
 */
process.env.TZ = "Asia/Kolkata";
import fs from "node:fs";
import { sql } from "drizzle-orm";
import { db, type Db } from "@/lib/db";
import { failureMessage } from "@/lib/db/errors";
import { loadTestData, type TestDataManifest } from "@/lib/seed/test-data";
import { checkDatabaseTarget } from "./database-target.mjs";

const COMMIT = process.argv.includes("--commit");
// Dev by default. Production only when named explicitly (owner request, 14 Oct 2026).
const TARGET = process.argv.includes("--target=prod") ? "prod" : "dev";
const DEV_REF_SUFFIX = TARGET === "prod" ? "vesw" : "bczt"; // rf-health (prod) / rf-health-dev
const NOW = new Date();

async function main() {
  checkDatabaseTarget({ production: TARGET === "prod" });
  if (new Date().getTimezoneOffset() !== -330) throw new Error("timezone must be IST (TZ=Asia/Kolkata)");
  const url = new URL(process.env.DATABASE_URL ?? "postgres://x");
  const ref = url.username.split(".")[1] ?? "";
  if (!ref.endsWith(DEV_REF_SUFFIX)) throw new Error(`refusing: connection is not the ${TARGET} database (ref …${ref.slice(-4)})`);
  const schemaName = (await db.execute(sql`select current_schema() as s`)).rows[0].s as string;
  if (schemaName === "public" && !COMMIT) throw new Error("refusing a rolled-back run on public (it would burn id sequences); dry-run in a disposable schema instead");
  console.log(`target: ${TARGET} database (…${ref.slice(-4)}), schema ${schemaName}, ${COMMIT ? "COMMIT" : "ROLLBACK"}; now ${NOW.toString()}`);

  let manifest: TestDataManifest = {};
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('rf-health-testdata'))`);
    // The generator takes the database; a transaction answers the same calls.
    manifest = await loadTestData(tx as unknown as Db, { now: NOW, log: (line) => console.log(line) });
    if (!COMMIT) throw new Error("__ROLLBACK__");
  }).catch((e) => { if (e.message !== "__ROLLBACK__") throw e; console.log("rolled back (no --commit)"); });

  if (COMMIT) {
    fs.mkdirSync("backups", { recursive: true });
    const file = `backups/testdata-${schemaName}-${NOW.toISOString().replace(/[:.]/g, "-")}.json`;
    fs.writeFileSync(file, JSON.stringify({ at: NOW.toISOString(), schema: schemaName, manifest }, null, 1));
    console.log(`committed. manifest of inserted ids: ${file}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("FAILED:", failureMessage(e)); process.exit(1); });
