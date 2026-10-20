/**
 * Data backups without pg_dump. The schema is version-controlled in ./drizzle;
 * this saves and restores the rows.
 *
 *   npm run db:backup              back up the dev database (.env.local)
 *   npm run db:backup:prod         back up PRODUCTION (.env.prod.local)
 *   npm run db:restore -- <dir>    restore a backup into the dev database
 *
 * A backup is a folder in ./backups (git-ignored) with one JSON file per
 * table and a manifest. Restore refuses any database that already has data
 * (beyond the default rows a migration ships, see MIGRATION_FILLED), so it can
 * never overwrite anything: migrate a fresh database, then restore.
 *
 * Each prints which database it acts on first (project reference and port
 * only), and `db:backup:prod` refuses to run when a DATABASE_URL in the shell
 * would win over .env.prod.local (./database-target.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { WIPE_ORDER } from "@/lib/db/bootstrap";
import { failureMessage } from "@/lib/db/errors";
import { checkDatabaseTarget } from "./database-target.mjs";

/**
 * Every table except the short-lived security ones: a live session id is a
 * credential (anyone holding the backup could sign in as that user until it
 * expires), and failed sign-ins only matter for the next few minutes. Both
 * start empty after a restore, which simply means everyone signs in again.
 * Used form tokens (form_submission) only stop a form open right now being
 * sent twice, so they start empty too.
 */
const EPHEMERAL = new Set(["session", "sign_in_failure", "form_submission"]);
const TABLES = WIPE_ORDER.map((t) => getTableName(t)).filter((t) => !EPHEMERAL.has(t));

/**
 * The tables in TABLES that exist in this database. Code can run ahead of the
 * schema (a backup is taken with the new code checked out, before its
 * migrations are applied), so tables a pending migration will create are
 * skipped rather than failing the backup.
 */
async function existingTables(): Promise<{ present: string[]; missing: string[] }> {
  const rows = (await db.execute(sql`select table_name from information_schema.tables where table_schema = current_schema()`)).rows as { table_name: string }[];
  const have = new Set(rows.map((r) => r.table_name));
  return { present: TABLES.filter((t) => have.has(t)), missing: TABLES.filter((t) => !have.has(t)) };
}

async function backup(label: string) {
  const { present, missing } = await existingTables();
  if (missing.length) console.log(`Not in this database yet (skipped): ${missing.join(", ")}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.join("backups", `${label}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const counts: Record<string, number> = {};
  for (const t of present) {
    const rows = await db.execute(sql.raw(`select coalesce(json_agg(x), '[]'::json) as rows from "${t}" x`));
    const data = (rows.rows[0] as { rows: unknown[] }).rows;
    fs.writeFileSync(path.join(dir, `${t}.json`), JSON.stringify(data));
    counts[t] = data.length;
  }
  const migrations = await db.execute(sql`select hash, created_at from drizzle.__drizzle_migrations order by id`);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ label, at: new Date().toISOString(), counts, migrations: migrations.rows }, null, 2));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`Backed up ${total} rows from ${present.length} tables to ${dir}`);
}

/**
 * Tables a migration fills with default rows (0009 adds the shipped
 * specialties), so they are not empty in a freshly migrated database. Restore
 * replaces those rows with the backup's when the backup has the table.
 */
const MIGRATION_FILLED = new Set(["specialty"]);

async function restore(dir: string) {
  if (!dir || !fs.existsSync(path.join(dir, "manifest.json"))) throw new Error("Give a backup folder, e.g. npm run db:restore -- backups/prod-2026-...");
  const { present } = await existingTables();
  // Only tables that exist here and were in the backup: an older backup has no
  // file for a table added since; that table simply starts empty.
  const restorable = present.filter((t) => fs.existsSync(path.join(dir, `${t}.json`)));
  for (const t of restorable) {
    const [{ n }] = (await db.execute(sql.raw(`select count(*)::int as n from "${t}"`))).rows as { n: number }[];
    if (n > 0 && !MIGRATION_FILLED.has(t)) throw new Error(`Refusing to restore: table ${t} already has data. Restore only into a freshly migrated, empty database.`);
  }
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '300s'`);
    // Parents first: the reverse of the wipe order.
    for (const t of [...restorable].reverse()) {
      const json = fs.readFileSync(path.join(dir, `${t}.json`), "utf8");
      if (MIGRATION_FILLED.has(t)) await tx.execute(sql`delete from ${sql.identifier(t)}`);
      await tx.execute(sql`insert into ${sql.identifier(t)} select * from json_populate_recordset(null::${sql.identifier(t)}, ${json}::json)`);
    }
    // Serial ids continue after the restored rows (tables with text ids have no sequence).
    for (const t of restorable) {
      const [{ seq }] = (await tx.execute(sql`select pg_get_serial_sequence(${`"${t}"`}, 'id') as seq`)).rows as { seq: string | null }[];
      if (seq) await tx.execute(sql.raw(`select setval('${seq}', coalesce((select max(id) from "${t}"), 0) + 1, false)`));
    }
  });
  console.log(`Restored ${dir}`);
}

async function main() {
  const [command, arg] = process.argv.slice(2);
  if (command === "backup" || command === "restore") checkDatabaseTarget({ production: command === "backup" && arg === "prod" });
  if (command === "backup") await backup(arg || "dev");
  else if (command === "restore") await restore(arg);
  else {
    console.log("Usage: backup [label] | restore <dir>");
    process.exitCode = 1;
  }
  process.exit();
}

main().catch((e) => {
  console.error(failureMessage(e));
  process.exit(1);
});
