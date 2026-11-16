/**
 * The apply / check / roll back / re-apply proof shared by the Specialty EMR
 * migrations (0019, 0020, 0021), on a DISPOSABLE schema only. The same guards
 * and steps as tests/disposable/migration-0018.ts, written once and driven by
 * a description of what each migration adds:
 *
 * - every command needs MIG_SCHEMA=mig_<name> (a clone made by the harness's
 *   `test-schema.mjs create`), refuses a connection that is not the dev
 *   database, a schema without its own patient id sequence, and any statement
 *   that would name a schema other than the disposable one;
 * - work happens inside one transaction per step with `SET LOCAL search_path`
 *   (never a session SET through the pooler);
 * - the migration history is kept in the disposable schema's own copy of the
 *   history table (<schema>.__drizzle_migrations), never in
 *   drizzle.__drizzle_migrations, which is only read;
 * - the public schema's tables, constraints, indexes and the real history's row
 *   count are read before and after every command and must not move.
 *
 * `cycle` fingerprints every existing table's rows (without the migration's
 * new columns, and without the rows its data step adds), applies, checks,
 * compares, probes the constraints inside a transaction that is rolled back,
 * rolls back, compares again (and checks everything is gone), applies again,
 * checks, compares, then runs the file again on top of itself (rolled back).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

/** rf-health-dev's project ref ends so (the same guard as tests/disposable/setup.ts). */
const DEV_REF_SUFFIX = "bczt";
const REPO = path.resolve(__dirname, "..", "..");
const HISTORY = "__drizzle_migrations";

export type Migration = {
  tag: string;
  /** Tables the migration creates (with RLS on and nothing granted). */
  newTables: string[];
  /** Columns it adds to existing tables, by table. */
  newColumns: Record<string, string[]>;
  /** Constraints it adds (CHECKs, keys), by name, and indexes by name. */
  newConstraints: string[];
  newIndexes: string[];
  /** What every existing row of a table holds once applied (its new columns' values), as a predicate per table. */
  existingRows?: Record<string, string>;
  /** Rows its data step adds to an existing table, left out of the row fingerprint: a WHERE clause per table. */
  addedRows?: Record<string, string>;
  /** Extra read-only checks once applied. */
  present?: (q: Query, check: Check) => Promise<void>;
  /** Constraint probes; run in a transaction that is rolled back. */
  probes: (q: Query, attempt: Attempt, check: Check) => Promise<void>;
};

export type Query = <T extends Record<string, unknown>>(text: string, values?: unknown[]) => Promise<T[]>;
export type Attempt = (stmt: string, values?: unknown[]) => Promise<string>;
export type Check = (label: string, ok: boolean, detail?: string) => void;

class Refused extends Error {}
function refuse(why: string): never {
  throw new Refused(why);
}

let failures = 0;
let passes = 0;
const check: Check = (label, ok, detail = "") => {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

function disposableSchema(): string {
  const s = process.env.MIG_SCHEMA ?? "";
  if (!/^mig_[a-z0-9_]+$/.test(s)) refuse("MIG_SCHEMA must name the disposable schema (mig_<name>)");
  return s;
}

async function connect(): Promise<Client> {
  const raw = process.env.DATABASE_URL;
  if (!raw) return refuse("DATABASE_URL is not set: pass --env-file=<.env.local>");
  const ref = new URL(raw).username.split(".")[1] ?? "";
  if (!ref.endsWith(DEV_REF_SUFFIX)) refuse(`the connection is not the dev database (ref ...${ref.slice(-4)})`);
  const c = new Client({ connectionString: raw, ssl: { rejectUnauthorized: false } });
  await c.connect();
  return c;
}

const bare = (sql: string) => sql.replace(/--.*$/gm, "").replace(/'(?:[^']|'')*'/g, "''");

function statementsFor(file: string, schema: string, breakpoints: boolean): string[] {
  const raw = fs.readFileSync(file, "utf8").replace(/"public"\./g, `"${schema}".`);
  const parts = breakpoints ? raw.split("--> statement-breakpoint") : [raw];
  const out = parts.map((s) => s.trim()).filter((s) => bare(s).trim() !== "");
  for (const st of out) {
    const b = bare(st);
    if (/\bsearch_path\b|\bset\s+(local\s+)?role\b|\bset\s+session\b/i.test(b)) refuse(`a statement changes the session: ${b.slice(0, 80)}`);
    if (/\bdrizzle\b|\bpublic\b/i.test(b)) refuse(`a statement names public or drizzle: ${b.slice(0, 80)}`);
    // Qualified names: only the disposable schema. Table aliases (c."id", s."name") are not schemas.
    for (const m of b.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*\.\s*"[A-Za-z_]/g)) {
      if (m[1] !== schema) refuse(`a statement names schema "${m[1]}": ${b.slice(0, 80)}`);
    }
  }
  return out;
}

function journalWhen(tag: string): number {
  const journal = JSON.parse(fs.readFileSync(path.join(REPO, "drizzle", "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const e = journal.entries.find((x) => x.tag === tag);
  if (!e) refuse(`${tag} is not in drizzle/meta/_journal.json`);
  return e.when;
}

export async function runCycle(m: Migration): Promise<void> {
  const cmd = process.argv[2] ?? "";
  if (!["apply", "rollback", "check", "cycle"].includes(cmd)) refuse(`unknown command "${cmd}": apply, rollback, check, cycle`);
  const schema = disposableSchema();
  const c = await connect();
  const q: Query = async (text, values = []) => (await c.query(text, values)).rows;

  const realFingerprint = async () => {
    const t = (await q<{ n: number }>(`select count(*)::int n from information_schema.tables where table_schema = 'public'`))[0].n;
    const h = (await q<{ n: number }>(`select count(*)::int n from drizzle.__drizzle_migrations`))[0].n;
    const con = (await q<{ n: number }>(`select count(*)::int n from pg_constraint where connamespace = 'public'::regnamespace`))[0].n;
    const idx = (await q<{ n: number }>(`select count(*)::int n from pg_indexes where schemaname = 'public'`))[0].n;
    const mine = (await q<{ n: number }>(
      `select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])`,
      [m.newTables]
    ))[0].n;
    return `public tables ${t}, migration history rows ${h}, public constraints ${con}, public indexes ${idx}, ${m.tag} tables in public ${mine}`;
  };

  const inSchema = async <T>(mode: "READ WRITE" | "READ ONLY", work: () => Promise<T>, keep = true): Promise<T> => {
    await c.query(`BEGIN ${mode}`);
    try {
      await c.query(`SET LOCAL search_path = ${schema}`);
      await c.query(`SET LOCAL statement_timeout = '120s'`);
      const cur = (await q<{ s: string }>(`select current_schema() as s`))[0]?.s;
      if (cur !== schema) refuse(`current_schema() is ${cur}, not ${schema}: create the disposable clone first`);
      const seq = (await q<{ s: string | null }>(`select pg_get_serial_sequence('patient', 'id') as s`))[0]?.s ?? "";
      if (!seq.startsWith(`${schema}.`)) refuse(`patient.id in ${schema} does not own a sequence of its own (${seq || "none"})`);
      const out = await work();
      await c.query(keep ? "COMMIT" : "ROLLBACK");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  };

  const attempt: Attempt = async (stmt, values = []) => {
    await c.query("SAVEPOINT probe");
    try {
      await c.query(stmt, values);
      await c.query("RELEASE SAVEPOINT probe");
      return "ok";
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT probe");
      return (e as { code?: string }).code ?? "error";
    }
  };

  const ensureHistory = async () => {
    const have = (await q<{ t: string | null }>(`select to_regclass('${schema}.${HISTORY}')::text as t`))[0]?.t;
    if (have) return;
    await c.query(`CREATE TABLE "${schema}"."${HISTORY}" (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
    await c.query(`INSERT INTO "${schema}"."${HISTORY}" (hash, created_at) SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id`);
  };
  const when = journalWhen(m.tag);
  const historyRows = async () => (await q<{ n: number }>(`select count(*)::int n from "${schema}"."${HISTORY}" where created_at = $1`, [when]))[0].n;

  const apply = async () => {
    const file = path.join(REPO, "drizzle", `${m.tag}.sql`);
    const statements = statementsFor(file, schema, true);
    const hash = crypto.createHash("sha256").update(fs.readFileSync(file, "utf8")).digest("hex");
    await inSchema("READ WRITE", async () => {
      await ensureHistory();
      if ((await historyRows()) > 0) refuse(`${m.tag} is already recorded in ${schema}.${HISTORY}`);
      for (const st of statements) await c.query(st);
      await c.query(`INSERT INTO "${schema}"."${HISTORY}" (hash, created_at) VALUES ($1, $2)`, [hash, when]);
    });
    console.log(`applied ${m.tag} to ${schema} (${statements.length} statements) and recorded it in ${schema}.${HISTORY}`);
  };

  const rollback = async () => {
    const [script] = statementsFor(path.join(REPO, "drizzle", "rollback", `${m.tag}.down.sql`), schema, false);
    await inSchema("READ WRITE", async () => {
      await ensureHistory();
      await c.query(script);
      await c.query(`DELETE FROM "${schema}"."${HISTORY}" WHERE created_at = $1`, [when]);
    });
    console.log(`rolled back ${m.tag} on ${schema} and removed its history row there`);
  };

  const objectsIn = async () => {
    const tables = (await q<{ t: string }>(
      `select table_name t from information_schema.tables where table_schema = $1 and table_name = any($2::text[])`,
      [schema, m.newTables]
    )).map((r) => r.t);
    const cols = (await q<{ k: string }>(
      `select table_name || '.' || column_name k from information_schema.columns where table_schema = $1 and table_name = any($2::text[])`,
      [schema, Object.keys(m.newColumns)]
    )).map((r) => r.k).filter((k) => Object.entries(m.newColumns).some(([t, cs]) => cs.some((col) => `${t}.${col}` === k)));
    const cons = (await q<{ n: string }>(
      `select conname n from pg_constraint where connamespace = $1::regnamespace and conname = any($2::text[])`,
      [schema, m.newConstraints]
    )).map((r) => r.n);
    const idx = (await q<{ n: string }>(`select indexname n from pg_indexes where schemaname = $1 and indexname = any($2::text[])`, [schema, m.newIndexes])).map((r) => r.n);
    return { tables, cols, cons, idx };
  };
  const columnCount = Object.values(m.newColumns).flat().length;

  const checkPresent = async () => {
    await inSchema("READ ONLY", async () => {
      const o = await objectsIn();
      check(`the ${m.newTables.length} new table(s) exist`, o.tables.length === m.newTables.length, o.tables.join(", "));
      check(`the ${columnCount} new column(s) exist`, o.cols.length === columnCount, o.cols.join(", "));
      check(`the ${m.newConstraints.length} new constraint(s) exist`, o.cons.length === m.newConstraints.length, o.cons.join(", "));
      check(`the ${m.newIndexes.length} new index(es) exist`, o.idx.length === m.newIndexes.length, o.idx.join(", "));
      for (const t of m.newTables) {
        const r = (await q<{ rls: boolean }>(`select relrowsecurity rls from pg_class where relnamespace = $1::regnamespace and relname = $2`, [schema, t]))[0];
        check(`RLS is on for ${t}`, !!r?.rls);
        const grants = (await q<{ n: number }>(
          `select count(*)::int n from information_schema.role_table_grants where table_schema = $1 and table_name = $2 and grantee in ('anon', 'authenticated')`,
          [schema, t]
        ))[0].n;
        check(`nothing on ${t} is granted to anon or authenticated`, grants === 0, `${grants}`);
      }
      const outside = (await q<{ n: number }>(
        `select count(*)::int n from pg_constraint k join pg_class r on r.oid = k.confrelid
          where k.contype = 'f' and k.connamespace = $1::regnamespace and r.relnamespace <> $1::regnamespace`,
        [schema]
      ))[0].n;
      check(`no foreign key in ${schema} points outside it`, outside === 0, `${outside}`);
      for (const [t, holds] of Object.entries(m.existingRows ?? {})) {
        const n = (await q<{ n: number }>(`select count(*)::int n from "${t}" where not (${holds})`))[0].n;
        check(`every existing row of ${t}: ${holds}`, n === 0, `${n}`);
      }
      if (m.present) await m.present(q, check);
      check(`exactly one ${m.tag} row in ${schema}.${HISTORY}`, (await historyRows()) === 1);
    });
  };

  const checkAbsent = async () => {
    await inSchema("READ ONLY", async () => {
      const o = await objectsIn();
      check("rollback removed the new tables, columns, constraints and indexes", o.tables.length + o.cols.length + o.cons.length + o.idx.length === 0, [...o.tables, ...o.cols, ...o.cons, ...o.idx].join(", "));
      check(`no ${m.tag} row left in ${schema}.${HISTORY}`, (await historyRows()) === 0);
    });
  };

  type Snapshot = Record<string, string>;
  const snapshot = async (): Promise<Snapshot> =>
    inSchema("READ ONLY", async () => {
      const tables = (await q<{ t: string }>(
        `select table_name as t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE' and table_name <> $2 and not (table_name = any($3::text[])) order by 1`,
        [schema, HISTORY, m.newTables]
      )).map((r) => r.t);
      const out: Snapshot = {};
      for (const t of tables) {
        const drop = m.newColumns[t] ?? [];
        const where = m.addedRows?.[t] ? `where not (${m.addedRows[t]})` : "";
        const r = (await q<{ n: number; h: string }>(
          `select count(*)::int n, md5(coalesce(string_agg(j::text, E'\\n' order by j::text), '')) h
             from (select to_jsonb(x) - $1::text[] as j from "${t}" x ${where}) y`,
          [drop]
        ))[0];
        out[`rows:${t}`] = `${r.n}:${r.h}`;
      }
      const defs = await q<{ t: string; d: string }>(
        `select conrelid::regclass::text as t, string_agg(conname || ' ' || pg_get_constraintdef(oid), E'\\n' order by conname) as d
           from pg_constraint where connamespace = $1::regnamespace and not (conname = any($2::text[]))
            and not (conrelid::regclass::text = any($3::text[])) group by 1`,
        [schema, m.newConstraints, [HISTORY, `${schema}.${HISTORY}`, ...m.newTables, ...m.newTables.map((t) => `${schema}.${t}`)]]
      );
      for (const d of defs) out[`constraints:${d.t}`] = crypto.createHash("md5").update(d.d).digest("hex");
      const idx = await q<{ t: string; d: string }>(
        `select tablename as t, string_agg(indexdef, E'\\n' order by indexname) as d from pg_indexes
          where schemaname = $1 and tablename <> $2 and not (tablename = any($3::text[])) and not (indexname = any($4::text[])) group by 1`,
        [schema, HISTORY, m.newTables, m.newIndexes]
      );
      for (const d of idx) out[`indexes:${d.t}`] = crypto.createHash("md5").update(d.d).digest("hex");
      return out;
    });

  const compare = (label: string, before: Snapshot, after: Snapshot) => {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const changed = [...keys].filter((k) => before[k] !== after[k]);
    const tables = Object.keys(before).filter((k) => k.startsWith("rows:")).length;
    check(`${label}: every existing row, constraint and index unchanged (${tables} tables)`, changed.length === 0, changed.join(", "));
  };

  const probes = async () => {
    await inSchema("READ WRITE", async () => m.probes(q, attempt, check), false);
  };

  const rerun = async () => {
    const statements = statementsFor(path.join(REPO, "drizzle", `${m.tag}.sql`), schema, true);
    let failed = "";
    await inSchema(
      "READ WRITE",
      async () => {
        for (const st of statements) if ((await attempt(st)) !== "ok") failed ||= bare(st).trim().slice(0, 60);
      },
      false
    );
    check("the file runs again on top of itself without an error", failed === "", failed);
  };

  try {
    const real = await realFingerprint();
    console.log(`real database before: [${real}]`);
    if (cmd === "apply") await apply();
    else if (cmd === "rollback") await rollback();
    else if (cmd === "check") await checkPresent();
    else {
      const before = await snapshot();
      console.log(`fingerprinted ${Object.keys(before).filter((k) => k.startsWith("rows:")).length} existing tables in ${schema}`);
      await apply();
      await checkPresent();
      compare("after apply", before, await snapshot());
      await probes();
      await rollback();
      await checkAbsent();
      compare("after rollback", before, await snapshot());
      await apply();
      await checkPresent();
      compare("after re-apply", before, await snapshot());
      await rerun();
    }
    const after = await realFingerprint();
    console.log(`real database after:  [${after}]`);
    check("the real database is unchanged (public tables, constraints, indexes, real migration history)", after === real, after);
  } finally {
    await c.end();
  }
  console.log(failures ? `\n${failures} check(s) FAILED, ${passes} passed` : `\nall ${passes} checks passed`);
  if (failures) process.exitCode = 1;
}

export function main(m: Migration) {
  runCycle(m).catch((e: unknown) => {
    console.error(e instanceof Refused ? `refused: ${e.message}` : e);
    process.exitCode = 2;
  });
}
