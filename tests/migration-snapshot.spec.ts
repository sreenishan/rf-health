import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * drizzle-kit snapshots (HMIS-091; tooling TL-01, TL-04). Pure: no page, no
 * server, no database (`generate` and `check` never connect).
 *
 * `drizzle-kit generate` diffs src/lib/db/schema.ts against the latest
 * drizzle/meta/NNNN_snapshot.json. While the snapshots stopped at 0001 it
 * proposed re-creating the 23 tables and 15 columns that 0003-0017 had already
 * added; applying that fails every migration and breaks local sign-in. These
 * tests hold the latest snapshot to the schema, and the history to what the
 * migrator and drizzle-kit need (docs/CONVENTIONS.md, "Writing a migration").
 *
 * The snapshot never holds the CHECKs and indexes: they live only in the SQL
 * files (TL-I1), so generate never writes them. As of 0017 that is 100 CHECKs
 * and 94 indexes, the numbers docs/CONVENTIONS.md gives.
 *
 * `generate` only ever runs in a scratch copy of drizzle/ under the system
 * temp folder, never in the repository's drizzle/, whose files are hashed
 * before and after. drizzle-kit can exit 0 without having read the schema, so
 * the checks read what it printed and wrote, never its exit code.
 */

const REPO = path.resolve(__dirname, "..");
const DRIZZLE = path.join(REPO, "drizzle");
const META = path.join(DRIZZLE, "meta");
const SCHEMA_FILE = path.join(REPO, "src", "lib", "db", "schema.ts");
const KIT = path.join(REPO, "node_modules", "drizzle-kit", "bin.cjs");
/** drizzle-kit globs the schema path, so forward slashes even on Windows. The
 *  file stays where it is, so its own imports resolve from the repository. */
const SCHEMA_GLOB = SCHEMA_FILE.split(path.sep).join("/");
const NO_PARENT = "00000000-0000-0000-0000-000000000000";

type Journal = {
  version: string;
  dialect: string;
  entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
};
type Snapshot = { id: string; prevId: string; version: string; dialect: string; tables: Record<string, unknown> };

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const journal = () => readJson<Journal>(path.join(META, "_journal.json"));
const snapshotFiles = () =>
  fs
    .readdirSync(META)
    .filter((f) => /^\d{4}_snapshot\.json$/.test(f))
    .sort();
const pad = (idx: number) => String(idx).padStart(4, "0");

/** The table names schema.ts declares: pgTable("name", ...). */
function schemaTables(): string[] {
  const text = fs.readFileSync(SCHEMA_FILE, "utf8");
  return [...text.matchAll(/\bpgTable\(\s*"([^"]+)"/g)].map((m) => m[1]).sort();
}

/** SHA-256 of every file under a folder, keyed by its path relative to it. */
function hashes(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join("/")] = createHash("sha256").update(fs.readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

/** A copy of drizzle/ in a new temp folder, with only the snapshots `keep` accepts. */
function scratchCopy(keep: (snapshot: string) => boolean = () => true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hms-drizzle-"));
  fs.cpSync(DRIZZLE, path.join(dir, "drizzle"), {
    recursive: true,
    filter: (src) => !/_snapshot\.json$/.test(src) || keep(path.basename(src)),
  });
  return dir;
}

/** Run drizzle-kit in the scratch folder; returns what it printed (colours removed). */
function kit(dir: string, ...args: string[]): string {
  // No credentials and no config file: there is nothing to connect with, and
  // the temp folder has no .env for drizzle-kit to load.
  const env = { ...process.env };
  delete env.DATABASE_URL;
  const r = spawnSync(process.execPath, [KIT, ...args, "--dialect=postgresql", "--out=./drizzle"], {
    cwd: dir,
    env,
    encoding: "utf8",
    timeout: 120_000,
  });
  return `${r.stdout ?? ""}\n${r.stderr ?? ""}`.replace(/\u001b\[[0-9;]*m/g, "");
}

let before: Record<string, string>;
test.beforeAll(() => {
  before = hashes(DRIZZLE);
});
test.afterAll(() => {
  // Nothing here may touch the repository's migrations.
  expect(hashes(DRIZZLE)).toEqual(before);
});

test("generate on the unchanged schema finds no changes, and check finds nothing wrong", () => {
  const dir = scratchCopy();
  try {
    const out = kit(dir, "generate", `--schema=${SCHEMA_GLOB}`);
    // It read the whole schema (a schema it cannot load also ends without a diff).
    expect(out).toMatch(new RegExp(`^${schemaTables().length} tables$`, "m"));
    expect(out).toContain("No schema changes, nothing to migrate");
    // ... and wrote nothing: no SQL, no snapshot, no journal entry.
    expect(hashes(path.join(dir, "drizzle"))).toEqual(before);

    expect(kit(dir, "check")).toContain("Everything's fine");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the check sees a stale snapshot: from 0001 alone, generate would re-create existing tables", () => {
  // The state before the repair (TL-01): only the first two snapshots.
  const [first, second] = snapshotFiles();
  const dir = scratchCopy((f) => f === first || f === second);
  try {
    const out = kit(dir, "generate", `--schema=${SCHEMA_GLOB}`);
    expect(out).not.toContain("No schema changes");
    const written = fs.readdirSync(path.join(dir, "drizzle")).filter((f) => f.endsWith(".sql") && !(f in before));
    expect(written).toHaveLength(1);
    // A table 0003 already created, proposed again with no IF NOT EXISTS.
    expect(fs.readFileSync(path.join(dir, "drizzle", written[0]), "utf8")).toContain('CREATE TABLE "sign_in_failure"');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the journal is one ordered history, each entry with its SQL file", () => {
  const j = journal();
  expect(j.version).toBe("7");
  expect(j.dialect).toBe("postgresql");
  const entries = j.entries;
  expect(entries.length).toBeGreaterThan(0);
  entries.forEach((e, i) => {
    expect(e.idx, e.tag).toBe(i);
    expect(e.tag.startsWith(`${pad(i)}_`), e.tag).toBe(true);
    expect(e.version, e.tag).toBe("7");
    expect(e.breakpoints, e.tag).toBe(true);
    expect(fs.existsSync(path.join(DRIZZLE, `${e.tag}.sql`)), `drizzle/${e.tag}.sql`).toBe(true);
    // The migrator applies only entries newer than the last one applied, so a
    // new entry dated before an existing one would be skipped silently.
    if (i > 0) expect(e.when, `${e.tag} is dated after ${entries[i - 1].tag}`).toBeGreaterThan(entries[i - 1].when);
  });
  const sqlFiles = fs.readdirSync(DRIZZLE).filter((f) => f.endsWith(".sql"));
  expect(sqlFiles.sort()).toEqual(entries.map((e) => `${e.tag}.sql`).sort());
});

test("the snapshots form one chain that ends at the latest migration", () => {
  const entries = journal().entries;
  const files = snapshotFiles();
  const last = entries[entries.length - 1];
  // generate writes a snapshot with every migration (--custom copies the previous one).
  expect(files[files.length - 1], `the snapshot of ${last.tag}`).toBe(`${pad(last.idx)}_snapshot.json`);

  const snaps = files.map((f) => ({ file: f, ...readJson<Snapshot>(path.join(META, f)) }));
  const ids = new Set<string>();
  snaps.forEach((s, i) => {
    expect(entries.some((e) => `${pad(e.idx)}_snapshot.json` === s.file), `${s.file} belongs to a journal entry`).toBe(true);
    expect(s.version, s.file).toBe("7");
    expect(s.dialect, s.file).toBe("postgresql");
    expect(ids.has(s.id), `${s.file} has its own id`).toBe(false);
    ids.add(s.id);
    // drizzle-kit refuses two snapshots with one parent; each points at the one before.
    expect(s.prevId, `${s.file} follows ${i ? snaps[i - 1].file : "nothing"}`).toBe(i ? snaps[i - 1].id : NO_PARENT);
  });
});

test("the latest snapshot holds exactly the tables schema.ts declares", () => {
  const files = snapshotFiles();
  const latest = readJson<Snapshot>(path.join(META, files[files.length - 1]));
  const tables = Object.keys(latest.tables).map((k) => k.replace(/^public\./, "")).sort();
  expect(tables).toEqual(schemaTables());
});

test("the CHECKs and indexes live only in SQL: none in the latest snapshot; 100 and 94 as of 0017, 116 and 98 as of 0021, 120 and 99 as of 0022", () => {
  const files = snapshotFiles();
  const latest = readJson<{ tables: Record<string, { indexes?: object; checkConstraints?: object }> }>(path.join(META, files[files.length - 1]));
  const inSnapshot = Object.values(latest.tables).reduce(
    (n, t) => n + Object.keys(t.indexes ?? {}).length + Object.keys(t.checkConstraints ?? {}).length,
    0,
  );
  // If schema.ts starts declaring one, generate would write it too: say so in docs/CONVENTIONS.md first.
  expect(inSnapshot, "indexes and CHECKs in the latest snapshot").toBe(0);

  // Applied migrations never change (HMIS-157), so the counts up to 0017 are fixed.
  const upTo0017 = journal()
    .entries.filter((e) => e.idx <= 17)
    .map((e) => fs.readFileSync(path.join(DRIZZLE, `${e.tag}.sql`), "utf8").replace(/--.*$/gm, ""))
    .join("\n");
  expect(upTo0017.match(/\bCONSTRAINT\s+"?\w+"?\s+CHECK\s*\(/gi)?.length ?? 0, "named CHECKs in 0000-0017").toBe(100);
  expect(upTo0017.match(/\bCHECK\s*\(/gi)?.length ?? 0, "CHECKs in 0000-0017, named or not").toBe(100);
  expect(upTo0017.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi)?.length ?? 0, "indexes in 0000-0017").toBe(94);

  // Through the Specialty EMR: 0018 adds 3 CHECKs; 0019 3 CHECKs and an index; 0020 2 CHECKs and 2 indexes;
  // 0021 8 CHECKs and an index. docs/CONVENTIONS.md gives the same numbers.
  const upTo0021 = journal()
    .entries.filter((e) => e.idx <= 21)
    .map((e) => fs.readFileSync(path.join(DRIZZLE, `${e.tag}.sql`), "utf8").replace(/--.*$/gm, ""))
    .join("\n");
  expect(upTo0021.match(/\bCONSTRAINT\s+"?\w+"?\s+CHECK\s*\(/gi)?.length ?? 0, "named CHECKs in 0000-0021").toBe(116);
  expect(upTo0021.match(/\bCHECK\s*\(/gi)?.length ?? 0, "CHECKs in 0000-0021, named or not").toBe(116);
  expect(upTo0021.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi)?.length ?? 0, "indexes in 0000-0021").toBe(98);

  // Hospital feedback step 2: 0022 (calendar_event) adds 4 CHECKs and an index.
  const upTo0022 = journal()
    .entries.filter((e) => e.idx <= 22)
    .map((e) => fs.readFileSync(path.join(DRIZZLE, `${e.tag}.sql`), "utf8").replace(/--.*$/gm, ""))
    .join("\n");
  expect(upTo0022.match(/\bCONSTRAINT\s+"?\w+"?\s+CHECK\s*\(/gi)?.length ?? 0, "named CHECKs in 0000-0022").toBe(120);
  expect(upTo0022.match(/\bCHECK\s*\(/gi)?.length ?? 0, "CHECKs in 0000-0022, named or not").toBe(120);
  expect(upTo0022.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi)?.length ?? 0, "indexes in 0000-0022").toBe(99);
});

test("the keys named differently in SQL and in the snapshot are exactly the known ones", () => {
  // generate drafts DROP and ALTER by the snapshot's names, so a key whose name exists only on one
  // side has to be handled by hand (docs/CONVENTIONS.md, "Writing a migration"). A new one fails here.
  const files = snapshotFiles();
  type Keys = { foreignKeys?: object; uniqueConstraints?: object; compositePrimaryKeys?: object };
  const latest = readJson<{ tables: Record<string, Keys> }>(path.join(META, files[files.length - 1]));
  const inSnapshot = new Set(
    Object.values(latest.tables).flatMap((t) => [t.foreignKeys, t.uniqueConstraints, t.compositePrimaryKeys].flatMap((k) => Object.keys(k ?? {}))),
  );
  const sql = journal()
    .entries.map((e) => fs.readFileSync(path.join(DRIZZLE, `${e.tag}.sql`), "utf8").replace(/--.*$/gm, ""))
    .join("\n");
  const inSql = new Set([...sql.matchAll(/\bCONSTRAINT\s+"([^"]+)"\s+(?:FOREIGN\s+KEY|REFERENCES|UNIQUE|PRIMARY\s+KEY)\b/gi)].map((m) => m[1]));
  // 0017's composite keys (same patient, same case) and its guarded surgery/patient key are not in schema.ts ...
  expect([...inSql].filter((n) => !inSnapshot.has(n)).sort()).toEqual([
    "general_consent_id_patient_id_unique",
    "general_consent_supersedes_same_patient_fk",
    "medication_history_revision_medication_fk",
    "procedure_consent_id_patient_surgery_unique",
    "procedure_consent_supersedes_same_case_fk",
    "procedure_consent_surgery_patient_fk",
  ]);
  // ... and medication_history_revision's foreign key is named medication_history_revision_medication_fk in
  // SQL, while drizzle-kit's name for it is 66 characters, past Postgres's 63, so it never existed.
  const onlySnapshot = [...inSnapshot].filter((n) => !inSql.has(n));
  expect(onlySnapshot).toEqual(["medication_history_revision_medication_id_medication_history_id_fk"]);
  expect(onlySnapshot[0].length).toBeGreaterThan(63);
});
