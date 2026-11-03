import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Every table a migration creates is closed to Supabase's public API (HMIS-154;
 * tooling TL-05(a)), and a migration creates no other kind of object this
 * check cannot see. Pure and static: reads drizzle/*.sql, no database.
 *
 * Supabase's default privileges give its Data API roles (anon, authenticated)
 * rights on every new table, sequence and function in public, so the safe
 * state rests on each migration saying, after its CREATE TABLE and in the
 * same file:
 *
 *   ALTER TABLE "t" ENABLE ROW LEVEL SECURITY;
 *   REVOKE ALL ON TABLE "t" FROM anon, authenticated;
 *   REVOKE ALL ON SEQUENCE "t_<column>_seq" FROM anon, authenticated;  -- each serial or identity column
 *
 * `drizzle-kit generate` writes none of these (schema.ts declares no RLS), so a
 * generated migration fails here until they are added by hand
 * (docs/CONVENTIONS.md, "Writing a migration").
 *
 * The check fails closed. The only CREATE statements it accepts are
 * `CREATE TABLE name (...)`, which it reads, and indexes. Every other form is
 * refused until the check is extended to cover it: CREATE TABLE ... AS,
 * SELECT ... INTO, PARTITION OF, views, materialized views, sequences,
 * functions, procedures, types and the rest. Dynamic SQL (EXECUTE, as in a DO
 * block) is refused too, since the check cannot read the statement it runs.
 * Words inside string literals ('...' and dollar-quoted $$...$$ or
 * $tag$...$tag$) and comments are not read as SQL, so they neither close a
 * table nor count as a refused form. The body of a DO block is read as SQL:
 * the guard 0012, 0015 and 0017 put around an ADD CONSTRAINT (IF NOT EXISTS
 * (SELECT 1 FROM pg_constraint ...)) creates nothing and passes, while a
 * CREATE or an EXECUTE inside one is read or refused as it would be outside.
 * The closing statements count only outside a DO block, where they always
 * run: inside one they may sit in a branch that never does.
 *
 * The 23 tables 0003 to 0017 create are listed by file, each closed by its
 * own file (10 of them in 0017, which also wraps an ADD CONSTRAINT in a DO $$
 * guard and writes CHECKs with coalesce(btrim(...), '')).
 *
 * The one exemption: the 37 tables of 0000_baseline predate the rule. 0001
 * enables RLS on each of them by name and revokes every table and sequence in
 * the schema at once. They are listed here, so the exemption cannot grow.
 */

const REPO = path.resolve(__dirname, "..");
const DRIZZLE = path.join(REPO, "drizzle");
const BASELINE = "0000_baseline.sql";
const BASELINE_RLS = "0001_rls_and_indexes.sql";
const PREDATE_RULE = [
  "admission", "app_user", "appointment", "audit_log", "bed", "bed_occupancy", "bill_line", "bill_posting",
  "bill_void", "claim", "clinical_note", "consultant", "dispense", "drug", "drug_batch", "encounter",
  "encounter_diagnosis", "encounter_payer", "hospital_profile", "icd_code", "lab_order", "lab_result",
  "lab_sample", "note_addendum", "nursing_note", "patient", "payer", "preauth", "prescription",
  "radiology_order", "radiology_report", "service", "session", "triage", "vitals", "ward", "ward_indent",
];
/**
 * The 23 tables the migrations after the baseline create, up to 0017, by file.
 * Applied migrations never change (HMIS-157), so this list is fixed; a later
 * migration is held by the general rule and needs no entry here. It guards
 * the parser: a table it failed to read in one of these files would be
 * skipped silently.
 */
const AFTER_BASELINE: Record<string, string[]> = {
  "0003_sign_in_failure.sql": ["sign_in_failure"],
  "0006_patient_consent.sql": ["patient_consent"],
  "0007_follow_up.sql": ["follow_up"],
  "0008_surgery.sql": ["surgery", "surgery_event"],
  "0009_specialty.sql": ["specialty"],
  "0011_security_events_and_password_change.sql": ["security_event"],
  "0013_bill_line_reversal.sql": ["bill_line_reversal"],
  "0014_transfers.sql": ["bed_transfer", "consultant_transfer"],
  "0015_result_corrections.sql": ["lab_result_revision", "radiology_addendum"],
  "0016_form_submission.sql": ["form_submission"],
  "0017_consents_patient_history.sql": [
    "general_consent", "procedure_consent", "consent_event", "valuables_declaration", "valuables_item",
    "patient_allergy", "patient_allergy_revision", "medication_history", "medication_history_revision",
    "report_delivery_consent",
  ],
};
const LAST_LISTED = 17;

/**
 * The dollar-quoted string ($$...$$ or $tag$...$tag$) that starts at `i`, if one does:
 * where its body starts and ends, and the index just past it.
 */
function dollarQuote(sql: string, i: number): { body: number; close: number; end: number } | null {
  if (sql[i] !== "$" || (i > 0 && /[\w$]/.test(sql[i - 1]))) return null;
  const re = /\$(?:[A-Za-z_]\w*)?\$/y;
  re.lastIndex = i;
  const m = re.exec(sql);
  if (!m) return null;
  const body = i + m[0].length;
  const close = sql.indexOf(m[0], body);
  return close < 0 ? { body, close: sql.length, end: sql.length } : { body, close, end: close + m[0].length };
}

/** Whether a dollar-quoted string after `before` is the body of a DO statement (SQL, not a literal). */
const isDoBody = (before: string) => /(?:^|;)\s*DO\s+(?:LANGUAGE\s+(?:"[^"]+"|\w+)\s+)?$/i.test(before);

/**
 * SQL with its comments removed; quoted strings, identifiers and dollar-quoted
 * literals kept as they are. A DO body is SQL, so its comments go too.
 */
function stripComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const dollar = dollarQuote(sql, i);
    if (dollar) {
      const inner = sql.slice(dollar.body, dollar.close);
      out += sql.slice(i, dollar.body) + (isDoBody(out) ? stripComments(inner) : inner) + sql.slice(dollar.close, dollar.end);
      i = dollar.end;
    } else if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += " ";
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      out += sql.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * SQL with the text inside its string literals blanked, so words there are not
 * read as SQL: '...' and dollar-quoted $$...$$ or $tag$...$tag$. A DO body is
 * SQL, so it is read (its own literals blanked), or with `doBodies` "blank" it
 * is blanked whole, for statements that count only where they always run.
 * Lengths are kept, so an index into one form holds in the other.
 */
function blankStrings(sql: string, doBodies: "read" | "blank" = "read"): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const dollar = dollarQuote(sql, i);
    if (dollar) {
      const inner = sql.slice(dollar.body, dollar.close);
      const read = doBodies === "read" && isDoBody(out);
      out += sql.slice(i, dollar.body) + (read ? blankStrings(inner, doBodies) : " ".repeat(inner.length)) + sql.slice(dollar.close, dollar.end);
      i = dollar.end;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      const text = sql.slice(i, j + 1);
      out += c === '"' ? text : `'${" ".repeat(Math.max(0, text.length - 2))}'`;
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The index just past the parenthesis that closes the one at `open`. */
function closingParen(sql: string, open: number): number {
  let depth = 0;
  for (let i = open; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      i++;
      while (i < sql.length && !(sql[i] === c && sql[i + 1] !== c)) i += sql[i] === c ? 2 : 1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return sql.length;
}

/** Split on commas outside parentheses and quotes. */
function topLevelParts(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'" || c === '"') {
      i++;
      while (i < body.length && !(body[i] === c && body[i + 1] !== c)) i += body[i] === c ? 2 : 1;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

const NAME = String.raw`(?:(?:"[^"]+"|\w+)\.)?("[^"]+"|\w+)`;
const unquote = (n: string) => n.replace(/^"(.*)"$/, "$1");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A name as SQL may write it: quoted or bare, optionally schema-qualified. */
const named = (n: string) => String.raw`(?:(?:"public"|public)\.)?(?:"${esc(n)}"|${esc(n)}\b)`;
const API_ROLES = String.raw`FROM\s+(?:anon\s*,\s*authenticated|authenticated\s*,\s*anon)\b`;
const SERIAL = /^(?:small|big)?serial[248]?$/i;

/** Columns that own a sequence: serial types, and identity columns. */
function sequenceColumns(columnDefs: string[]): string[] {
  const out: string[] = [];
  for (const def of columnDefs) {
    const m = def.match(/^("[^"]+"|\w+)\s+(\w+)/);
    if (!m || /^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE|LIKE)$/i.test(m[1])) continue;
    if (SERIAL.test(m[2]) || /\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/i.test(def)) out.push(unquote(m[1]));
  }
  return out;
}

type Created = { table: string; at: number; end: number; sequences: string[] };

/** The tables a migration creates, with the columns that own a sequence. */
function createdTables(raw: string): Created[] {
  // Read with literals blanked, so a CREATE TABLE inside a string is no table; lengths are kept.
  const sql = blankStrings(raw);
  const out: Created[] = [];
  const re = new RegExp(String.raw`\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${NAME}\s*\(`, "gi");
  for (const m of sql.matchAll(re)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const end = closingParen(sql, open);
    out.push({ table: unquote(m[1]), at: m.index ?? 0, end, sequences: sequenceColumns(topLevelParts(sql.slice(open + 1, end - 1))) });
  }
  return out;
}

/**
 * Serial or identity columns given to an existing table, by ADD COLUMN or by
 * ALTER COLUMN ... ADD GENERATED ... AS IDENTITY: [table, column, where].
 */
function addedSequenceColumns(sql: string): [string, string, number][] {
  const out: [string, string, number][] = [];
  const re = new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}([^;]*)`, "gi");
  for (const m of sql.matchAll(re)) {
    const add = /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"|\w+)\s+(\w+)([^,]*)/gi;
    for (const a of m[2].matchAll(add)) {
      if (/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE|GENERATED)$/i.test(unquote(a[1]))) continue;
      if (SERIAL.test(a[2]) || /\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/i.test(a[3]))
        out.push([unquote(m[1]), unquote(a[1]), m.index ?? 0]);
    }
    const identity = /\bALTER\s+(?:COLUMN\s+)?("[^"]+"|\w+)\s+ADD\s+GENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b/gi;
    for (const a of m[2].matchAll(identity)) out.push([unquote(m[1]), unquote(a[1]), m.index ?? 0]);
  }
  return out;
}

/**
 * The CREATE statements the check reads or that hold no rows: a table written
 * `CREATE TABLE name (`, and an index. Anything else is refused (fails closed).
 */
const COVERED_CREATE = new RegExp(
  String.raw`^CREATE\s+(?:(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${NAME}\s*\(|(?:UNIQUE\s+)?INDEX\b)`,
  "i",
);
/** SELECT ... INTO makes a table; INSERT INTO and MERGE INTO after a SELECT (a CTE) do not. */
const SELECT_INTO = /\bSELECT\b[^;]*?(?<!\b(?:INSERT|MERGE)\s+)\bINTO\b/gi;
/**
 * Dynamic SQL: the statement EXECUTE runs is a string the check cannot read.
 * GRANT/REVOKE EXECUTE (a privilege) and a trigger's EXECUTE FUNCTION are not.
 */
const DYNAMIC_SQL = /(?<!\b(?:GRANT|REVOKE)\s+)\bEXECUTE\b(?!\s+(?:FUNCTION|PROCEDURE)\b)/gi;
const NOT_COVERED = "form not covered by the RLS/REVOKE check: revoke it from anon, authenticated and extend the check";

/** Statements that create an object this check does not read, each as the start of its text. */
function uncoveredForms(sql: string): string[] {
  const text = blankStrings(sql);
  const out: string[] = [];
  const statement = (at: number) => {
    const end = text.indexOf(";", at);
    const s = text.slice(at, end < 0 ? text.length : end).replace(/\s+/g, " ").trim();
    return s.length > 60 ? `${s.slice(0, 60)}...` : s;
  };
  for (const m of text.matchAll(/\bCREATE\b[^;]*/gi)) if (!COVERED_CREATE.test(m[0])) out.push(statement(m.index ?? 0));
  for (const m of text.matchAll(SELECT_INTO)) out.push(statement(m.index ?? 0));
  for (const m of text.matchAll(DYNAMIC_SQL)) out.push(statement(m.index ?? 0));
  return out;
}

/**
 * What one migration leaves open to the public API: one line per missing
 * statement, and one per object of a kind the check does not cover (empty
 * when it is closed). Tables in `exempt` are skipped.
 */
function openings(file: string, raw: string, exempt: ReadonlySet<string> = new Set()): string[] {
  const sql = stripComments(raw);
  // The closing statements are searched for with string literals blanked, so text
  // inside a string does not count, and with DO bodies blanked, so a statement that
  // may never run (IF false THEN ...) does not count either. Lengths are kept, so
  // indexes into sql hold.
  const blanked = blankStrings(sql, "blank");
  const after = (at: number, pattern: string) => new RegExp(pattern, "i").test(blanked.slice(at));
  const gaps: string[] = [];
  const revokeSequence = (table: string, column: string, at: number) => {
    if (!after(at, String.raw`\bREVOKE\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+SEQUENCE\s+${named(`${table}_${column}_seq`)}\s+${API_ROLES}`))
      gaps.push(`${file}: ${table}.${column}: no REVOKE ALL ON SEQUENCE "${table}_${column}_seq" FROM anon, authenticated`);
  };
  for (const t of createdTables(sql)) {
    if (exempt.has(t.table)) continue;
    if (!after(t.end, String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${named(t.table)}\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\b`))
      gaps.push(`${file}: ${t.table}: no ALTER TABLE "${t.table}" ENABLE ROW LEVEL SECURITY after its CREATE TABLE`);
    if (!after(t.end, String.raw`\bREVOKE\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+(?:TABLE\s+)?${named(t.table)}\s+${API_ROLES}`))
      gaps.push(`${file}: ${t.table}: no REVOKE ALL ON TABLE "${t.table}" FROM anon, authenticated after its CREATE TABLE`);
    for (const column of t.sequences) revokeSequence(t.table, column, t.end);
  }
  for (const [table, column, at] of addedSequenceColumns(sql)) revokeSequence(table, column, at);
  for (const form of uncoveredForms(sql)) gaps.push(`${file}: ${form}: ${NOT_COVERED}`);
  return gaps;
}

const migrations = () =>
  fs
    .readdirSync(DRIZZLE)
    .filter((f) => f.endsWith(".sql"))
    .sort();
const read = (file: string) => fs.readFileSync(path.join(DRIZZLE, file), "utf8");

test("every table a migration creates has RLS on and nothing granted to anon or authenticated, and it creates nothing the check cannot read", () => {
  const exempt = new Set(PREDATE_RULE);
  const gaps = migrations().flatMap((f) => openings(f, read(f), f === BASELINE ? exempt : new Set()));
  expect(gaps).toEqual([]);
});

test("the exemption is exactly the baseline's tables, and 0001 closes each of them", () => {
  const baseline = createdTables(stripComments(read(BASELINE))).map((t) => t.table);
  expect([...baseline].sort()).toEqual([...PREDATE_RULE].sort());
  // No later migration may re-create one of them and lean on the exemption.
  for (const f of migrations().filter((f) => f !== BASELINE))
    for (const t of createdTables(stripComments(read(f)))) expect(PREDATE_RULE, `${f} creates ${t.table}`).not.toContain(t.table);

  const rls = stripComments(read(BASELINE_RLS));
  for (const t of PREDATE_RULE)
    expect(rls, `0001 enables RLS on ${t}`).toMatch(new RegExp(String.raw`\bALTER\s+TABLE\s+${named(t)}\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\b`, "i"));
  expect(rls).toMatch(new RegExp(String.raw`\bREVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+${API_ROLES}`, "i"));
  expect(rls).toMatch(new RegExp(String.raw`\bREVOKE\s+ALL\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public\s+${API_ROLES}`, "i"));
});

test("every table schema.ts declares is created by a migration this check reads", () => {
  // Guards the check itself: a CREATE TABLE it could not parse would be skipped silently.
  const declared = [...fs.readFileSync(path.join(REPO, "src", "lib", "db", "schema.ts"), "utf8").matchAll(/\bpgTable\(\s*"([^"]+)"/g)].map((m) => m[1]);
  const created = new Set(migrations().flatMap((f) => createdTables(stripComments(read(f))).map((t) => t.table)));
  expect(declared.filter((t) => !created.has(t))).toEqual([]);
});

test("0003 to 0017 create exactly the 23 listed tables, each read whole and closed in its own file", () => {
  const listed = migrations().filter((f) => f !== BASELINE && Number(f.slice(0, 4)) <= LAST_LISTED);
  expect(listed).toHaveLength(LAST_LISTED);
  for (const f of Object.keys(AFTER_BASELINE)) expect(listed, f).toContain(f);
  let tables = 0;
  let sequences = 0;
  for (const f of listed) {
    const sql = stripComments(read(f));
    const created = createdTables(sql);
    expect(created.map((t) => t.table), f).toEqual(AFTER_BASELINE[f] ?? []);
    for (const t of created) {
      // The parser closed the table at its own ");", past every CHECK (...) and '' inside it.
      expect(sql.slice(t.end - 1).match(/^\)\s*;/), `${f}: ${t.table} ends at its ");"`).not.toBeNull();
      const body = sql.slice(t.at, t.end);
      const serials = [...body.matchAll(/^\s*"(\w+)"\s+(?:small|big)?serial\b/gm)].map((m) => m[1]);
      expect(t.sequences, `${f}: ${t.table} sequence columns`).toEqual(serials);
      tables++;
      sequences += t.sequences.length;
    }
    expect(openings(f, read(f)), f).toEqual([]);
  }
  expect(tables).toBe(23);
  // Every one has a serial id except form_submission, keyed by its token.
  expect(sequences).toBe(22);
});

test("no false pass in 0003 to 0017: removing any one closing line of a listed table is flagged", () => {
  const remove = (raw: string, pattern: string) => {
    const re = new RegExp(String.raw`${pattern}\s*;`, "i");
    expect(raw, pattern).toMatch(re);
    return raw.replace(re, ";");
  };
  let removed = 0;
  for (const [f, tables] of Object.entries(AFTER_BASELINE)) {
    const raw = read(f);
    for (const t of createdTables(stripComments(raw)).filter((c) => tables.includes(c.table))) {
      const lines = [
        String.raw`\bALTER\s+TABLE\s+${named(t.table)}\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY`,
        String.raw`\bREVOKE\s+ALL\s+ON\s+TABLE\s+${named(t.table)}\s+${API_ROLES}`,
        ...t.sequences.map((c) => String.raw`\bREVOKE\s+ALL\s+ON\s+SEQUENCE\s+${named(`${t.table}_${c}_seq`)}\s+${API_ROLES}`),
      ];
      for (const line of lines) {
        const gaps = openings(f, remove(raw, line));
        expect(gaps, `${f} without /${line}/`).toHaveLength(1);
        expect(gaps[0], line).toContain(`${f}: ${t.table}`);
        removed++;
      }
    }
  }
  // 23 tables x (RLS + table REVOKE) + 22 sequence REVOKEs.
  expect(removed).toBe(23 * 2 + 22);
});

test("0017's DO $$ guard is read: the ADD CONSTRAINT inside passes, anything it could not read inside is refused", () => {
  const f = "0017_consents_patient_history.sql";
  const raw = read(f);
  const guard = /DO \$\$\s*BEGIN\s*IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint[\s\S]*?\) THEN\s*(ALTER TABLE "procedure_consent" ADD CONSTRAINT [^;]*;)\s*END IF;\s*END \$\$;/;
  const m = raw.match(guard);
  expect(m, "0017 guards its composite foreign key with DO $$").not.toBeNull();
  // coalesce(btrim(...), '') CHECKs and the guard: nothing refused, nothing open.
  expect(raw).toMatch(/coalesce\(btrim\("\w+"\), ''\) <> ''/);
  expect(uncoveredForms(stripComments(raw))).toEqual([]);
  expect(openings(f, raw)).toEqual([]);
  // The same guard holding something the check cannot read fails closed.
  const swap = (stmt: string) => raw.replace(m![1], stmt);
  expect(openings(f, swap('CREATE VIEW "consents" AS SELECT "id" FROM "general_consent";'))).toEqual([
    `${f}: CREATE VIEW "consents" AS SELECT "id" FROM "general_consent": ${NOT_COVERED}`,
  ]);
  expect(openings(f, swap(`EXECUTE 'ALTER TABLE "procedure_consent" ADD CONSTRAINT x CHECK (true)';`))).toEqual([
    expect.stringContaining(NOT_COVERED),
  ]);
  // A table written inside it is read like any other, and must be closed.
  expect(openings(f, swap('CREATE TABLE "consent_scratch" ("id" serial PRIMARY KEY NOT NULL);'))).toEqual([
    `${f}: consent_scratch: no ALTER TABLE "consent_scratch" ENABLE ROW LEVEL SECURITY after its CREATE TABLE`,
    `${f}: consent_scratch: no REVOKE ALL ON TABLE "consent_scratch" FROM anon, authenticated after its CREATE TABLE`,
    `${f}: consent_scratch.id: no REVOKE ALL ON SEQUENCE "consent_scratch_id_seq" FROM anon, authenticated`,
  ]);
});

/** Statements that open an object to the public API roles whatever else the migration says. */
const OPENS = [
  /\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i,
  /\bNO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\b/i,
  /\bGRANT\b[^;]*\bTO\b[^;]*\b(?:anon|authenticated|public)\b/i,
  // An owner bypasses RLS and holds every privilege, so no REVOKE closes the object to it.
  /\bOWNER\s+TO\s+"?(?:anon|authenticated|public)\b"?(?!\w)/i,
];

test("no migration turns RLS off, grants anything to the public API roles or makes one an owner", () => {
  for (const f of migrations()) {
    const sql = stripComments(read(f));
    for (const pattern of OPENS) expect(sql, `${f} ${pattern}`).not.toMatch(pattern);
  }
  // Each form is caught, and only the public API roles.
  const opens = (sql: string) => OPENS.filter((p) => p.test(sql)).length;
  expect(opens('ALTER TABLE "ward_round" DISABLE ROW LEVEL SECURITY;')).toBe(1);
  expect(opens('ALTER TABLE "ward_round" NO FORCE ROW LEVEL SECURITY;')).toBe(1);
  expect(opens('GRANT SELECT ON TABLE "ward_round" TO authenticated;')).toBe(1);
  expect(opens('ALTER TABLE "ward_round" OWNER TO anon;')).toBe(1);
  expect(opens('ALTER TABLE public.ward_round OWNER TO "authenticated";')).toBe(1);
  expect(opens('ALTER SEQUENCE "ward_round_id_seq" OWNER TO public;')).toBe(1);
  expect(opens('ALTER TABLE "ward_round" OWNER TO postgres;')).toBe(0);
  expect(opens('ALTER TABLE "ward_round" OWNER TO anon_admin;')).toBe(0);
});

test("the check flags what drizzle-kit generate writes for a new table, until it is closed by hand", () => {
  // drizzle-kit 0.31's output for a new table: no IF NOT EXISTS, no RLS, no REVOKE.
  const generated = [
    'CREATE TABLE "ward_round" (',
    '\t"id" serial PRIMARY KEY NOT NULL,',
    '\t"encounter_id" integer NOT NULL,',
    '\t"note" text,',
    '\tCONSTRAINT "ward_round_note_check" CHECK ("note" <> \'\')',
    ");",
    "--> statement-breakpoint",
    'ALTER TABLE "ward_round" ADD CONSTRAINT "ward_round_encounter_id_encounter_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounter"("id") ON DELETE no action ON UPDATE no action;',
  ].join("\n");
  expect(openings("0018_ward_round.sql", generated)).toEqual([
    '0018_ward_round.sql: ward_round: no ALTER TABLE "ward_round" ENABLE ROW LEVEL SECURITY after its CREATE TABLE',
    '0018_ward_round.sql: ward_round: no REVOKE ALL ON TABLE "ward_round" FROM anon, authenticated after its CREATE TABLE',
    '0018_ward_round.sql: ward_round.id: no REVOKE ALL ON SEQUENCE "ward_round_id_seq" FROM anon, authenticated',
  ]);

  const closing = [
    'ALTER TABLE "ward_round" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint',
    'REVOKE ALL ON TABLE "ward_round" FROM anon, authenticated;--> statement-breakpoint',
    'REVOKE ALL ON SEQUENCE "ward_round_id_seq" FROM anon, authenticated;',
  ].join("\n");
  expect(openings("0018_ward_round.sql", `${generated}--> statement-breakpoint\n${closing}`)).toEqual([]);

  // Before the CREATE TABLE, only in a comment, or only inside a string literal, does not count.
  expect(openings("0018_ward_round.sql", `${closing}\n${generated}`)).toHaveLength(3);
  expect(openings("0018_ward_round.sql", `${generated}\n${closing.replace(/^/gm, "-- ")}`)).toHaveLength(3);
  expect(openings("0018_ward_round.sql", `${generated}\nCOMMENT ON TABLE "ward_round" IS '${closing}';`)).toHaveLength(3);
  // Nor inside a dollar-quoted string, with or without a tag.
  expect(openings("0018_ward_round.sql", `${generated}\nCOMMENT ON TABLE "ward_round" IS $$${closing}$$;`)).toHaveLength(3);
  expect(openings("0018_ward_round.sql", `${generated}\nCOMMENT ON TABLE "ward_round" IS $note$${closing}$note$;`)).toHaveLength(3);
  // Nor inside a DO block, where a branch may never run; the same lines at the top level do count.
  const unrun = `DO $$ BEGIN IF false THEN ${closing.replace(/--> statement-breakpoint/g, "")} END IF; END $$;`;
  expect(openings("0018_ward_round.sql", `${generated}\n${unrun}`)).toHaveLength(3);
  expect(openings("0018_ward_round.sql", `${generated}\nDO LANGUAGE plpgsql $body$ BEGIN ${closing} END $body$;`)).toHaveLength(3);
  expect(openings("0018_ward_round.sql", `${generated}\n${unrun}\n${closing}`)).toEqual([]);
  // Revoking from one role only does not count.
  expect(openings("0018_ward_round.sql", `${generated}\n${closing.replace(/FROM anon, authenticated/g, "FROM anon")}`)).toHaveLength(2);

  // A serial column added to an existing table owns a new sequence too.
  const added = 'ALTER TABLE "vitals" ADD COLUMN "reading_no" serial NOT NULL;';
  expect(openings("0019_x.sql", added)).toEqual([
    '0019_x.sql: vitals.reading_no: no REVOKE ALL ON SEQUENCE "vitals_reading_no_seq" FROM anon, authenticated',
  ]);
  expect(openings("0019_x.sql", `${added}\nREVOKE ALL ON SEQUENCE "vitals_reading_no_seq" FROM anon, authenticated;`)).toEqual([]);

  // So does an existing column made an identity (drizzle-kit writes this form).
  const identity = 'ALTER TABLE "vitals" ALTER COLUMN "reading_no" ADD GENERATED ALWAYS AS IDENTITY (sequence name "vitals_reading_no_seq");';
  expect(openings("0019_x.sql", identity)).toEqual([
    '0019_x.sql: vitals.reading_no: no REVOKE ALL ON SEQUENCE "vitals_reading_no_seq" FROM anon, authenticated',
  ]);
  expect(openings("0019_x.sql", `${identity}\nREVOKE ALL ON SEQUENCE "vitals_reading_no_seq" FROM anon, authenticated;`)).toEqual([]);
  expect(openings("0019_x.sql", identity.replace("ALTER COLUMN ", "ALTER ").replace("ALWAYS", "BY DEFAULT"))).toHaveLength(1);
});

test("the check fails closed: any object it does not read is refused, revoked or not", () => {
  const refused = (sql: string) => expect(openings("0019_x.sql", sql), sql).toEqual([expect.stringContaining(NOT_COVERED)]);
  // Tables it would not see as `CREATE TABLE name (`.
  refused('CREATE TABLE "patient_backup" AS SELECT * FROM "patient";');
  refused("CREATE TABLE IF NOT EXISTS patient_backup AS TABLE patient;");
  refused('CREATE UNLOGGED TABLE "patient_backup" AS SELECT * FROM "patient" WITH NO DATA;');
  refused('SELECT * INTO "patient_copy" FROM "patient";');
  refused('SELECT "id", "name" INTO TABLE public.patient_copy FROM "patient" WHERE "id" < 10;');
  refused('CREATE TABLE "vitals_2026" PARTITION OF "vitals" FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\');');
  refused('CREATE TEMPORARY TABLE "scratch" ("id" integer);');
  // Other objects the Data API can reach, or that read rows (a view runs as its owner).
  refused('CREATE VIEW "patient_list" AS SELECT "id" FROM "patient";');
  refused('CREATE OR REPLACE VIEW "patient_list" AS SELECT "id" FROM "patient";');
  refused('CREATE MATERIALIZED VIEW IF NOT EXISTS "patient_list" AS SELECT "id" FROM "patient";');
  refused('CREATE SEQUENCE IF NOT EXISTS "token_no_seq";');
  refused("CREATE FUNCTION \"next_token\"() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
  refused("CREATE OR REPLACE PROCEDURE \"purge\"() LANGUAGE sql AS $$ DELETE FROM \"session\" $$;");
  refused("CREATE TYPE \"acuity\" AS ENUM ('red', 'amber', 'green');");
  // Written out inside a DO block too.
  refused('DO $$ BEGIN CREATE VIEW "patient_list" AS SELECT "id" FROM "patient"; END $$;');
  // Dynamic SQL: the check cannot read the statement EXECUTE runs, whatever it is.
  refused(`DO $$ BEGIN EXECUTE 'CREATE VIEW "patient_list" AS SELECT "id" FROM "patient"'; END $$;`);
  refused("DO $$ BEGIN EXECUTE format('CREATE TABLE %I (id int)', 'leak'); END $$;");
  refused('DO $body$ BEGIN EXECUTE $q$CREATE VIEW "patient_list" AS SELECT 1$q$; END $body$;');

  // Revoking it does not make it covered: the check has to be extended first.
  const view = 'CREATE VIEW "patient_list" AS SELECT "id" FROM "patient";';
  expect(openings("0019_x.sql", `${view}\nREVOKE ALL ON TABLE "patient_list" FROM anon, authenticated;`)).toEqual([
    `0019_x.sql: CREATE VIEW "patient_list" AS SELECT "id" FROM "patient": ${NOT_COVERED}`,
  ]);

  // What it reads or what holds no rows passes; so do words inside strings and comments,
  // INSERT INTO after a CTE's SELECT, and revoking the EXECUTE privilege.
  expect(openings("0019_x.sql", 'REVOKE EXECUTE ON FUNCTION "next_token"() FROM public, anon, authenticated;')).toEqual([]);
  expect(openings("0019_x.sql", "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;")).toEqual([]);
  expect(openings("0019_x.sql", 'CREATE INDEX IF NOT EXISTS "vitals_taken_idx" ON "vitals" USING btree ("taken_at");')).toEqual([]);
  expect(openings("0019_x.sql", 'CREATE UNIQUE INDEX "drug_code_key" ON "drug" ("code") WHERE "active";')).toEqual([]);
  expect(openings("0019_x.sql", "-- CREATE VIEW x AS SELECT 1;\nUPDATE \"service\" SET \"name\" = 'create view; select a into b' WHERE \"id\" = 1;")).toEqual([]);
  expect(openings("0019_x.sql", 'COMMENT ON TABLE "service" IS $$create view x as select 1; execute y$$;')).toEqual([]);
  expect(
    openings("0019_x.sql", 'WITH moved AS (SELECT "id" FROM "bed" WHERE "ward_id" = 2) INSERT INTO "bed_occupancy" ("bed_id") SELECT "id" FROM moved;'),
  ).toEqual([]);
});
