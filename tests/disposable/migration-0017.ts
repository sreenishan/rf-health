/**
 * Migration 0017 (consents and patient history) on a DISPOSABLE schema only:
 * apply it, roll it back, check it, and prove on a clone that carries real rows
 * that it leaves every existing row exactly as it was (the plan's critic
 * section: "migration on a clone with existing data").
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
 * schema's table count and the real history's row count are read before and
 * after every command and must not move. The connection string comes from the
 * env file and is never printed.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0017.ts <command>
 *
 *   apply     Applies drizzle/0017_consents_patient_history.sql to the schema
 *             and records it in <schema>.__drizzle_migrations (copied from the
 *             real history first). Refuses if 0017 is already recorded there.
 *   rollback  Runs drizzle/rollback/0017_consents_patient_history.down.sql on the
 *             schema and removes 0017's history row there.
 *   check     Read-only: 0017's tables, checks, indexes, RLS and grants are in
 *             place, and the history holds exactly one 0017 row.
 *   cycle     The full proof, ending with 0017 applied: fingerprint every
 *             existing table's rows, apply, check, compare, probe the
 *             constraints (inside a transaction that is rolled back), roll back,
 *             compare again (and the tables, the surgery index and the history
 *             row are gone), apply again, check, compare; then run the file
 *             again on top of itself and Reset Demo's TRUNCATE (both rolled
 *             back).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as dbSchema from "../../src/lib/db/schema";

/** rf-health-dev's project ref ends so (the same guard as tests/disposable/setup.ts). */
const DEV_REF_SUFFIX = "bczt";
const REPO = path.resolve(__dirname, "..", "..");
const TAG = "0017_consents_patient_history";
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
] as const;
const SURGERY_INDEX = "surgery_id_patient_id_unique";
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

/** The journal's "when" for 0017: the history row's created_at. */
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
 * another schema (qualified names, the real history, search_path, roles).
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

/** The real database's fingerprint: public's table count and the real history's rows. Read-only. */
async function realFingerprint(c: Client): Promise<string> {
  const t = (await rows<{ n: number }>(c, `select count(*)::int n from information_schema.tables where table_schema = 'public'`))[0].n;
  const h = (await rows<{ n: number }>(c, `select count(*)::int n from drizzle.__drizzle_migrations`))[0].n;
  const leaked = (
    await rows<{ n: number }>(c, `select count(*)::int n from information_schema.tables where table_schema = 'public' and table_name = any($1::text[])`, [
      [...NEW_TABLES],
    ])
  )[0].n;
  // 0017's one change to an existing table is an index on surgery: an index or constraint landing in public moves these.
  const idx = (await rows<{ n: number }>(c, `select count(*)::int n from pg_indexes where schemaname = 'public'`))[0].n;
  const con = (await rows<{ n: number }>(c, `select count(*)::int n from pg_constraint where connamespace = 'public'::regnamespace`))[0].n;
  const surgeryIdx = (await rows<{ n: number }>(c, `select count(*)::int n from pg_indexes where schemaname = 'public' and indexname = $1`, [SURGERY_INDEX]))[0].n;
  return `public tables ${t}, migration history rows ${h}, 0017 tables in public ${leaked}, public indexes ${idx}, public constraints ${con}, 0017 surgery index in public ${surgeryIdx}`;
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

async function checkPresent(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    const t = await rows<{ relname: string; rls: boolean }>(
      c,
      `select c.relname, c.relrowsecurity as rls from pg_class c where c.relnamespace = $1::regnamespace and c.relkind = 'r' and c.relname = any($2::text[])`,
      [schema, [...NEW_TABLES]]
    );
    check(`all ${NEW_TABLES.length} new tables exist in ${schema}`, t.length === NEW_TABLES.length, `${t.length}`);
    check("RLS is enabled on every new table", t.every((r) => r.rls), t.filter((r) => !r.rls).map((r) => r.relname).join(", "));
    const grants = await rows<{ n: number }>(
      c,
      `select count(*)::int n from information_schema.role_table_grants where table_schema = $1 and table_name = any($2::text[]) and grantee in ('anon', 'authenticated')`,
      [schema, [...NEW_TABLES]]
    );
    check("no grants to anon or authenticated on the new tables", grants[0].n === 0, `${grants[0].n}`);
    const seqGrants = await rows<{ n: number }>(
      c,
      `select count(*)::int n from information_schema.role_usage_grants where object_schema = $1 and object_name like any($2::text[]) and grantee in ('anon', 'authenticated')`,
      [schema, NEW_TABLES.map((x) => `${x}_id_seq`)]
    );
    check("no grants to anon or authenticated on the new sequences", seqGrants[0].n === 0, `${seqGrants[0].n}`);
    const outside = await rows<{ n: number }>(
      c,
      `select count(*)::int n from pg_constraint k join pg_class r on r.oid = k.confrelid
        where k.contype = 'f' and k.connamespace = $1::regnamespace and r.relnamespace <> $1::regnamespace`,
      [schema]
    );
    check(`no foreign key in ${schema} points outside it`, outside[0].n === 0, `${outside[0].n}`);
    const fk = await rows<{ n: number }>(
      c,
      `select count(*)::int n from pg_constraint where conname = 'procedure_consent_surgery_patient_fk' and conrelid = 'procedure_consent'::regclass and contype = 'f'`
    );
    check("procedure consent's (surgery, patient) foreign key", fk[0].n === 1);
    const uniq = await rows<{ indexname: string }>(
      c,
      `select indexname from pg_indexes where schemaname = $1 and indexname = any($2::text[])`,
      [
        schema,
        [
          SURGERY_INDEX,
          "general_consent_live_unique",
          "procedure_consent_live_unique",
          "report_delivery_consent_active_unique",
          "patient_allergy_active_unique",
          "general_consent_supersedes_id_unique",
          "procedure_consent_supersedes_id_unique",
        ],
      ]
    );
    check("the unique indexes (surgery (id, patient_id), one live consent, one active allergy and report scope)", uniq.length === 7, uniq.map((r) => r.indexname).join(", "));
    const checks = await rows<{ n: number }>(
      c,
      `select count(*)::int n from pg_constraint where contype = 'c' and conrelid::regclass::text = any($1::text[])`,
      [NEW_TABLES.map((x) => `${schema}.${x}`).concat(NEW_TABLES as unknown as string[])]
    );
    check("the CHECK constraints are in place", checks[0].n >= 60, `${checks[0].n}`);
    const empty = await rows<{ n: number }>(
      c,
      NEW_TABLES.map((x) => `select count(*)::int n from "${x}"`).join(" union all ")
    );
    check("every new table is empty", empty.every((r) => r.n === 0), empty.map((r) => r.n).join("/"));
    check(`exactly one ${TAG} row in ${schema}.${HISTORY}`, (await historyRows(c, schema, journalWhen())) === 1);
  });
}

async function checkAbsent(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    const t = await rows<{ n: number }>(
      c,
      `select count(*)::int n from pg_class where relnamespace = $1::regnamespace and relname = any($2::text[])`,
      [schema, [...NEW_TABLES, SURGERY_INDEX]]
    );
    check(`rollback removed the ten tables and the surgery index from ${schema}`, t[0].n === 0, `${t[0].n} left`);
    check(`no ${TAG} row left in ${schema}.${HISTORY}`, (await historyRows(c, schema, journalWhen())) === 0);
  });
}

/** Every existing table's rows (as text, sorted), and its constraints and indexes, as hashes. */
type Snapshot = Record<string, string>;
async function snapshot(c: Client, schema: string): Promise<Snapshot> {
  return await inSchema(c, schema, "READ ONLY", async () => {
    const tables = (
      await rows<{ t: string }>(
        c,
        `select table_name as t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE' and not (table_name = any($2::text[])) order by 1`,
        [schema, [...NEW_TABLES, HISTORY]]
      )
    ).map((r) => r.t);
    const out: Snapshot = {};
    for (const t of tables) {
      const r = (await rows<{ n: number; h: string }>(c, `select count(*)::int n, md5(coalesce(string_agg(x::text, E'\\n' order by x::text), '')) h from "${t}" x`))[0];
      out[`rows:${t}`] = `${r.n}:${r.h}`;
    }
    // patient.allergies on its own, byte for byte (the registration text the banner reads).
    const a = (await rows<{ h: string; n: number }>(c, `select count(allergies)::int n, md5(coalesce(string_agg(id || E'\\t' || coalesce(allergies, E'\\\\N'), E'\\n' order by id), '')) h from patient`))[0];
    out["patient.allergies"] = `${a.n}:${a.h}`;
    const defs = await rows<{ t: string; d: string }>(
      c,
      `select conrelid::regclass::text as t, string_agg(conname || ' ' || pg_get_constraintdef(oid), E'\\n' order by conname) as d
         from pg_constraint where connamespace = $1::regnamespace and not (conrelid::regclass::text = any($2::text[])) group by 1`,
      [schema, [...NEW_TABLES, HISTORY].flatMap((x) => [`${schema}.${x}`, x])]
    );
    for (const d of defs) out[`constraints:${d.t}`] = crypto.createHash("md5").update(d.d).digest("hex");
    const idx = await rows<{ t: string; d: string }>(
      c,
      `select tablename as t, string_agg(indexdef, E'\\n' order by indexname) as d from pg_indexes
        where schemaname = $1 and not (tablename = any($2::text[])) and indexname <> $3 group by 1`,
      [schema, [...NEW_TABLES, HISTORY], SURGERY_INDEX]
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
  check(`${label}: patient_consent rows byte-identical`, before["rows:patient_consent"] === after["rows:patient_consent"], before["rows:patient_consent"]);
  check(`${label}: patient.allergies byte-identical`, before["patient.allergies"] === after["patient.allergies"], before["patient.allergies"]);
}

/* ── Constraint probes (rolled back) ────────────────────────────────────── */

/** Runs `stmt` under a savepoint; returns the SQLSTATE it failed with, or "ok". */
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
      const users = (await rows<{ id: number }>(c, `select id from app_user order by id limit 2`)).map((r) => r.id);
      if (users.length < 2) refuse("the clone needs at least two logins for the probes");
      const [u1, u2] = users;
      const consultant = (await rows<{ id: number }>(c, `select id from consultant order by id limit 1`))[0]?.id;
      if (!consultant) refuse("the clone needs a consultant for the probes");
      const now = new Date();
      // Two synthetic patients, written and rolled back inside this transaction.
      const mk = async (uhid: string, name: string, age: number) =>
        (
          await rows<{ id: number }>(
            c,
            `insert into patient (uhid, name, age, sex, phone, address, created_at) values ($1, $2, $3, 'F', '9000000017', 'No. 4, Probe Street, Chennai 600001', $4) returning id`,
            [uhid, name, age, now]
          )
        )[0].id;
      const pA = await mk("PROBE-0017-A", "Meenakshi Sundaram", 34);
      const pB = await mk("PROBE-0017-B", "Arul Selvan", 12);
      const surgeryB = (
        await rows<{ id: number }>(
          c,
          `insert into surgery (patient_id, procedure_name, surgeon_id, specialty, created_at) values ($1, 'Appendicectomy', $2, 'General Surgery', $3) returning id`,
          [pB, consultant, now]
        )
      )[0].id;
      const scopeAll = `{"consultation_examination": true, "routine_treatment": true, "information_storage": true}`;
      const gc = (vals: string) =>
        `insert into general_consent (patient_id, created_by, consent_version, consent_text, scope, ${vals}`;

      check("general consent: a pending row inserts", (await attempt(c, `${gc("status) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'pending')")}`, [pA, u1, scopeAll])) === "ok");
      check(
        "general consent: a second live row for the same patient is refused (unique)",
        (await attempt(c, `${gc("status) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'pending')")}`, [pA, u1, scopeAll])) === "23505"
      );
      check(
        "general consent: accepted without a signature is refused",
        (await attempt(c, `update general_consent set status = 'accepted', decided_at = now(), decided_by = $2 where patient_id = $1`, [pA, u1])) === "23514"
      );
      check(
        "general consent: accepted without every scope item is refused",
        (await attempt(
          c,
          `update general_consent set status = 'accepted', decided_at = now(), decided_by = $2, signed_at = now(), attested_by = $2, signer_type = 'patient', signer_name = 'Meenakshi Sundaram', scope = '{"consultation_examination": true, "routine_treatment": true, "information_storage": false}'::jsonb where patient_id = $1`,
          [pA, u1]
        )) === "23514"
      );
      check(
        "general consent: a guardian without a relationship is refused",
        (await attempt(c, `update general_consent set signer_type = 'guardian', signer_name = 'Sundaram K' where patient_id = $1`, [pA])) === "23514"
      );
      check(
        "general consent: a witness who is the signer (any case) is refused",
        (await attempt(c, `update general_consent set signer_name = 'Meenakshi Sundaram', witness_name = ' meenakshi sundaram ' where patient_id = $1`, [pA])) === "23514"
      );
      check(
        "general consent: the witness login cannot be the attesting login",
        (await attempt(c, `update general_consent set witness_user_id = $2, attested_by = $2 where patient_id = $1`, [pA, u1])) === "23514"
      );
      // Every field of an acceptance but one: each refused on its own (OD-3, OD-7, OD-20).
      const acceptAll: Record<string, string> = {
        signer_type: "'patient'",
        signer_name: "'Meenakshi Sundaram'",
        witness_name: "'Lakshmi Narayanan'",
        signed_at: "now()",
        attested_by: "$2",
        decided_at: "now()",
        decided_by: "$2",
        valid_until: "now() - interval '1 day'",
        patient_age_at_signing: "34",
        lacks_capacity: "false",
      };
      const acceptWith = (over: Record<string, string>) =>
        `update general_consent set status = 'accepted', ${Object.entries({ ...acceptAll, ...over })
          .map(([k, v]) => `${k} = ${v}`)
          .join(", ")} where patient_id = $1`;
      for (const [label, over] of [
        ["without a validity end (OD-7: never valid for ever)", { valid_until: "null" }],
        ["without a witness (OD-3)", { witness_name: "null" }],
        ["with a blank witness", { witness_name: "'   '" }],
        ["without the age it was signed at (OD-20)", { patient_age_at_signing: "null" }],
        ["without the capacity it was signed on (OD-20)", { lacks_capacity: "null" }],
        ["signed by a patient under 18", { patient_age_at_signing: "17" }],
        ["signed by a patient marked as lacking capacity", { lacks_capacity: "true" }],
        ["signed by a guardian without a reason", { signer_type: "'guardian'", signer_name: "'Sundaram K'", guardian_relationship: "'Husband'" }],
        [
          "signed by a guardian as a minor's for an adult",
          { signer_type: "'guardian'", signer_name: "'Sundaram K'", guardian_relationship: "'Husband'", guardian_reason: "'minor'" },
        ],
      ] as const) {
        check(`general consent: accepted ${label} is refused`, (await attempt(c, acceptWith(over), [pA, u1])) === "23514");
      }
      check(
        "general consent: a guardian's reason outside minor, unconscious, lacks capacity is refused",
        (await attempt(c, `update general_consent set guardian_reason = 'relative' where patient_id = $1`, [pA])) === "23514"
      );
      check(
        "general consent: a guardian for an adult who lacks capacity saves",
        (await attempt(
          c,
          acceptWith({ signer_type: "'guardian'", signer_name: "'Sundaram K'", guardian_relationship: "'Husband'", guardian_reason: "'lacks_capacity'", lacks_capacity: "true" }),
          [pA, u1]
        )) === "ok"
      );
      await c.query(
        `update general_consent set status = 'pending', signer_type = 'patient', signer_name = 'Meenakshi Sundaram', guardian_relationship = null, guardian_reason = null, lacks_capacity = false where patient_id = $1`,
        [pA]
      );
      check("general consent: accepted with signature, witness, attestation, validity and every scope item saves", (await attempt(c, acceptWith({}), [pA, u1])) === "ok");
      check(
        "general consent: an expired accepted row still holds the live slot",
        (await attempt(c, `${gc("status) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'pending')")}`, [pA, u1, scopeAll])) === "23505"
      );
      const oldId = (await rows<{ id: number }>(c, `select id from general_consent where patient_id = $1`, [pA]))[0].id;
      check("general consent: re-consent marks the old row superseded", (await attempt(c, `update general_consent set status = 'superseded' where id = $1`, [oldId])) === "ok");
      check(
        "general consent: then the new pending row (supersedes_id) inserts without a unique violation",
        (await attempt(c, `${gc("status, supersedes_id) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'pending', $4)")}`, [pA, u1, scopeAll, oldId])) === "ok"
      );
      check(
        "general consent: a row is superseded at most once",
        (await attempt(
          c,
          `${gc("status, supersedes_id, decline_reason, decided_at, decided_by) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'declined', $4, 'Patient wished to wait', now(), $2)")}`,
          [pA, u1, scopeAll, oldId]
        )) === "23505"
      );
      check(
        "general consent: declined without a reason is refused",
        (await attempt(c, `${gc("status, decided_at, decided_by) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'declined', now(), $2)")}`, [pB, u1, scopeAll])) === "23514"
      );
      check(
        "general consent: revoked without a reason is refused",
        (await attempt(c, `update general_consent set status = 'revoked', revoked_at = now(), revoked_by = $2 where id = $1`, [oldId, u1])) === "23514"
      );
      check(
        "general consent: revoked without who asked for it is refused (OD-21)",
        (await attempt(c, `update general_consent set status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = 'Patient withdrew' where id = $1`, [oldId, u1])) === "23514"
      );
      const pendingA = (await rows<{ id: number }>(c, `select id from general_consent where patient_id = $1 and status = 'pending'`, [pA]))[0].id;
      check(
        "general consent: a re-consent cannot supersede another patient's consent",
        (await attempt(c, `${gc("status, supersedes_id) values ($1, $2, 'general-v1', 'Wording', $3::jsonb, 'pending', $4)")}`, [pB, u1, scopeAll, pendingA])) === "23503"
      );

      const pc = `insert into procedure_consent (patient_id, created_by, surgery_id, procedure_name, purpose, benefits, risks, alternatives, consent_version, consent_text, doctor_user_id)
                  values ($1, $2, $3, 'Appendicectomy', 'Remove the appendix', 'Relief of pain', 'Bleeding, infection', 'Antibiotics alone', 'procedure-v1', 'Wording', $2)`;
      // Before any consent exists for the surgery, so only the composite foreign key can refuse it.
      check("procedure consent: a surgery of another patient is refused (composite foreign key)", (await attempt(c, pc, [pA, u1, surgeryB])) === "23503");
      check("procedure consent: a consent for the patient's own surgery inserts", (await attempt(c, pc, [pB, u1, surgeryB])) === "ok");
      check("procedure consent: a second live consent for the same surgery is refused", (await attempt(c, pc, [pB, u1, surgeryB])) === "23505");
      check("procedure consent: no surgery at all is refused (general consent cannot stand in)", (await attempt(c, pc, [pA, u1, null])) === "23502");
      check(
        "procedure consent: blank risks are refused",
        (await attempt(c, pc.replace("'Bleeding, infection'", "'   '"), [pB, u1, surgeryB])) === "23514"
      );
      const pcAccept = `update procedure_consent set status = 'accepted', decided_at = now(), decided_by = $2, signed_at = now(), attested_by = $2, signer_type = 'guardian', signer_name = 'Selvan R', guardian_relationship = 'Father', guardian_reason = 'minor', patient_age_at_signing = 12, lacks_capacity = false, witness_name = 'Kavitha M'`;
      check(
        "procedure consent: accepted without the doctor's signature is refused",
        (await attempt(c, `${pcAccept}, valid_until = now() + interval '30 days' where patient_id = $1`, [pB, u1])) === "23514"
      );
      check(
        "procedure consent: accepted without a validity end is refused (OD-7)",
        (await attempt(c, `${pcAccept}, doctor_signed_at = now() where patient_id = $1`, [pB, u1])) === "23514"
      );
      check(
        "procedure consent: a minor signing for themselves is refused (OD-20)",
        (await attempt(
          c,
          `${pcAccept.replace("signer_type = 'guardian'", "signer_type = 'patient'").replace("guardian_reason = 'minor'", "guardian_reason = null")}, doctor_signed_at = now(), valid_until = now() + interval '30 days' where patient_id = $1`,
          [pB, u1]
        )) === "23514"
      );
      check(
        "procedure consent: accepted by a minor's guardian, the doctor signed, valid 30 days, saves",
        (await attempt(c, `${pcAccept}, doctor_signed_at = now(), valid_until = now() + interval '30 days' where patient_id = $1`, [pB, u1])) === "ok"
      );
      await c.query(
        `update procedure_consent set status = 'pending', decided_at = null, decided_by = null, valid_until = null, doctor_signed_at = null where patient_id = $1`,
        [pB]
      );

      const pcId = (await rows<{ id: number }>(c, `select id from procedure_consent where patient_id = $1`, [pB]))[0].id;
      const gcId = (await rows<{ id: number }>(c, `select id from general_consent where patient_id = $1 and status = 'pending'`, [pA]))[0].id;
      const surgeryB2 = (
        await rows<{ id: number }>(
          c,
          `insert into surgery (patient_id, procedure_name, surgeon_id, specialty, created_at) values ($1, 'Tonsillectomy', $2, 'General Surgery', $3) returning id`,
          [pB, consultant, now]
        )
      )[0].id;
      check(
        "procedure consent: a re-consent cannot supersede the consent of another surgery",
        (await attempt(c, pc.replace("doctor_user_id)", "doctor_user_id, supersedes_id)").replace("'Wording', $2)", "'Wording', $2, $4)"), [pB, u1, surgeryB2, pcId])) === "23503"
      );
      check(
        "consent event: a general event with a general consent inserts",
        (await attempt(c, `insert into consent_event (consent_kind, general_consent_id, event, to_status, by_user) values ('general', $1, 'created', 'pending', $2)`, [gcId, u1])) === "ok"
      );
      check(
        "consent event: both consent ids set is refused",
        (await attempt(c, `insert into consent_event (consent_kind, general_consent_id, procedure_consent_id, event, to_status, by_user) values ('general', $1, $2, 'created', 'pending', $3)`, [gcId, pcId, u1])) === "23514"
      );
      check(
        "consent event: a kind that does not match its consent is refused",
        (await attempt(c, `insert into consent_event (consent_kind, general_consent_id, event, to_status, by_user) values ('procedure', $1, 'created', 'pending', $2)`, [gcId, u1])) === "23514"
      );
      check(
        "consent event: a print that moves the status is refused",
        (await attempt(c, `insert into consent_event (consent_kind, procedure_consent_id, event, from_status, to_status, by_user) values ('procedure', $1, 'printed', 'pending', 'accepted', $2)`, [pcId, u1])) === "23514"
      );

      const al = `insert into patient_allergy (patient_id, created_by, allergy_type, substance, substance_key, source, status) values ($1, $2, 'drug', 'Penicillin', 'penicillin', 'patient', $3)`;
      check("allergy: an active allergy inserts (unverified by default)", (await attempt(c, al, [pA, u1, "active"])) === "ok");
      check("allergy: the same active substance again is refused", (await attempt(c, al, [pA, u1, "active"])) === "23505");
      check("allergy: an entered-in-error row of the same substance is allowed", (await attempt(c, al, [pA, u1, "entered_in_error"])) === "ok");
      check(
        "allergy: verified without a doctor and time is refused",
        (await attempt(c, `update patient_allergy set verification = 'verified' where patient_id = $1 and status = 'active'`, [pA])) === "23514"
      );
      check(
        "allergy: a doctor's verification saves",
        (await attempt(c, `update patient_allergy set verification = 'verified', verified_by = $2, verified_at = now() where patient_id = $1 and status = 'active'`, [pA, u1])) === "ok"
      );
      check(
        "allergy: set back to unverified while keeping who verified it is refused (never a stale 'Verified by')",
        (await attempt(c, `update patient_allergy set verification = 'unverified' where patient_id = $1 and status = 'active'`, [pA])) === "23514"
      );
      check(
        "allergy: set back to unverified with the doctor and time cleared saves",
        (await attempt(c, `update patient_allergy set verification = 'unverified', verified_by = null, verified_at = null where patient_id = $1 and status = 'active'`, [pA])) === "ok"
      );
      check(
        "allergy: refuted without notes is refused",
        (await attempt(c, `update patient_allergy set verification = 'refuted', verified_by = $2, verified_at = now() where patient_id = $1 and status = 'active'`, [pA, u1])) === "23514"
      );
      check(
        "allergy: a legacy conversion without the text it converted is refused",
        (await attempt(c, `insert into patient_allergy (patient_id, created_by, allergy_type, substance, substance_key, source) values ($1, $2, 'drug', 'Sulfa', 'sulfa', 'legacy_registration')`, [pA, u1])) === "23514"
      );

      check(
        "medication history: an end date before the start date is refused",
        (await attempt(c, `insert into medication_history (patient_id, created_by, drug_name, source, start_date, end_date) values ($1, $2, 'Metformin 500 mg', 'patient', '2026-05-01', '2026-04-01')`, [pA, u1])) === "23514"
      );
      check(
        "medication history: unverified with a verifying doctor is refused",
        (await attempt(c, `insert into medication_history (patient_id, created_by, drug_name, source, verification, verified_by, verified_at) values ($1, $2, 'Metformin 500 mg', 'patient', 'unverified', $2, now())`, [pA, u1])) === "23514"
      );
      check(
        "medication history: discontinued without a reason is refused",
        (await attempt(c, `insert into medication_history (patient_id, created_by, drug_name, source, status) values ($1, $2, 'Metformin 500 mg', 'patient', 'discontinued')`, [pA, u1])) === "23514"
      );

      const vd = (
        await rows<{ id: number }>(
          c,
          `insert into valuables_declaration (patient_id, created_by, signer_type, signer_name, witness_name, signed_at, attested_by, acknowledgement_version, acknowledgement_text)
           values ($1, $2, 'patient', 'Meenakshi Sundaram', 'Lakshmi Narayanan', now(), $2, 'valuables-v1', 'Wording') returning id`,
          [pA, u1]
        )
      )[0].id;
      check(
        "valuables: an item in hospital custody without a custodian is refused",
        (await attempt(c, `insert into valuables_item (declaration_id, item_type, description, quantity, disposition) values ($1, 'jewellery', 'Gold chain', 1, 'hospital_custody')`, [vd])) === "23514"
      );
      check(
        "valuables: an item handed to a relative without a receiver is refused",
        (await attempt(c, `insert into valuables_item (declaration_id, item_type, description, quantity, disposition) values ($1, 'watch', 'Wrist watch', 1, 'handed_to_relative')`, [vd])) === "23514"
      );
      check(
        "valuables: a quantity of zero is refused",
        (await attempt(c, `insert into valuables_item (declaration_id, item_type, description, quantity, disposition) values ($1, 'phone', 'Mobile phone', 0, 'retained_by_patient')`, [vd])) === "23514"
      );
      check(
        "valuables: declared on someone's behalf with one witness is refused",
        (await attempt(
          c,
          `insert into valuables_declaration (patient_id, created_by, signer_type, signer_name, witness_name, signed_at, attested_by, acknowledgement_version, acknowledgement_text)
           values ($1, $2, 'staff_on_behalf', 'Staff Nurse Revathi', 'Lakshmi Narayanan', now(), $2, 'valuables-v1', 'Wording')`,
          [pA, u2]
        )) === "23514"
      );

      check(
        "valuables: the same witness twice (any case) does not make two witnesses",
        (await attempt(
          c,
          `insert into valuables_declaration (patient_id, created_by, signer_type, signer_name, witness_name, witness2_name, signed_at, attested_by, acknowledgement_version, acknowledgement_text)
           values ($1, $2, 'staff_on_behalf', 'Staff Nurse Revathi', 'Lakshmi N', ' lakshmi n ', now(), $2, 'valuables-v1', 'Wording')`,
          [pA, u2]
        )) === "23514"
      );

      const rd = `insert into report_delivery_consent (patient_id, created_by, scope, method, contact_snapshot, consent_version, consent_text, signer_type, signer_name, signed_at, attested_by, patient_age_at_signing, lacks_capacity)
                  values ($1, $2, 'lab', $3, $4, 'report-delivery-v1', 'Wording', 'patient', 'Meenakshi Sundaram', now(), $2, 34, false)`;
      check("report delivery: an SMS link without the contact on file is refused", (await attempt(c, rd, [pA, u1, "registered_mobile_sms_link", null])) === "23514");
      check("report delivery: collect in person saves", (await attempt(c, rd, [pA, u1, "collect_in_person", null])) === "ok");
      check("report delivery: a second active consent for the same scope is refused", (await attempt(c, rd, [pA, u1, "collect_in_person", null])) === "23505");
      check("report delivery: an unknown method is refused", (await attempt(c, rd, [pB, u1, "whatsapp", null])) === "23514");
      check(
        "report delivery: a minor signing for themselves is refused (OD-20)",
        (await attempt(c, rd.replace(", 34, false)", ", 12, false)"), [pB, u1, "collect_in_person", null])) === "23514"
      );
      check(
        "report delivery: without the age it was signed at is refused",
        (await attempt(c, rd.replace(", 34, false)", ", null, false)"), [pB, u1, "collect_in_person", null])) === "23502"
      );
    },
    false
  );
  // Nothing the probes wrote survives.
  await inSchema(c, schema, "READ ONLY", async () => {
    const left = await rows<{ n: number }>(c, NEW_TABLES.map((x) => `select count(*)::int n from "${x}"`).join(" union all "));
    const probe = await rows<{ n: number }>(c, `select count(*)::int n from patient where uhid like 'PROBE-0017-%'`);
    check("the probes were rolled back (new tables empty, no probe patients)", left.every((r) => r.n === 0) && probe[0].n === 0);
  });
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
  await wipeCheck(c, schema);
}

/**
 * Reset Demo's TRUNCATE, built from WIPE_ORDER exactly as bootstrap.ts builds
 * it, run with 0017 applied and rolled back: every listed table exists, every
 * table of the schema is listed, and it succeeds.
 */
async function wipeCheck(c: Client, schema: string) {
  const boot = fs.readFileSync(path.join(REPO, "src", "lib", "db", "bootstrap.ts"), "utf8");
  const block = boot.slice(boot.indexOf("export const WIPE_ORDER = ["), boot.indexOf("] as const;"));
  const tableOf = new Map(
    Object.entries(dbSchema as Record<string, unknown>)
      .filter(([, v]) => is(v, PgTable))
      .map(([k, v]) => [k, getTableName(v as PgTable)])
  );
  const names = [...block.matchAll(/^\s*s\.(\w+),/gm)].map((m) => tableOf.get(m[1]) ?? `?${m[1]}`);
  let outcome = "";
  await inSchema(
    c,
    schema,
    "READ WRITE",
    async () => {
      const present = (
        await rows<{ t: string }>(c, `select table_name as t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE' and table_name <> $2`, [schema, HISTORY])
      ).map((r) => r.t);
      check("WIPE_ORDER lists every table of the schema, 0017's included", [...present].sort().join() === [...names].sort().join(), present.filter((t) => !names.includes(t)).join(", "));
      outcome = await attempt(c, `TRUNCATE ${names.map((n) => `"${n}"`).join(", ")} RESTART IDENTITY CASCADE`);
    },
    false
  );
  check("Reset Demo's TRUNCATE runs with the new tables (rolled back)", outcome === "ok", outcome);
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

async function main() {
  const cmd = process.argv[2] ?? "";
  const commands: Record<string, (c: Client, s: string) => Promise<void>> = {
    apply,
    rollback,
    check: checkPresent,
    cycle,
  };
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
    check("the real database is unchanged (public tables, real migration history)", after === real, after);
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
