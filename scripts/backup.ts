/**
 * Data backups without pg_dump. The schema is version-controlled in ./drizzle;
 * this saves and restores the rows.
 *
 *   npm run db:backup              back up the dev database (.env.local)
 *   npm run db:backup:prod         back up PRODUCTION (.env.prod.local)
 *   npm run db:restore -- <dir>    restore a backup into the dev database
 *
 * A backup is a folder in ./backups (git-ignored) with one JSON file per
 * table and a manifest. Restore refuses any database that already has data,
 * so it can never overwrite anything: migrate a fresh database, then restore.
 */
import fs from "node:fs";
import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { WIPE_ORDER } from "@/lib/db/bootstrap";

/**
 * Every table except the short-lived security ones: a live session id is a
 * credential (anyone holding the backup could sign in as that user until it
 * expires), and failed sign-ins only matter for the next few minutes. Both
 * start empty after a restore, which simply means everyone signs in again.
 */
const EPHEMERAL = new Set(["session", "sign_in_failure"]);
const TABLES = WIPE_ORDER.map((t) => getTableName(t)).filter((t) => !EPHEMERAL.has(t));

/**
 * Tables a migration fills with default rows (0009 adds the shipped
 * specialties), so they are not empty in a freshly migrated database. Restore
 * replaces those rows with the backup's.
 */
const MIGRATION_FILLED = new Set(["specialty"]);

async function backup(label: string) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.join("backups", `${label}-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    const rows = await db.execute(sql.raw(`select coalesce(json_agg(x), '[]'::json) as rows from "${t}" x`));
    const data = (rows.rows[0] as { rows: unknown[] }).rows;
    fs.writeFileSync(path.join(dir, `${t}.json`), JSON.stringify(data));
    counts[t] = data.length;
  }
  const migrations = await db.execute(sql`select hash, created_at from drizzle.__drizzle_migrations order by id`);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ label, at: new Date().toISOString(), counts, migrations: migrations.rows }, null, 2));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`Backed up ${total} rows from ${TABLES.length} tables to ${dir}`);
}

async function restore(dir: string) {
  if (!dir || !fs.existsSync(path.join(dir, "manifest.json"))) throw new Error("Give a backup folder, e.g. npm run db:restore -- backups/prod-2026-...");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as { counts?: Record<string, number> };
  // A backup taken before a table existed has no rows for it; that table is left as migrated.
  const inBackup = (t: string) => Object.prototype.hasOwnProperty.call(manifest.counts ?? {}, t);
  for (const t of TABLES) {
    if (MIGRATION_FILLED.has(t)) continue;
    const [{ n }] = (await db.execute(sql.raw(`select count(*)::int as n from "${t}"`))).rows as { n: number }[];
    if (n > 0) throw new Error(`Refusing to restore: table ${t} already has data. Restore only into a freshly migrated, empty database.`);
  }
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '300s'`);
    // Parents first: the reverse of the wipe order.
    for (const t of [...TABLES].reverse()) {
      if (!inBackup(t)) continue;
      if (MIGRATION_FILLED.has(t)) await tx.execute(sql`delete from ${sql.identifier(t)}`);
      const json = fs.readFileSync(path.join(dir, `${t}.json`), "utf8");
      await tx.execute(sql`insert into ${sql.identifier(t)} select * from json_populate_recordset(null::${sql.identifier(t)}, ${json}::json)`);
    }
    // Serial ids continue after the restored rows (tables with text ids have no sequence).
    for (const t of TABLES) {
      const [{ seq }] = (await tx.execute(sql`select pg_get_serial_sequence(${`"${t}"`}, 'id') as seq`)).rows as { seq: string | null }[];
      if (seq) await tx.execute(sql.raw(`select setval('${seq}', coalesce((select max(id) from "${t}"), 0) + 1, false)`));
    }
  });
  console.log(`Restored ${dir}`);
}

async function main() {
  const [command, arg] = process.argv.slice(2);
  if (command === "backup") await backup(arg || "dev");
  else if (command === "restore") await restore(arg);
  else {
    console.log("Usage: backup [label] | restore <dir>");
    process.exitCode = 1;
  }
  process.exit();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
