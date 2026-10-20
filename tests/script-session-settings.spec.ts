import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Scripts reach the database through Supabase's transaction pooler (port
 * 6543), where consecutive statements may run on different server sessions and
 * a session shares its backend with whoever comes next. A session-level SET
 * (`set search_path = x`, `set_config(..., false)`) can therefore stick to a
 * backend and reach another client, as it did on 15 Oct (SEC-04). Every
 * setting a script makes is SET LOCAL (or SET TRANSACTION) inside a
 * transaction it opened, so it ends with that transaction.
 *
 * Static, from the source of every file under scripts/ (.harness/ is local
 * tooling, not in git). No database, no server.
 */

const REPO = path.resolve(__dirname, "..");
const SCRIPTS = path.join(REPO, "scripts");

type Literal = { text: string; line: number };

/**
 * The SQL text in a source file: every string or template literal written
 * straight after sql`…`, sql.raw(…), .query(…) or .execute(…). A template's
 * ${…} parts are kept as a placeholder; anything else in the file (messages,
 * comments) is not SQL and is not read.
 */
function sqlLiterals(source: string): Literal[] {
  const found: Literal[] = [];
  const opening = /(?:\bsql(?:\.raw\s*\(\s*)?|\.(?:query|execute)\s*\(\s*)([`'"])/g;
  for (let m = opening.exec(source); m; m = opening.exec(source)) {
    const quote = m[1];
    let i = m.index + m[0].length;
    let text = "";
    while (i < source.length && source[i] !== quote) {
      if (source[i] === "\\") {
        text += source.slice(i, i + 2);
        i += 2;
      } else if (quote === "`" && source.startsWith("${", i)) {
        let depth = 1;
        i += 2;
        while (i < source.length && depth > 0) {
          if (source[i] === "{") depth++;
          else if (source[i] === "}") depth--;
          i++;
        }
        text += "${…}";
      } else {
        text += source[i++];
      }
    }
    found.push({ text, line: source.slice(0, m.index).split("\n").length });
    opening.lastIndex = i + 1;
  }
  return found;
}

/** The statements in a literal that set something for the whole session. */
function sessionSettings(sql: string): string[] {
  const statements = sql
    .replace(/--[^\n]*/g, " ")
    .split(";")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  return statements.filter(
    (s) =>
      (/^set\s/i.test(s) && !/^set\s+(local|transaction|constraints)\b/i.test(s)) ||
      /\bset_config\s*\([^)]*,\s*false\s*\)/i.test(s)
  );
}

/** A transaction-scoped setting (SET LOCAL, SET TRANSACTION, set_config(..., true)). */
const transactionSetting = (sql: string) => /(^|;)\s*set\s+(local|transaction)\b/i.test(sql) || /\bset_config\s*\([^)]*,\s*true\s*\)/i.test(sql);

/** The file opens a transaction: a BEGIN / START TRANSACTION it sends, or Drizzle's db.transaction(...). */
const opensTransaction = (source: string, literals: Literal[]) =>
  /\.transaction\s*\(/.test(source) || literals.some((l) => /^\s*(begin|start\s+transaction)\b/i.test(l.text));

function scriptFiles(): string[] {
  return fs
    .readdirSync(SCRIPTS, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|mts|cts|js|mjs|cjs)$/.test(f))
    .map((f) => path.join(SCRIPTS, f));
}

test("the detector: a session-level SET is found, transaction-scoped ones and plain text are not", () => {
  const flagged = (source: string) => sqlLiterals(source).flatMap((l) => sessionSettings(l.text));
  // What scripts/test-data-check.mjs sent before SEC-04 was fixed.
  expect(flagged("await c.query(`set search_path = ${schema}`);")).toEqual(["set search_path = ${…}"]);
  expect(flagged('await client.query("SET statement_timeout = 0")')).toHaveLength(1);
  expect(flagged("await c.query('select set_config(\\'search_path\\', $1, false)', [s])")).toHaveLength(1);
  expect(flagged('await c.query("begin; set search_path = x")'), "a SET after another statement").toHaveLength(1);
  expect(flagged("await db.execute(sql.raw(`SET SESSION lock_timeout = '1s'`))")).toHaveLength(1);
  // Transaction-scoped settings, other statements, and text that is not SQL.
  expect(flagged("await tx.execute(sql`set local statement_timeout = '300s'`);")).toEqual([]);
  expect(flagged("await tx.execute(sql`set transaction read only`);")).toEqual([]);
  expect(flagged("await c.query(`select set_config('search_path', ${'x'}, true)`)")).toEqual([]);
  expect(flagged("await tx.execute(sql`update app_user set active = false where id = ${id}`)")).toEqual([]);
  expect(flagged('console.log("Set a new password for each in Masters, Users & Roles.");')).toEqual([]);
  expect(transactionSetting("set local search_path = x")).toBe(true);
  expect(opensTransaction('await c.query("begin read only");', sqlLiterals('await c.query("begin read only");'))).toBe(true);
});

test("no script sets anything for the whole session; every SET LOCAL is in a transaction the script opened", () => {
  const files = scriptFiles();
  expect(files.length, "the scripts folder was read").toBeGreaterThan(3);
  const findings: string[] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const literals = sqlLiterals(source);
    const name = path.relative(REPO, file).replace(/\\/g, "/");
    for (const l of literals) for (const s of sessionSettings(l.text)) findings.push(`${name}:${l.line} session-level: ${s}`);
    if (literals.some((l) => transactionSetting(l.text)) && !opensTransaction(source, literals)) {
      findings.push(`${name}: SET LOCAL / SET TRANSACTION, but the script opens no transaction (it would do nothing)`);
    }
  }
  expect(findings).toEqual([]);
});
