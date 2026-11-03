import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "../src/lib/db/schema";

/**
 * Migration 0017 (consents and patient history; owner approval of 31 Oct
 * 2026): the rules a reader can check without a database.
 *
 *  - Listed in the journal after 0016, hand-written (OD-17), additive only:
 *    ten new tables and one unique index on surgery; patient, encounter,
 *    prescription and patient_consent are not touched (OD-15, OD-16), nor
 *    any other core table. Its drizzle-kit
 *    snapshot came later, from the snapshot repair (G-11) that OD-17 left
 *    for later: drizzle/meta/0017_snapshot.json, generated from schema.ts,
 *    holds the ten tables, and generate finds no changes
 *    (tests/migration-snapshot.spec.ts).
 *  - Every new table has RLS on and nothing granted to Supabase's public API
 *    roles (0001's pattern); every ADD CONSTRAINT is guarded; no name is longer
 *    than Postgres keeps.
 *  - The hand-run rollback drops exactly what 0017 created, children first,
 *    the composite foreign key before the surgery index it needs.
 *  - Drizzle's schema.ts declares the same ten tables; Reset Demo's WIPE_ORDER
 *    lists every one child-first (so its TRUNCATE never trips a foreign key),
 *    and backups include them all (none is ephemeral).
 *  - The audit trail can name the new entities and actions.
 *
 * The database proof (applied to a clone that carries rows: every existing row
 * byte-identical, rolled back, re-applied, one history row, the CHECKs and
 * unique indexes probed) is tests/disposable/migration-0017.ts, run on the
 * disposable schema only.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");
const TAG = "0017_consents_patient_history";
const SQL = read(`drizzle/${TAG}.sql`);
const DOWN = read(`drizzle/rollback/${TAG}.down.sql`);
const NEW_TABLES = [
  "general_consent",
  "procedure_consent",
  "consent_event",
  "valuables_declaration",
  "valuables_item",
  "patient_allergy",
  "patient_allergy_revision",
  "medication_history",
  "medication_history_revision",
  "report_delivery_consent",
];
/** The tables 0017 must never alter (the five core tables and the ones the owner named). */
const UNTOUCHED = ["patient", "encounter", "admission", "bed_occupancy", "bill_line", "prescription", "patient_consent"];

/** SQL with comments removed. */
const code = (sql: string) => sql.replace(/--.*$/gm, "");
/** Each foreign key 0017 declares, as [child table, parent table]. */
function foreignKeys(): [string, string][] {
  const out: [string, string][] = [];
  for (const m of code(SQL).matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)" \(([\s\S]*?)\n\);/g)) {
    for (const r of m[2].matchAll(/REFERENCES "public"\."(\w+)"/g)) out.push([m[1], r[1]]);
  }
  for (const m of code(SQL).matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT[\s\S]*?REFERENCES "public"\."(\w+)"/g)) out.push([m[1], m[2]]);
  return out;
}

test.describe("migration 0017: consents and patient history", () => {
  test("after 0016 in the journal, hand-written (OD-17), with the snapshot the repair generated (G-11)", () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: { idx: number; when: number; tag: string; breakpoints: boolean }[] };
    const tags = journal.entries.map((e) => e.tag);
    const at = tags.indexOf(TAG);
    expect(at).toBe(tags.indexOf("0016_form_submission") + 1);
    const entry = journal.entries[at];
    expect(entry.idx).toBe(17);
    expect(entry.when).toBe(1791938160000);
    expect(entry.when).toBeGreaterThan(journal.entries[at - 1].when);
    expect(entry.breakpoints).toBe(true);
    const snapshots = fs.readdirSync(path.join(REPO, "drizzle", "meta")).filter((f) => f.endsWith("_snapshot.json"));
    // OD-17 wrote 0017 by hand with no snapshot and left the snapshot for later. The snapshot
    // repair (G-11) generated it from schema.ts: the latest entry has its snapshot, none is
    // numbered past the latest entry, and generate finds no changes (tests/migration-snapshot.spec.ts).
    const latest = journal.entries[journal.entries.length - 1];
    expect(snapshots).toContain("0017_snapshot.json");
    expect(snapshots).toContain(`${String(latest.idx).padStart(4, "0")}_snapshot.json`);
    expect(snapshots.every((f) => Number(f.slice(0, 4)) <= latest.idx), snapshots.join(", ")).toBe(true);
    // The 0017 snapshot holds the ten tables with the columns 0017 creates, so generate does not propose them again.
    const snap = JSON.parse(read("drizzle/meta/0017_snapshot.json")) as { tables: Record<string, { columns: Record<string, unknown> }> };
    for (const t of NEW_TABLES) {
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS "${t}" \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1] ?? "";
      const sqlCols = [...body.matchAll(/^\t"(\w+)" /gm)].map((m) => m[1]).sort();
      expect(sqlCols.length, t).toBeGreaterThan(0);
      expect(Object.keys(snap.tables[`public.${t}`]?.columns ?? {}).sort(), t).toEqual(sqlCols);
    }
  });

  test("additive only: ten new tables and one unique index on surgery; core and consent tables untouched", () => {
    const created = [...code(SQL).matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]);
    expect(created.sort()).toEqual([...NEW_TABLES].sort());
    // Every ALTER, index and grant change is on a new table, except the one index on surgery.
    const altered = [...code(SQL).matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1]);
    expect(altered.every((t) => NEW_TABLES.includes(t))).toBe(true);
    const indexed = [...code(SQL).matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "(\w+)" ON "(\w+)"/g)].map((m) => [m[1], m[2]]);
    expect(indexed.filter(([, t]) => !NEW_TABLES.includes(t))).toEqual([["surgery_id_patient_id_unique", "surgery"]]);
    for (const t of UNTOUCHED) {
      expect(code(SQL), t).not.toMatch(new RegExp(`(ALTER TABLE|ON|TRUNCATE|UPDATE|DELETE FROM|DROP TABLE)\\s+(IF EXISTS\\s+)?"${t}"`));
    }
    expect(code(SQL)).not.toMatch(/patient_consent/);
    // No statement removes, rewrites or renames anything (ON DELETE/ON UPDATE in a foreign key is not a statement).
    expect(code(SQL).replace(/ON (DELETE|UPDATE) no action/g, "")).not.toMatch(/\b(DROP|TRUNCATE|DELETE|UPDATE|RENAME)\b/i);
    expect(code(SQL)).not.toMatch(/^\s*GRANT\b/im);
  });

  test("RLS on and no public grants for every new table and sequence (0001's pattern); guarded constraints; short names", () => {
    for (const t of NEW_TABLES) {
      expect(SQL, t).toContain(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
      expect(SQL, t).toContain(`REVOKE ALL ON TABLE "${t}" FROM anon, authenticated;`);
      expect(SQL, t).toContain(`REVOKE ALL ON SEQUENCE "${t}_id_seq" FROM anon, authenticated;`);
    }
    // Every ADD CONSTRAINT sits inside a DO $$ guard that looks for it first.
    const adds = [...code(SQL).matchAll(/ADD CONSTRAINT "(\w+)"/g)].map((m) => m[1]);
    expect(adds.length).toBeGreaterThan(0);
    for (const name of adds) {
      const guard = new RegExp(`DO \\$\\$[\\s\\S]*?conname = '${name}'[\\s\\S]*?ADD CONSTRAINT "${name}"[\\s\\S]*?END \\$\\$;`);
      expect(code(SQL), name).toMatch(guard);
    }
    // Postgres keeps 63 bytes of a name and silently cuts the rest.
    const long = [...SQL.matchAll(/"(\w+)"|'(\w+)'/g)].map((m) => m[1] ?? m[2]).filter((n) => n.length > 63);
    expect(long).toEqual([]);
    expect(SQL.split("--> statement-breakpoint").length).toBeGreaterThan(NEW_TABLES.length * 3);
  });

  test("the consent rules the database itself holds", () => {
    // A general consent can never stand in for a procedure: separate table, surgery required, same patient.
    expect(SQL).toMatch(/"surgery_id" integer NOT NULL,/);
    expect(SQL).toMatch(/FOREIGN KEY \("surgery_id", "patient_id"\) REFERENCES "public"\."surgery"\("id", "patient_id"\)/);
    // One live consent per patient and per surgery; the link to a superseded row is on the new row.
    expect(SQL).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "general_consent_live_unique" ON "general_consent" ("patient_id") WHERE "status" IN ('pending', 'accepted');`);
    expect(SQL).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "procedure_consent_live_unique" ON "procedure_consent" ("surgery_id") WHERE "status" IN ('pending', 'accepted');`);
    expect(SQL).toMatch(/"supersedes_id" integer,[\s\S]*REFERENCES "public"\."general_consent"\("id"\)/);
    expect(SQL).not.toMatch(/superseded_by/);
    // "Expired" is derived when read, never stored.
    for (const t of ["general_consent", "procedure_consent"]) {
      expect(SQL).toContain(`CONSTRAINT "${t}_status_check" CHECK ("status" IN ('pending', 'accepted', 'declined', 'revoked', 'superseded'))`);
    }
    expect(code(SQL)).not.toMatch(/'expired'/);
    // Report delivery records a choice only: no outbox or token table (OD-6).
    expect(code(SQL)).not.toMatch(/report_delivery"|report_link_token|outbox/);
    // One active allergy per substance; unverified by default.
    expect(SQL).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "patient_allergy_active_unique" ON "patient_allergy" ("patient_id", "substance_key") WHERE "status" = 'active';`);
    expect(SQL).toMatch(/"verification" text DEFAULT 'unverified' NOT NULL/);
    // No signature images (OD-3).
    expect(code(SQL)).not.toMatch(/bytea|signature_image|attachment/i);
  });

  test("the rollback drops exactly what 0017 created, children first, then the surgery index", () => {
    const statements = code(DOWN)
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const dropped = statements.map((s) => /^DROP TABLE IF EXISTS "(\w+)"$/.exec(s)?.[1]).filter((t): t is string => !!t);
    expect([...dropped].sort()).toEqual([...NEW_TABLES].sort());
    expect(statements.at(-1)).toBe('DROP INDEX IF EXISTS "surgery_id_patient_id_unique"');
    const fkDrop = statements.indexOf('ALTER TABLE IF EXISTS "procedure_consent" DROP CONSTRAINT IF EXISTS "procedure_consent_surgery_patient_fk"');
    expect(fkDrop).toBeGreaterThanOrEqual(0);
    expect(fkDrop).toBeLessThan(statements.length - 1);
    expect(statements.length).toBe(NEW_TABLES.length + 2);
    // A child table is dropped before the table it references.
    for (const [child, parent] of foreignKeys()) {
      if (child === parent || !NEW_TABLES.includes(parent)) continue;
      expect(dropped.indexOf(child), `${child} before ${parent}`).toBeLessThan(dropped.indexOf(parent));
    }
    expect(DOWN).toMatch(/RUN BY HAND ONLY/);
    expect(DOWN).toMatch(/DATA LOSS/);
    expect(DOWN).toMatch(/DELETE FROM drizzle\.__drizzle_migrations WHERE created_at = 1791938160000;/);
    expect(code(DOWN)).not.toMatch(/patient_consent|"patient"|allergies/);
  });

  test("schema.ts declares the same ten tables and columns the migration creates", () => {
    const tables = Object.values(schema as Record<string, unknown>).filter((v): v is PgTable => is(v, PgTable));
    const byName = new Map(tables.map((t) => [getTableName(t), t]));
    for (const t of NEW_TABLES) {
      const table = byName.get(t);
      expect(table, t).toBeTruthy();
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS "${t}" \\(([\\s\\S]*?)\\n\\);`).exec(SQL)?.[1] ?? "";
      const sqlCols = [...body.matchAll(/^\t"(\w+)" /gm)].map((m) => m[1]).sort();
      const tsCols = Object.values(getTableColumns(table!))
        .map((c) => c.name)
        .sort();
      expect(tsCols, t).toEqual(sqlCols);
    }
  });

  test("Reset Demo wipes every new table child-first, and backups keep them all", () => {
    const boot = read("src/lib/db/bootstrap.ts");
    const block = boot.slice(boot.indexOf("export const WIPE_ORDER = ["), boot.indexOf("] as const;"));
    const exportsByTable = new Map(
      Object.entries(schema as Record<string, unknown>)
        .filter(([, v]) => is(v, PgTable))
        .map(([k, v]) => [getTableName(v as PgTable), k])
    );
    const order = [...block.matchAll(/^\s*s\.(\w+),/gm)].map((m) => m[1]);
    const position = (table: string) => order.indexOf(exportsByTable.get(table) ?? "?");
    for (const t of NEW_TABLES) expect(position(t), t).toBeGreaterThanOrEqual(0);
    for (const [child, parent] of foreignKeys()) {
      if (child === parent) continue;
      expect(position(parent), `${parent} is in WIPE_ORDER`).toBeGreaterThanOrEqual(0);
      expect(position(child), `${child} clears before ${parent}`).toBeLessThan(position(parent));
    }
    // Every table in the schema is listed once.
    const all = [...exportsByTable.values()];
    expect([...order].sort()).toEqual([...all].sort());
    // None of the new tables is ephemeral: backups include them.
    const ephemeral = /const EPHEMERAL = new Set\(\[([^\]]*)\]\)/.exec(read("scripts/backup.ts"))?.[1] ?? "";
    for (const t of NEW_TABLES) expect(ephemeral, t).not.toContain(`"${t}"`);
  });

  test("the audit trail can name the new entities and actions, with a tone on both screens", () => {
    const audit = read("src/lib/audit.ts");
    const entities = ["general_consent", "procedure_consent", "valuables_declaration", "allergy", "medication_history", "report_delivery_consent"];
    const actions = [
      "created", "accepted", "declined", "revoked", "reconsented", "signed", "verified", "refuted",
      "handed_over", "returned", "discontinued", "entered_in_error", "allergy_override", "printed",
    ];
    const section = (src: string, start: string) => src.slice(src.indexOf(start), src.indexOf("};", src.indexOf(start)));
    const entityLabels = section(audit, "export const ENTITY_LABEL");
    const actionLabels = section(audit, "export const ACTION_LABEL");
    for (const e of entities) {
      expect(audit, e).toContain(`| "${e}"`);
      expect(entityLabels, e).toMatch(new RegExp(`\\n  ${e}: "[^"]+",`));
    }
    for (const a of actions) {
      expect(audit, a).toContain(`| "${a}"`);
      expect(actionLabels, a).toMatch(new RegExp(`\\n  ${a}: "[^"]+",`));
      for (const f of ["src/components/audit-trail.tsx", "src/app/(app)/audit/page.tsx"]) {
        expect(section(read(f), "const ACTION_TONE"), `${a} in ${f}`).toMatch(new RegExp(`\\n  ${a}: "(neutral|info|warn|ok|done|critical)",`));
      }
    }
    // No em dash in any new label.
    expect(entityLabels + actionLabels).not.toContain("—");
    // A status change on each new entity reads in the app's words ("Superseded", "Entered in error"), not raw.
    const words = section(read("src/components/audit-trail.tsx"), "const STATUS_WORDS");
    for (const e of entities) expect(words, `${e} in STATUS_WORDS`).toMatch(new RegExp(`\n  ${e}: [A-Z_]+,`));
  });
});
