/**
 * Migration 0018 (ward round notes entered by a nurse, the ordering doctor) on
 * a DISPOSABLE schema only: apply it, roll it back, check it, and prove on a
 * clone that carries real rows that it leaves every existing row exactly as it
 * was. Modelled on tests/disposable/migration-0017.ts, with its guards.
 *
 * Never against public or production. Every command needs
 * MIG_SCHEMA=mig_<name> (a clone made by the harness's `test-schema.mjs
 * create`), refuses a connection that is not the dev database, a schema without
 * its own patient id sequence, and any statement of the migration that would
 * name a schema other than the disposable one. Work happens inside one
 * transaction per step with `SET LOCAL search_path` (never a session SET
 * through the pooler). The migration history is kept in the disposable
 * schema's own copy of the history table (<schema>.__drizzle_migrations),
 * never in drizzle.__drizzle_migrations, which is only read. The public
 * schema's table count, columns, constraints and the real history's row count
 * are read before and after every command and must not move. The connection
 * string comes from the env file and is never printed.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0018.ts <command>
 *
 *   apply     Applies drizzle/0018_ward_round_notes_and_ordering_doctor.sql to
 *             the schema and records it in <schema>.__drizzle_migrations
 *             (copied from the real history first). Refuses if 0018 is already
 *             recorded there.
 *   rollback  Runs drizzle/rollback/0018_ward_round_notes_and_ordering_doctor.down.sql
 *             on the schema and removes 0018's history row there.
 *   check     Read-only: 0018's columns, foreign keys and CHECKs are in place,
 *             every new column is NULL on every row, and the history holds
 *             exactly one 0018 row.
 *   cycle     The full proof, ending with 0018 applied: fingerprint every
 *             existing table's rows (without the new columns), apply, check,
 *             compare, probe the constraints (inside a transaction that is
 *             rolled back), roll back, compare again (and the columns, keys,
 *             CHECKs and history row are gone), apply again, check, compare;
 *             then run the file again on top of itself (rolled back).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

/** rf-health-dev's project ref ends so (the same guard as tests/disposable/setup.ts). */
const DEV_REF_SUFFIX = "bczt";
const REPO = path.resolve(__dirname, "..", "..");
const TAG = "0018_ward_round_notes_and_ordering_doctor";
/** The columns 0018 adds, by table. */
const NEW_COLUMNS: Record<string, string[]> = {
  lab_order: ["ordered_by"],
  radiology_order: ["ordered_by"],
  clinical_note: ["entered_by", "on_behalf_of", "confirmed_by", "confirmed_at"],
};
const NEW_FKS = [
  "lab_order_ordered_by_app_user_id_fk",
  "radiology_order_ordered_by_app_user_id_fk",
  "clinical_note_entered_by_app_user_id_fk",
  "clinical_note_on_behalf_of_consultant_id_fk",
  "clinical_note_confirmed_by_app_user_id_fk",
];
const NEW_CHECKS = ["clinical_note_confirmation_check", "clinical_note_entered_on_behalf_check", "clinical_note_entered_signed_check"];
const HISTORY = "__drizzle_migrations";

class Refused extends Error {}
function refuse(why: string): never {
  throw new Refused(why);
}

let failures = 0;
let passes = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}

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

type Row = Record<string, unknown>;
const rows = async <T extends Row>(c: Client, text: string, values: unknown[] = []) => (await c.query<T>(text, values)).rows;

/** The journal's "when" for 0018: the history row's created_at. */
function journalWhen(): number {
  const journal = JSON.parse(fs.readFileSync(path.join(REPO, "drizzle", "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const e = journal.entries.find((x) => x.tag === TAG);
  if (!e) refuse(`${TAG} is not in drizzle/meta/_journal.json`);
  return e.when;
}

/** Comments and string literals removed, so only the SQL itself is inspected. */
function bare(sql: string): string {
  return sql.replace(/--.*$/gm, "").replace(/'(?:[^']|'')*'/g, "''");
}

/**
 * The file's statements with "public". rewritten to the disposable schema, as
 * the harness does when it clones. Refuses any statement that would still name
 * another schema (qualified names, the real history, search_path, roles). A
 * `DO $$` guard's '"clinical_note"'::regclass resolves through the transaction's
 * search_path, so it reads the disposable schema's table.
 */
function statementsFor(file: string, schema: string, breakpoints: boolean): string[] {
  const raw = fs.readFileSync(file, "utf8").replace(/"public"\./g, `"${schema}".`);
  const parts = breakpoints ? raw.split("--> statement-breakpoint") : [raw];
  const out = parts.map((s) => s.trim()).filter((s) => bare(s).trim() !== "");
  for (const st of out) {
    const b = bare(st);
    if (/\bsearch_path\b|\bset\s+(local\s+)?role\b|\bset\s+session\b/i.test(b)) refuse(`a statement changes the session: ${b.slice(0, 80)}`);
    if (/\bdrizzle\b|\bpublic\b/i.test(b)) refuse(`a statement names public or drizzle: ${b.slice(0, 80)}`);
    for (const m of b.matchAll(/"?([A-Za-z_][A-Za-z0-9_]*)"?\s*\.\s*"?[A-Za-z_]/g)) {
      if (m[1] !== schema) refuse(`a statement names schema "${m[1]}": ${b.slice(0, 80)}`);
    }
  }
  return out;
}

/** The real database's fingerprint: public's tables, the 0018 columns there, constraints, and the real history's rows. Read-only. */
async function realFingerprint(c: Client): Promise<string> {
  const t = (await rows<{ n: number }>(c, `select count(*)::int n from information_schema.tables where table_schema = 'public'`))[0].n;
  const h = (await rows<{ n: number }>(c, `select count(*)::int n from drizzle.__drizzle_migrations`))[0].n;
  const cols = (
    await rows<{ n: number }>(
      c,
      `select count(*)::int n from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (${Object.entries(NEW_COLUMNS)
        .flatMap(([t, cs]) => cs.map((col) => `('${t}', '${col}')`))
        .join(", ")})`
    )
  )[0].n;
  const con = (await rows<{ n: number }>(c, `select count(*)::int n from pg_constraint where connamespace = 'public'::regnamespace`))[0].n;
  const idx = (await rows<{ n: number }>(c, `select count(*)::int n from pg_indexes where schemaname = 'public'`))[0].n;
  return `public tables ${t}, migration history rows ${h}, 0018 columns in public ${cols}, public constraints ${con}, public indexes ${idx}`;
}

/** `work` inside one transaction whose search_path is `schema` alone. */
async function inSchema<T>(c: Client, schema: string, mode: "READ WRITE" | "READ ONLY", work: () => Promise<T>, keep = true): Promise<T> {
  await c.query(`BEGIN ${mode}`);
  try {
    await c.query(`SET LOCAL search_path = ${schema}`);
    await c.query(`SET LOCAL statement_timeout = '120s'`);
    const cur = (await rows<{ s: string }>(c, `select current_schema() as s`))[0]?.s;
    if (cur !== schema) refuse(`current_schema() is ${cur}, not ${schema}: create the disposable clone first`);
    const seq = (await rows<{ s: string | null }>(c, `select pg_get_serial_sequence('patient', 'id') as s`))[0]?.s ?? "";
    // A clone whose ids still drew on public's sequences would advance the real ones.
    if (!seq.startsWith(`${schema}.`)) refuse(`patient.id in ${schema} does not own a sequence of its own (${seq || "none"})`);
    const out = await work();
    await c.query(keep ? "COMMIT" : "ROLLBACK");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  }
}

/** The schema's own copy of the migration history, made from the real one (read only) the first time. */
async function ensureHistory(c: Client, schema: string) {
  const have = (await rows<{ t: string | null }>(c, `select to_regclass('${schema}.${HISTORY}')::text as t`))[0]?.t;
  if (have) return;
  await c.query(`CREATE TABLE "${schema}"."${HISTORY}" (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
  await c.query(`INSERT INTO "${schema}"."${HISTORY}" (hash, created_at) SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id`);
}

const historyRows = async (c: Client, schema: string, when: number) =>
  (await rows<{ n: number }>(c, `select count(*)::int n from "${schema}"."${HISTORY}" where created_at = $1`, [when]))[0].n;

async function apply(c: Client, schema: string) {
  const file = path.join(REPO, "drizzle", `${TAG}.sql`);
  const statements = statementsFor(file, schema, true);
  const when = journalWhen();
  const hash = crypto.createHash("sha256").update(fs.readFileSync(file, "utf8")).digest("hex");
  await inSchema(c, schema, "READ WRITE", async () => {
    await ensureHistory(c, schema);
    if ((await historyRows(c, schema, when)) > 0) refuse(`${TAG} is already recorded in ${schema}.${HISTORY}`);
    for (const st of statements) await c.query(st);
    await c.query(`INSERT INTO "${schema}"."${HISTORY}" (hash, created_at) VALUES ($1, $2)`, [hash, when]);
  });
  console.log(`applied ${TAG} to ${schema} (${statements.length} statements) and recorded it in ${schema}.${HISTORY}`);
}

async function rollback(c: Client, schema: string) {
  const file = path.join(REPO, "drizzle", "rollback", `${TAG}.down.sql`);
  const [script] = statementsFor(file, schema, false);
  const when = journalWhen();
  await inSchema(c, schema, "READ WRITE", async () => {
    await ensureHistory(c, schema);
    await c.query(script);
    await c.query(`DELETE FROM "${schema}"."${HISTORY}" WHERE created_at = $1`, [when]);
  });
  console.log(`rolled back ${TAG} on ${schema} and removed its history row there`);
}

/* ── Checks ─────────────────────────────────────────────────────────────── */

const columnPairs = () => Object.entries(NEW_COLUMNS).flatMap(([t, cs]) => cs.map((col) => [t, col] as const));

async function columnsIn(c: Client, schema: string): Promise<string[]> {
  const r = await rows<{ t: string; c: string }>(
    c,
    `select table_name t, column_name c from information_schema.columns where table_schema = $1 and table_name = any($2::text[])`,
    [schema, Object.keys(NEW_COLUMNS)]
  );
  const have = new Set(r.map((x) => `${x.t}.${x.c}`));
  return columnPairs().map(([t, col]) => `${t}.${col}`).filter((k) => have.has(k));
}

async function constraintsIn(c: Client, schema: string, names: string[]): Promise<string[]> {
  return (
    await rows<{ n: string }>(c, `select conname n from pg_constraint where connamespace = $1::regnamespace and conname = any($2::text[])`, [schema, names])
  ).map((r) => r.n);
}

async function checkPresent(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    const cols = await columnsIn(c, schema);
    check(`all ${columnPairs().length} new columns exist in ${schema}`, cols.length === columnPairs().length, cols.join(", "));
    const fks = await constraintsIn(c, schema, NEW_FKS);
    check("the five foreign keys exist", fks.length === NEW_FKS.length, fks.join(", "));
    const outside = await rows<{ n: number }>(
      c,
      `select count(*)::int n from pg_constraint k join pg_class r on r.oid = k.confrelid
        where k.contype = 'f' and k.connamespace = $1::regnamespace and r.relnamespace <> $1::regnamespace`,
      [schema]
    );
    check(`no foreign key in ${schema} points outside it`, outside[0].n === 0, `${outside[0].n}`);
    const checks = await constraintsIn(c, schema, NEW_CHECKS);
    check(`the ${NEW_CHECKS.length} CHECKs exist`, checks.length === NEW_CHECKS.length, checks.join(", "));
    for (const [t, cs] of Object.entries(NEW_COLUMNS)) {
      const n = (await rows<{ n: number }>(c, `select count(*)::int n from "${t}" where ${cs.map((col) => `"${col}" is not null`).join(" or ")}`))[0].n;
      check(`every new column of ${t} is NULL on every existing row`, n === 0, `${n}`);
    }
    // No table is created, so RLS is as before: on for the three tables.
    const rls = await rows<{ relname: string; rls: boolean }>(
      c,
      `select relname, relrowsecurity rls from pg_class where relnamespace = $1::regnamespace and relname = any($2::text[])`,
      [schema, Object.keys(NEW_COLUMNS)]
    );
    check("RLS still on for lab_order, radiology_order and clinical_note", rls.length === 3 && rls.every((r) => r.rls), rls.map((r) => `${r.relname}:${r.rls}`).join(", "));
    check(`exactly one ${TAG} row in ${schema}.${HISTORY}`, (await historyRows(c, schema, journalWhen())) === 1);
  });
}

async function checkAbsent(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    check(`rollback removed the six columns from ${schema}`, (await columnsIn(c, schema)).length === 0);
    const left = await constraintsIn(c, schema, [...NEW_FKS, ...NEW_CHECKS]);
    check("rollback removed the foreign keys and CHECKs", left.length === 0, left.join(", "));
    check(`no ${TAG} row left in ${schema}.${HISTORY}`, (await historyRows(c, schema, journalWhen())) === 0);
  });
}

/** Every existing table's rows (as JSON without 0018's columns, sorted), and its constraints and indexes, as hashes. */
type Snapshot = Record<string, string>;
async function snapshot(c: Client, schema: string): Promise<Snapshot> {
  return await inSchema(c, schema, "READ ONLY", async () => {
    const tables = (
      await rows<{ t: string }>(
        c,
        `select table_name as t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE' and table_name <> $2 order by 1`,
        [schema, HISTORY]
      )
    ).map((r) => r.t);
    const out: Snapshot = {};
    for (const t of tables) {
      const drop = NEW_COLUMNS[t] ?? [];
      const r = (
        await rows<{ n: number; h: string }>(
          c,
          `select count(*)::int n, md5(coalesce(string_agg(j::text, E'\\n' order by j::text), '')) h
             from (select to_jsonb(x) - $1::text[] as j from "${t}" x) y`,
          [drop]
        )
      )[0];
      out[`rows:${t}`] = `${r.n}:${r.h}`;
    }
    const defs = await rows<{ t: string; d: string }>(
      c,
      `select conrelid::regclass::text as t, string_agg(conname || ' ' || pg_get_constraintdef(oid), E'\\n' order by conname) as d
         from pg_constraint where connamespace = $1::regnamespace and not (conname = any($2::text[]))
          and not (conrelid::regclass::text = any($3::text[])) group by 1`,
      // The schema's own history table is made by the first apply: not one of the tables compared.
      [schema, [...NEW_FKS, ...NEW_CHECKS], [HISTORY, `${schema}.${HISTORY}`]]
    );
    for (const d of defs) out[`constraints:${d.t}`] = crypto.createHash("md5").update(d.d).digest("hex");
    const idx = await rows<{ t: string; d: string }>(
      c,
      `select tablename as t, string_agg(indexdef, E'\\n' order by indexname) as d from pg_indexes where schemaname = $1 and tablename <> $2 group by 1`,
      [schema, HISTORY]
    );
    for (const d of idx) out[`indexes:${d.t}`] = crypto.createHash("md5").update(d.d).digest("hex");
    return out;
  });
}

function compare(label: string, before: Snapshot, after: Snapshot) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter((k) => before[k] !== after[k]);
  const tables = Object.keys(before).filter((k) => k.startsWith("rows:")).length;
  check(`${label}: every existing row, constraint and index unchanged (${tables} tables)`, changed.length === 0, changed.join(", "));
  for (const t of Object.keys(NEW_COLUMNS))
    check(`${label}: ${t} rows identical`, before[`rows:${t}`] === after[`rows:${t}`], before[`rows:${t}`]);
}

/* ── Constraint probes (rolled back) ────────────────────────────────────── */

async function attempt(c: Client, stmt: string, values: unknown[] = []): Promise<string> {
  await c.query("SAVEPOINT probe");
  try {
    await c.query(stmt, values);
    await c.query("RELEASE SAVEPOINT probe");
    return "ok";
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT probe");
    return (e as { code?: string }).code ?? "error";
  }
}

async function probes(c: Client, schema: string) {
  await inSchema(
    c,
    schema,
    "READ WRITE",
    async () => {
      const nurse = (await rows<{ id: number }>(c, `select id from app_user where role = 'nurse' order by id limit 1`))[0]?.id;
      const doctor = (await rows<{ id: number }>(c, `select id from app_user where role = 'doctor' order by id limit 1`))[0]?.id;
      const consultantId = (await rows<{ id: number }>(c, `select id from consultant order by id limit 1`))[0]?.id;
      const encounterId = (await rows<{ id: number }>(c, `select id from encounter order by id limit 1`))[0]?.id;
      if (!nurse || !doctor || !consultantId || !encounterId) refuse("the clone needs a nurse, a doctor, a consultant and an encounter for the probes");
      const ins = `insert into clinical_note (encounter_id, template_key, payload, authored_by, created_at, signed, entered_by, on_behalf_of, confirmed_by, confirmed_at)
                   values ($1, 'general-medicine', '{"_mode": "round"}'::jsonb, $2, now(), $3, $4, $5, $6, $7)`;
      check("a doctor's own note (no 0018 columns) inserts", (await attempt(c, ins, [encounterId, doctor, true, null, null, null, null])) === "ok");
      check(
        "a nurse's note on a consultant's behalf, unsigned, inserts",
        (await attempt(c, ins, [encounterId, null, false, nurse, consultantId, null, null])) === "ok"
      );
      check(
        "entered by a nurse with no consultant is refused (entered_on_behalf CHECK)",
        (await attempt(c, ins, [encounterId, null, false, nurse, null, null, null])) === "23514"
      );
      check(
        "confirmed_by without confirmed_at is refused (confirmation CHECK)",
        (await attempt(c, ins, [encounterId, doctor, true, nurse, consultantId, doctor, null])) === "23514"
      );
      check(
        "confirmed_at without confirmed_by is refused (confirmation CHECK)",
        (await attempt(c, ins, [encounterId, doctor, true, nurse, consultantId, null, new Date()])) === "23514"
      );
      check(
        "a confirmed note (who and when together) inserts",
        (await attempt(c, ins, [encounterId, doctor, true, nurse, consultantId, doctor, new Date()])) === "ok"
      );
      check(
        "entered by a nurse and signed before any confirmation is refused (entered_signed CHECK)",
        (await attempt(c, ins, [encounterId, doctor, true, nurse, consultantId, null, null])) === "23514"
      );
      check(
        "entered by a nurse, confirmed but left unsigned is refused (entered_signed CHECK)",
        (await attempt(c, ins, [encounterId, doctor, false, nurse, consultantId, doctor, new Date()])) === "23514"
      );
      check(
        "entered by a nurse, confirmed and signed together is accepted (entered_signed CHECK)",
        (await attempt(c, ins, [encounterId, doctor, true, nurse, consultantId, doctor, new Date()])) === "ok"
      );
      check(
        "a doctor's own unsigned draft is accepted (entered_signed CHECK applies only to entered notes)",
        (await attempt(c, ins, [encounterId, doctor, false, null, null, null, null])) === "ok"
      );
      check("an entered_by naming no login is refused (foreign key)", (await attempt(c, ins, [encounterId, null, false, 2147483000, consultantId, null, null])) === "23503");
      check("an on_behalf_of naming no consultant is refused (foreign key)", (await attempt(c, ins, [encounterId, null, false, nurse, 2147483000, null, null])) === "23503");
      const lab = (await rows<{ id: number }>(c, `select id from lab_order order by id limit 1`))[0]?.id;
      if (lab) {
        check("lab_order.ordered_by takes a login", (await attempt(c, `update lab_order set ordered_by = $2 where id = $1`, [lab, doctor])) === "ok");
        check("lab_order.ordered_by naming no login is refused", (await attempt(c, `update lab_order set ordered_by = 2147483000 where id = $1`, [lab])) === "23503");
      }
      const rad = (await rows<{ id: number }>(c, `select id from radiology_order order by id limit 1`))[0]?.id;
      if (rad) {
        check("radiology_order.ordered_by naming no login is refused", (await attempt(c, `update radiology_order set ordered_by = 2147483000 where id = $1`, [rad])) === "23503");
      }
    },
    false
  );
  await inSchema(c, schema, "READ ONLY", async () => {
    const n = (await rows<{ n: number }>(c, `select count(*)::int n from clinical_note where entered_by is not null or confirmed_by is not null`))[0].n;
    const o = (await rows<{ n: number }>(c, `select count(*)::int n from lab_order where ordered_by is not null`))[0].n;
    check("the probes were rolled back (no 0018 value on any row)", n === 0 && o === 0, `${n}/${o}`);
  });
}

/** The file run again on top of itself (IF NOT EXISTS, guarded ADD CONSTRAINT) raises nothing. Rolled back. */
async function rerun(c: Client, schema: string) {
  const statements = statementsFor(path.join(REPO, "drizzle", `${TAG}.sql`), schema, true);
  let failed = "";
  await inSchema(
    c,
    schema,
    "READ WRITE",
    async () => {
      for (const st of statements) {
        if ((await attempt(c, st)) !== "ok") failed ||= bare(st).trim().slice(0, 60);
      }
    },
    false
  );
  check("the file runs again on top of itself without an error", failed === "", failed);
}

async function cycle(c: Client, schema: string) {
  const before = await snapshot(c, schema);
  console.log(`fingerprinted ${Object.keys(before).filter((k) => k.startsWith("rows:")).length} existing tables in ${schema}`);
  await apply(c, schema);
  await checkPresent(c, schema);
  compare("after apply", before, await snapshot(c, schema));
  await probes(c, schema);
  await rollback(c, schema);
  await checkAbsent(c, schema);
  compare("after rollback", before, await snapshot(c, schema));
  await apply(c, schema);
  await checkPresent(c, schema);
  compare("after re-apply", before, await snapshot(c, schema));
  await rerun(c, schema);
}

async function main() {
  const cmd = process.argv[2] ?? "";
  const commands: Record<string, (c: Client, s: string) => Promise<void>> = { apply, rollback, check: checkPresent, cycle };
  const run = commands[cmd];
  if (!run) refuse(`unknown command "${cmd}": ${Object.keys(commands).join(", ")}`);
  const schema = disposableSchema();
  const c = await connect();
  try {
    const real = await realFingerprint(c);
    console.log(`real database before: [${real}]`);
    await run(c, schema);
    const after = await realFingerprint(c);
    console.log(`real database after:  [${after}]`);
    check("the real database is unchanged (public tables, 0018 columns, constraints, real migration history)", after === real, after);
  } finally {
    await c.end();
  }
  console.log(failures ? `\n${failures} check(s) FAILED, ${passes} passed` : `\nall ${passes} checks passed`);
  if (failures) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Refused ? `refused: ${e.message}` : e);
  process.exitCode = 2;
});
